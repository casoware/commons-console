import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { eq, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import pg from "pg";
import { expect, it } from "vitest";
import * as s from "#/db/schema";
import { env } from "#/env";
import type { Actor } from "../access/access.server";
import { calculate, isBalanced } from "../reports/model";
import { buildReport } from "../reports/reports.server";
import { evidenceStore } from "./evidence.server";
import { type Command, command } from "./input";
import { changeVendor } from "./payables.server";
import { readVendors } from "./read.server";

it("isolates vendor details, enforces approval limits, and ties advances, credits and reimbursements to journal lines", async () => {
	const name = `payables_${randomUUID().replaceAll("-", "")}`;
	const admin = new pg.Pool({ connectionString: env.DATABASE_URL });
	const url = new URL(env.DATABASE_URL);
	url.pathname = `/${name}`;
	const pool = new pg.Pool({ connectionString: url.toString() });
	const db = drizzle(pool, { schema: s });
	const directory = await mkdtemp(join(tmpdir(), "vendor-test-"));
	const store = evidenceStore(directory);
	try {
		await admin.query(`create database "${name}"`);
		await migrate(db, { migrationsFolder: "drizzle" });
		async function person(actions: string[]) {
			const actor = { userId: randomUUID(), sessionId: randomUUID() };
			await db.insert(s.user).values({
				id: actor.userId,
				name: "Example",
				email: `${actor.userId}@example.test`,
				emailVerified: true,
				twoFactorEnabled: true,
			});
			await db.insert(s.session).values({
				id: actor.sessionId,
				userId: actor.userId,
				token: randomUUID(),
				expiresAt: new Date(Date.now() + 300000),
				factorVerified: true,
			});
			await db.insert(s.accessGrants).values(
				actions.map((action) => ({
					userId: actor.userId,
					role: "administrator",
					action,
				})),
			);
			return actor;
		}
		const shared = ["vendors.view", "payables.view", "accounting.view"];
		const adminUser = await person([
			...shared,
			"vendors.correct",
			"vendors.private",
			"access.manage",
			"accounting.post",
			"payables.draft",
			"payables.pay",
		]);
		const reviewer = await person([
			...shared,
			"accounting.approve",
			"accounting.post",
		]);
		const reader = await person(["vendors.view"]);
		const save = (input: Command, a: Actor = adminUser) =>
			changeVendor(db, a, command.parse(input), store);
		await db
			.insert(s.association)
			.values({ administratorId: adminUser.userId, acceptedAt: new Date() });
		const [office, next] = await db
			.insert(s.offices)
			.values([
				{ kind: "officer", title: "First" },
				{ kind: "officer", title: "Second" },
			])
			.returning();
		const profile = {
			displayName: "Fixture",
			legalName: "Fixture Ltd",
			categories: ["Roofing"],
			contacts: "Desk",
			preferred: "Desk",
			terms: "",
			notes: "",
			assignments: "Inspect",
			responsibleOfficeId: office.id,
		};
		const vendorId = await save({ action: "profile", profile });
		await save({
			action: "profile",
			record: { id: vendorId, revision: 1 },
			profile: { ...profile, responsibleOfficeId: next.id },
		});
		const secret = randomUUID();
		await save({
			action: "private",
			id: vendorId,
			revision: 0,
			details: { payment: secret, remittance: secret, tax: secret },
		});
		const selected = { vendorId, private: true };
		expect(
			(await readVendors(db, adminUser, selected)).details?.payment === secret,
		).toBe(true);
		for (const a of [reader, reviewer]) {
			const view = await readVendors(db, a, selected);
			expect(view.details).toBeNull();
			expect(JSON.stringify(view).includes(secret)).toBe(false);
			expect(view.list[0]?.responsibleOfficeId).toBe(next.id);
		}
		expect(
			JSON.stringify(await db.select().from(s.vendorPrivate)).includes(secret),
		).toBe(false);
		const [cash, control, expense] = await db
			.insert(s.ledgerAccounts)
			.values([
				{ kind: "asset", name: "Cash", code: "10" },
				{ kind: "liability", name: "Payables", code: "20" },
				{ kind: "expense", name: "Repairs", code: "50" },
			])
			.returning();
		const [fund] = await db
			.insert(s.funds)
			.values({ name: "General", code: "GEN", kind: "operating" })
			.returning();
		await db
			.insert(s.postingMappings)
			.values({ accountId: control.id, fundId: fund.id, purpose: "payables" });
		const [bank] = await db
			.insert(s.bankAccounts)
			.values({
				kind: "checking",
				actorId: adminUser.userId,
				accountId: cash.id,
			})
			.returning();
		const day = "2025-06-01";
		await db.insert(s.fiscalPeriods).values({
			startsOn: "2025-01-01",
			endsOn: "2025-12-31",
			yearEnd: "2025-12-31",
		});
		const bytes = Buffer.from("Receipt fixture");
		const evidence = {
			kind: "upload" as const,
			name: "receipt.txt",
			body: bytes.toString("base64"),
		};
		const base = {
			invoiceNumber: "01",
			cents: 1000,
			description: "Repair",
			serviceDate: day,
			dueDate: null,
			fundId: fund.id,
			accountId: expense.id,
			evidence,
		};
		const input = {
			action: "draft" as const,
			kind: "bill" as const,
			vendorId,
			...base,
		};
		const id = await save(input);
		const [upload] = (await readVendors(db, adminUser, {})).uploads;
		await expect(store.download(db, reader, upload.id)).rejects.toThrow();
		expect(await (await store.download(db, reviewer, upload.id)).text()).toBe(
			"Receipt fixture",
		);
		const payment = {
			action: "pay" as const,
			id,
			revision: 1,
			cents: 500,
			bankId: bank.id,
			reference: "Check 1",
			method: "check" as const,
			accountingDate: day,
			paidOn: day,
		};
		await expect(save(payment)).rejects.toThrow();
		await save({ action: "submit", id, revision: 1 });
		const approval = {
			action: "approve" as const,
			id,
			revision: 2,
			reason: "",
			confirmed: true as const,
			accountingDate: day,
		};
		await expect(save(approval)).rejects.toThrow();
		await expect(save(approval, reviewer)).rejects.toThrow();
		const [grant] = await db
			.select()
			.from(s.accessGrants)
			.where(eq(s.accessGrants.action, "accounting.approve"));
		const authority = {
			action: "authority" as const,
			grantId: grant.id,
			maximum: 500,
			allowPreparer: false,
			enabled: true,
			revision: 0,
		};
		await save(authority);
		await expect(save(approval, reviewer)).rejects.toThrow();
		await save({ ...authority, revision: 1, maximum: 1000 });
		const conflict = await save({
			action: "conflict",
			userId: reviewer.userId,
			vendorId,
		});
		await expect(save(approval, reviewer)).rejects.toThrow();
		await save({ action: "clear", id: conflict });
		const [term] = await db
			.insert(s.officeTerms)
			.values({
				officeId: office.id,
				userId: reviewer.userId,
				startsAt: sql`now()-interval '1 month'`,
				endsAt: sql`now()+interval '1 month'`,
			})
			.returning();
		for (const action of [...shared, "accounting.approve", "accounting.post"]) {
			const [g] = await db
				.insert(s.accessGrants)
				.values({ role: "officer", action, officeId: office.id })
				.returning();
			const approval = action === "accounting.approve";
			await db.insert(s.delegations).values({
				termId: term.id,
				grantId: g.id,
				userId: reader.userId,
				startsAt: sql`now()-interval '1 week'`,
				endsAt: approval
					? sql`now()-interval '1 second'`
					: sql`now()+interval '1 week'`,
			});
			if (approval) await save({ ...authority, grantId: g.id, maximum: null });
		}
		await db
			.insert(s.sessionOffice)
			.values({ sessionId: reader.sessionId, officeId: office.id });
		await expect(
			save(approval, { ...reader, officeId: office.id }),
		).rejects.toThrow();
		expect(await db.select().from(s.journalEntries)).toHaveLength(0);
		await save(approval, reviewer);
		const race = await Promise.allSettled([
			save({ ...payment, revision: 3 }),
			save({ ...payment, revision: 3 }),
		]);
		expect(race.filter((p) => p.status === "fulfilled")).toHaveLength(1);
		const credit = await save({
			action: "credit",
			originalId: id,
			cents: 200,
			serviceDate: day,
			invoiceNumber: "CR",
			description: "Credit",
			evidence,
		});
		await save({ action: "submit", id: credit, revision: 1 });
		expect(
			(await readVendors(db, reviewer, {})).attention.filter(
				(m) => m.id === credit,
			),
		).toEqual([
			{
				id: credit,
				other: id,
				likely: false,
				why: "the same attached evidence",
			},
		]);
		await save(
			{ ...approval, id: credit, reason: "Original and credit on one file" },
			reviewer,
		);
		const current = (await readVendors(db, adminUser, {})).bills.find(
			(b) => b.id === id,
		);
		expect(current?.settled).toBe(700);
		await expect(save({ ...payment, revision: 5 })).rejects.toThrow();
		await save({
			...payment,
			revision: 5,
			cents: 300,
			reference: "Wire 1",
			method: "external",
		});
		const reimbursement = await save({
			action: "reimburse",
			claimantId: adminUser.userId,
			...base,
			invoiceNumber: "Req",
			cents: 350,
		});
		await save({ action: "submit", id: reimbursement, revision: 1 });
		await save(
			{
				action: "review",
				decision: "returned",
				id: reimbursement,
				revision: 2,
				reason: "Receipt needed",
			},
			reviewer,
		);
		await save({
			...base,
			cents: 350,
			invoiceNumber: "Req",
			action: "edit",
			id: reimbursement,
			revision: 3,
		});
		await save({ action: "submit", id: reimbursement, revision: 4 });
		await save(
			{
				...approval,
				revision: 5,
				id: reimbursement,
				reason: "Receipt confirmed",
			},
			reviewer,
		);
		await save({
			...payment,
			revision: 6,
			id: reimbursement,
			cents: 350,
			reference: "Check 2",
		});
		const [box] = await db
			.insert(s.mailboxes)
			.values({
				title: "Purchasing",
				kind: "Board",
				address: "inbox@example.test",
			})
			.returning();
		const [thread] = await db
			.insert(s.mailThreads)
			.values({ mailboxId: box.id, subject: "Restricted" })
			.returning();
		const [message] = await db
			.insert(s.mailMessages)
			.values({
				threadId: thread.id,
				mailboxId: box.id,
				sender: "outside@example.test",
				status: "received",
				headerId: "sample",
				subject: "Restricted",
				body: secret,
			})
			.returning();
		const fromMail = {
			...input,
			evidence: { kind: "mail" as const, messageId: message.id },
		};
		await expect(save(fromMail)).rejects.toThrow();
		await db.insert(s.accessGrants).values({
			role: "board",
			userId: adminUser.userId,
			mailboxId: box.id,
			action: "mailbox.view",
		});
		const duplicate = await save(fromMail);
		const shown = await readVendors(db, adminUser, { mail: true });
		expect(shown.attention.some((m) => m.id === duplicate && m.likely)).toBe(
			true,
		);
		expect(shown.links[0].messageId).toBe(message.id);
		expect(shown.mail[0].id).toBe(message.id);
		const hidden = await readVendors(db, reviewer, { mail: true });
		expect(hidden.links).toHaveLength(0);
		expect(JSON.stringify(hidden).includes(message.id)).toBe(false);
		expect(hidden.paid).toHaveLength(3);
		const lines = await db.select().from(s.journalLines);
		const total = (id: string) =>
			lines
				.filter((l) => l.accountId === id)
				.reduce((n, l) => n + (l.side === "debit" ? 1 : -1) * l.cents, 0);
		expect(total(control.id)).toBe(0);
		expect(total(cash.id)).toBe(-1150);
		expect(total(expense.id)).toBe(1150);
		expect(
			lines
				.filter((l) => l.vendorId === vendorId && l.accountId === cash.id)
				.map((l) => l.cents)
				.sort(),
		).toEqual([300, 500]);
		const bankId = bank.id;
		const [source] = await db
			.insert(s.statementImports)
			.values({
				bankId,
				actorId: adminUser.userId,
				format: "csv",
				storageKey: randomUUID(),
				digest: randomUUID(),
				byteCount: 1,
				rowCount: 1,
				totalCents: -800,
			})
			.returning();
		const [transaction] = await db
			.insert(s.bankTransactions)
			.values({
				bankId,
				occurredOn: day,
				cents: -800,
				description: "Combined payment",
				pending: false,
			})
			.returning();
		const both = hidden.paid.filter((p) => p.payment.payableId === id);
		const statement = {
			bankId,
			importId: source.id,
			startsOn: day,
			endsOn: day,
			opening: 0,
			closing: -800,
			matches: [
				{ transactionId: transaction.id, lineIds: both.map((p) => p.lineId) },
			],
		};
		const snapshot = calculate(
			statement,
			[
				{
					id: transaction.id,
					day,
					description: "Combined payment",
					amount: -800,
				},
			],
			hidden.paid.map((p) => ({
				id: p.lineId,
				day,
				entryId: p.payment.entryId,
				amount: -p.payment.cents,
				reference: "Payment",
				type: "source",
				party: "",
			})),
			0,
			0,
		);
		if (!snapshot || !isBalanced(snapshot))
			throw new Error("Unbalanced test data");
		const [match] = await db
			.insert(s.reconciliations)
			.values({
				id: randomUUID(),
				actorId: adminUser.userId,
				digest: randomUUID(),
				statement,
				snapshot,
				bankId,
				importId: source.id,
				startsOn: day,
				endsOn: day,
			})
			.returning();
		const activity = async () =>
			(await readVendors(db, adminUser, { contracts: true })).timeline;
		const before = await activity();
		expect(before.matches.map((row) => row.line).sort()).toEqual(
			both.map((p) => p.lineId).sort(),
		);
		expect(
			before.matches.every((row) => row.transaction === transaction.id),
		).toBe(true);
		const report = await db.transaction((tx) =>
			buildReport(tx, adminUser, { from: "2025-01-01", to: "2025-12-31" }),
		);
		expect(before.years[0].cents).toBe("800");
		expect(report.reports.vendors[0].amount).toBe(
			Number(before.years[0].cents),
		);
		expect(
			(
				await readVendors(db, await person(["vendors.view"]), {
					contracts: true,
				})
			).timeline.years,
		).toHaveLength(0);
		await save({ action: "archive", id: vendorId, active: false, revision: 2 });
		expect(await activity()).toEqual(before);
		await db
			.update(s.reconciliations)
			.set({
				reopenedAt: new Date(),
				reopenedBy: adminUser.userId,
				reason: "Review",
			})
			.where(eq(s.reconciliations.id, match.id));
		expect((await activity()).matches).toHaveLength(0);
		await expect(save(input)).rejects.toThrow();
		expect((await readVendors(db, adminUser, {})).paid).toHaveLength(3);
		expect(
			JSON.stringify(await db.select().from(s.auditEvents)).includes(secret),
		).toBe(false);
	} finally {
		await pool.end();
		await admin.query(`drop database if exists "${name}"`);
		await admin.end();
		await rm(directory, { recursive: true, force: true });
	}
}, 20000);
