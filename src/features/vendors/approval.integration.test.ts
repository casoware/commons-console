import { randomUUID } from "node:crypto";
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { and, eq } from "drizzle-orm";
import { expect, it } from "vitest";
import * as s from "#/db/schema";
import { type Actor, readActor } from "../access/access.server";
import { applyPreset, previewPreset } from "../access/presets.server";
import { associations } from "../migration/testing";
import { waiting } from "../overview/overview.server";
import { evidenceStore } from "./evidence.server";
import { type Command, command } from "./input";
import { changeVendor } from "./payables.server";
import { readVendors } from "./read.server";

const association = associations();
type Kit = Parameters<Parameters<typeof association>[0]>[0];
const day = "2025-06-01";

// Three directors, each with a seat of their own, and one more office that
// only approves.
async function board(kit: Kit) {
	const { db, a, operator, root } = kit;
	await db.insert(s.accessGrants).values(
		["access.manage", "payables.view"].map((action) => ({
			userId: a.userId,
			role: "administrator",
			action,
		})),
	);
	const chart = await kit.chart();
	const [control, expense] = await db
		.insert(s.ledgerAccounts)
		.values([
			{ kind: "liability", name: "Payables", code: "2000" },
			{ kind: "expense", name: "Repairs", code: "5000" },
		])
		.returning();
	await db.insert(s.postingMappings).values({
		accountId: control.id,
		fundId: chart.fund.id,
		purpose: "payables",
	});
	const office = async (title: string) => {
		const [row] = await db
			.insert(s.offices)
			.values({ title, kind: "officer" })
			.returning();
		return row.id;
	};
	const appoint = async (person: { userId: string }, officeId: string) => {
		await db.insert(s.officeTerms).values({
			officeId,
			userId: person.userId,
			startsAt: new Date(0),
		});
	};
	const acting = async (officeIds: string[]) => {
		const person = await operator([]);
		for (const id of officeIds) await appoint(person, id);
		await db
			.insert(s.sessionOffice)
			.values({ sessionId: person.sessionId, officeId: null });
		return { person, actor: () => readActor(db, person) };
	};
	const folder = join(root, "vendors");
	await mkdir(folder, { recursive: true });
	const store = evidenceStore(folder);
	const save = (input: Command, actor: Actor) =>
		changeVendor(db, actor, command.parse(input), store);
	const limit = async (
		officeId: string,
		maximum: number | null,
		allowPreparer = false,
		by: Actor = a,
	) => {
		const [grant] = await db
			.select()
			.from(s.accessGrants)
			.where(
				and(
					eq(s.accessGrants.officeId, officeId),
					eq(s.accessGrants.action, "accounting.approve"),
				),
			);
		const [last] = await db
			.select()
			.from(s.payableAuthority)
			.where(eq(s.payableAuthority.grantId, grant.id));
		await save(
			{
				action: "authority",
				grantId: grant.id,
				maximum,
				allowPreparer,
				enabled: true,
				revision: last?.revision ?? 0,
			},
			by,
		);
	};
	const vendorId = await save(
		{
			action: "profile",
			profile: {
				displayName: "Maple Roofing",
				legalName: "Maple Roofing",
				categories: ["Roofing"],
				contacts: "Desk",
				preferred: "Desk",
				terms: "",
				notes: "",
				assignments: "Roofs",
				responsibleOfficeId: null,
			},
		},
		a,
	);
	const bill = async (actor: Actor, cents: number) => {
		const id = await save(
			{
				action: "draft",
				kind: "bill",
				vendorId,
				invoiceNumber: randomUUID().slice(0, 8),
				cents,
				description: "Repair",
				serviceDate: day,
				dueDate: null,
				fundId: chart.fund.id,
				accountId: expense.id,
				evidence: {
					kind: "upload",
					name: "bill.txt",
					body: Buffer.from(randomUUID()).toString("base64"),
				},
			},
			actor,
		);
		await save({ action: "submit", id, revision: 1 }, actor);
		return id;
	};
	const approve = (id: string, actor: Actor) =>
		save(
			{
				action: "approve",
				id,
				revision: 2,
				reason: "",
				confirmed: true,
				accountingDate: day,
			},
			actor,
		);
	const why = async (id: string, actor: Actor) =>
		(await readVendors(db, actor, {})).undecidable.find((row) => row.id === id)
			?.why ?? null;
	return {
		office,
		acting,
		limit,
		bill,
		approve,
		why,
		save,
		vendorId,
		fundId: chart.fund.id,
		accountId: expense.id,
	};
}

it("lets one director approve what another entered, with the shipped set for a small board", () =>
	association(async (kit) => {
		const { db, a } = kit;
		const b = await board(kit);
		const [preset] = await db
			.select()
			.from(s.officePresets)
			.where(eq(s.officePresets.name, "Board member"));
		const seats = [
			await b.office("Director, seat 1"),
			await b.office("Seat 2"),
		];
		for (const officeId of seats) {
			const use = {
				presetId: preset.id,
				officeId,
				mailboxIds: [],
				replace: false,
			};
			const { digest } = await previewPreset(db, a, use);
			await applyPreset(db, a, { ...use, digest });
		}
		const one = await b.acting([seats[0]]);
		const two = await b.acting([seats[1]]);
		const id = await b.bill(await one.actor(), 50000);
		// Without a limit nobody approves, and the screen says what is missing.
		const missing =
			"No approval limit is set for Seat 2. A superuser sets one under Vendors, Authority.";
		expect(await b.why(id, await two.actor())).toBe(missing);
		await expect(b.approve(id, await two.actor())).rejects.toThrow(missing);
		for (const officeId of seats) await b.limit(officeId, 50000);
		// The person who entered it is refused, in words.
		const own =
			"You entered this bill, so somebody else has to approve it. A superuser can allow one person to do both under Vendors, Authority.";
		expect(await b.why(id, await one.actor())).toBe(own);
		await expect(b.approve(id, await one.actor())).rejects.toThrow(own);
		expect(await b.why(id, await two.actor())).toBe(null);
		await b.approve(id, await two.actor());
		const [entry] = await db.select().from(s.journalEntries);
		expect(entry).toMatchObject({
			actorId: two.person.userId,
			officeId: seats[1],
			sourceType: "payable",
		});
		// One cent more than the limit is too much.
		const large = await b.bill(await one.actor(), 50001);
		await expect(b.approve(large, await two.actor())).rejects.toThrow(
			"Your approval limit is",
		);
		expect(await db.select().from(s.journalEntries)).toHaveLength(1);
	}));

it("takes a second office for no second person, and no right to post for an approval", () =>
	association(async (kit) => {
		const { db } = kit;
		const b = await board(kit);
		const give = (officeId: string, actions: string[]) =>
			db
				.insert(s.accessGrants)
				.values(
					actions.map((action) => ({ role: "officer", action, officeId })),
				);
		const see = ["vendors.view", "payables.view", "accounting.view"];
		const enters = await b.office("Treasurer");
		await give(enters, [...see, "payables.draft", "accounting.post"]);
		const approves = await b.office("President");
		await give(approves, [...see, "accounting.approve"]);
		await b.limit(approves, 100000);
		const both = await b.acting([enters, approves]);
		const president = await b.acting([approves]);
		const id = await b.bill(await both.actor(), 1000);
		await expect(b.approve(id, await both.actor())).rejects.toThrow(
			"You entered this bill",
		);
		// Acting as the other office alone makes them nobody else.
		await db
			.update(s.sessionOffice)
			.set({ officeId: approves })
			.where(eq(s.sessionOffice.sessionId, both.person.sessionId));
		await expect(b.approve(id, await both.actor())).rejects.toThrow(
			"You entered this bill",
		);
		// The president posts nothing by hand, and the approval posts the bill.
		await b.approve(id, await president.actor());
		expect(await db.select().from(s.journalEntries)).toHaveLength(1);
		// The association may decide that one person does both.
		await db.update(s.sessionOffice).set({ officeId: null });
		await b.limit(approves, 100000, true);
		const next = await b.bill(await both.actor(), 1200);
		expect(await b.why(next, await both.actor())).toBe(null);
		await b.approve(next, await both.actor());
		const entries = await db.select().from(s.journalEntries);
		expect(entries).toHaveLength(2);
		// Each says the office whose limit covered it.
		expect(entries.every((row) => row.officeId === approves)).toBe(true);
	}));

it("lets whoever manages access set a limit without the right to see vendors", () =>
	association(async (kit) => {
		const { db, operator } = kit;
		const b = await board(kit);
		const rights = [
			"vendors.view",
			"vendors.correct",
			"payables.view",
			"payables.draft",
			"accounting.view",
			"accounting.approve",
		];
		const seats = [await b.office("Seat 1"), await b.office("Seat 2")];
		for (const officeId of seats)
			await db
				.insert(s.accessGrants)
				.values(
					rights.map((action) => ({ role: "officer", action, officeId })),
				);
		const one = await b.acting([seats[0]]);
		const two = await b.acting([seats[1]]);
		const id = await b.bill(await one.actor(), 50000);

		// Set up as documented: the administrator holds this one right alone.
		const administrator = await operator(["access.manage"]);
		const seen = await readVendors(db, administrator, { contracts: true });
		expect(seen.access).toMatchObject({ manage: true, view: false });
		expect(seen.authority.map((row) => row.office)).toEqual([
			"Seat 1",
			"Seat 2",
		]);
		expect(seen.authority.every((row) => row.holders)).toBe(true);
		// The names of offices and people, and nothing about a vendor or a bill.
		const { access: _, authority: __, today: ___, ...rest } = seen;
		expect(JSON.stringify(rest)).not.toMatch(/[1-9]|Maple|Roof/);
		for (const officeId of seats)
			await b.limit(officeId, 50000, false, administrator);
		// The overview counts a bill for whoever can decide it.
		for (const [who, bills, otherBills] of [
			[await one.actor(), 0, 1],
			[await two.actor(), 1, 0],
			[administrator, 0, 0],
		] as const)
			expect(await waiting(db, who)).toMatchObject({ bills, otherBills });
		await b.approve(id, await two.actor());
		expect(await db.select().from(s.journalEntries)).toHaveLength(1);

		// An office cannot set its own limit, and is told which right that takes.
		await expect(
			b.limit(seats[1], null, false, await two.actor()),
		).rejects.toThrow(
			"“Manage offices, access, security and settings (superuser)”",
		);
		// It may take an approval away. Only the administrator gives it back.
		await b.save(
			{ action: "conflict", vendorId: b.vendorId, userId: two.person.userId },
			await one.actor(),
		);
		const next = await b.bill(await one.actor(), 100);
		await expect(b.approve(next, await two.actor())).rejects.toThrow(
			"recorded conflict",
		);
		const [blocked] = (await readVendors(db, administrator, {})).conflicts;
		expect(blocked).toMatchObject({ vendor: null });
		await expect(
			b.save({ action: "clear", id: blocked.id }, await two.actor()),
		).rejects.toThrow("This needs the right");
		await b.save({ action: "clear", id: blocked.id }, administrator);
		await b.approve(next, await two.actor());

		await expect(readVendors(db, await operator([]), {})).rejects.toThrow(
			"This needs the right “See vendors”",
		);
	}));

it("records an expense with its payment in one step, for whoever may approve it", () =>
	association(async (kit) => {
		const { db } = kit;
		const b = await board(kit);
		const office = await b.office("Treasurer");
		const give = (actions: string[]) =>
			db.insert(s.accessGrants).values(
				actions.map((action) => ({
					role: "officer",
					action,
					officeId: office,
				})),
			);
		await give([
			"vendors.view",
			"payables.view",
			"accounting.view",
			"payables.draft",
			"accounting.approve",
			"payables.pay",
		]);
		const treasurer = await b.acting([office]);
		const [cash] = await db
			.select()
			.from(s.ledgerAccounts)
			.where(eq(s.ledgerAccounts.name, "Checking"));
		const [known] = await db.select().from(s.bankAccounts);
		const [bank] = known
			? [known]
			: await db
					.insert(s.bankAccounts)
					.values({
						accountId: cash.id,
						kind: "checking",
						actorId: treasurer.person.userId,
					})
					.returning();
		const paid = (more: object = {}) =>
			({
				action: "spot",
				requestId: randomUUID(),
				vendorId: b.vendorId,
				description: "Salt",
				fundId: b.fundId,
				accountId: b.accountId,
				cents: 4200,
				paidOn: day,
				bankId: bank.id,
				method: "check",
				reference: "1042",
				another: false,
				...more,
			}) as Command;
		const save = async (input: Command) =>
			b.save(input, await treasurer.actor());
		const nothing = async () => {
			for (const table of [s.payables, s.payablePayments, s.journalEntries])
				expect(await db.select().from(table)).toHaveLength(0);
		};
		// Every step keeps its own right and the limit, and a refusal leaves nothing.
		await expect(save(paid())).rejects.toThrow("rights to enter, approve");
		await give(["accounting.post"]);
		await b.limit(office, 5000);
		await expect(save(paid())).rejects.toThrow("somebody else has to approve");
		await b.limit(office, 5000, true);
		await expect(save(paid({ cents: 5001 }))).rejects.toThrow("limit is");
		await nothing();

		const first = paid();
		await save(first);
		await save(first);
		const [bill] = await db.select().from(s.payables);
		expect(bill).toMatchObject({
			state: "paid",
			settled: 4200,
			invoiceNumber: "Check 1042",
		});
		const lines = await db
			.select({
				cents: s.journalLines.cents,
				side: s.journalLines.side,
				account: s.ledgerAccounts.name,
				fund: s.journalLines.fundId,
			})
			.from(s.journalLines)
			.innerJoin(
				s.ledgerAccounts,
				eq(s.ledgerAccounts.id, s.journalLines.accountId),
			);
		expect(
			lines.map((line) => `${line.account} ${line.side} ${line.cents}`).sort(),
		).toEqual([
			"Checking credit 4200",
			"Payables credit 4200",
			"Payables debit 4200",
			"Repairs debit 4200",
		]);
		expect(lines.every((line) => line.fund === b.fundId)).toBe(true);

		// No second record of one payment by accident.
		await expect(save(paid({ reference: "1043" }))).rejects.toThrow(
			"recorded already",
		);
		await save(paid({ reference: "1043", another: true }));
		expect(await db.select().from(s.payablePayments)).toHaveLength(2);
	}));
