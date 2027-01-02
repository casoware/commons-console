// Payments that are entered after the day they came, and the late charges that
// were issued in between.
import { randomUUID as uid } from "node:crypto";
import { desc, eq, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import { afterAll, beforeAll, expect, it } from "vitest";
import * as s from "#/db/schema";
import { migratedDatabase } from "#/db/testing";
import { firstOpenDay } from "../accounting/fiscal";
import { authorize, type Tx } from "../billing/context.server";
import {
	createDraft,
	issueInvoice,
	voidInvoice,
} from "../billing/invoices.server";
import type { PaymentInput } from "../billing/model";
import { originals } from "../billing/paper.server";
import {
	allocateReceipt,
	deposit,
	redateReceipt,
	reverseReceipt,
} from "../billing/settlement.server";
import { assemble } from "../forms/statements.server";
import { money } from "../overview/money.server";
import type { StatementRequest } from "../reports/statement";
import { buildStatement } from "../reports/statements.server";
import {
	applyLateCharges,
	changeCollections,
	readCollections,
} from "./collections.server";
import { recheckReceipt } from "./late.server";
import type { CollectionAction, Rule } from "./model";

// One connection that is never given up, because the clock is set in it.
const { pool, ...scratch } = migratedDatabase("late", {
	max: 1,
	idleTimeoutMillis: 0,
});
const db = drizzle(pool, { schema: s });
const manager = { userId: uid(), sessionId: uid() };
const clerk = { userId: uid(), sessionId: uid() };
// Sets the rule, and leaves afterwards.
const treasurer = { userId: uid(), sessionId: uid() };
const fundId = uid();
const payers = [uid(), uid()],
	homes = [uid(), uid()];
const accounts = {
	receivables: uid(),
	unapplied: uid(),
	undeposited: uid(),
	dues: uid(),
	fees: uid(),
	waived: uid(),
	cash: uid(),
};
let bankId = "";
const write = <T>(work: (tx: Tx) => Promise<T>) =>
	db.transaction((tx) => work(tx as Tx));
/** Sets the clock, in UTC. */
const at = (time: string) =>
	pool.query(
		`create or replace function clock.statement_timestamp() returns timestamptz language sql stable as $$ select '${time}'::timestamptz $$`,
	);
const noon = (day: string) => at(`${day}T17:00:00Z`);

beforeAll(async () => {
	await pool.query("create schema clock");
	await noon("2031-01-05");
	await pool.query("set search_path to clock, pg_catalog, public");
	for (const { userId, sessionId } of [manager, clerk, treasurer]) {
		await db.insert(s.user).values({
			id: userId,
			name: "Sample",
			email: `${userId}@example.test`,
			emailVerified: true,
			twoFactorEnabled: true,
		});
		await db.insert(s.session).values({
			id: sessionId,
			userId,
			token: uid(),
			expiresAt: new Date("2040-01-01"),
			factorVerified: true,
		});
	}
	await db.insert(s.association).values({
		administratorId: manager.userId,
		displayName: "Maple Hollow Homeowners Association",
		remittanceAddress: "1 Maple Hollow",
		timezone: "America/New_York",
	});
	for (const [{ userId }, rights] of [
		[manager, ["view", "post", "correct", "approve"]],
		[treasurer, ["view", "correct", "approve"]],
		[clerk, ["view", "post"]],
	] as const)
		await db.insert(s.accessGrants).values(
			rights.map((right) => ({
				role: "administrator",
				userId,
				action: `accounting.${right}`,
				startsAt: new Date(0),
			})),
		);
	await db.insert(s.fiscalPeriods).values(
		[2030, 2031].map((year) => ({
			startsOn: `${year}-01-01`,
			endsOn: `${year}-12-31`,
			yearEnd: `${year}-12-31`,
		})),
	);
	await db
		.insert(s.funds)
		.values({ id: fundId, name: "Operating", code: "OP", kind: "operating" });
	const kinds = {
		unapplied: "liability",
		dues: "income",
		fees: "income",
		waived: "expense",
	} as const;
	await db.insert(s.ledgerAccounts).values(
		Object.entries(accounts).map(([code, id]) => ({
			id,
			code,
			name: code,
			kind: kinds[code as keyof typeof kinds] ?? ("asset" as const),
		})),
	);
	for (const purpose of ["receivables", "unapplied", "undeposited"] as const)
		await db
			.insert(s.postingMappings)
			.values({ purpose, fundId, accountId: accounts[purpose] });
	const [bank] = await db
		.insert(s.bankAccounts)
		.values({
			kind: "checking",
			actorId: manager.userId,
			accountId: accounts.cash,
		})
		.returning();
	bankId = bank.id;
	await db.insert(s.billingPolicies).values({
		revision: 1,
		actorId: manager.userId,
		settings: {
			prefix: "INV-",
			title: "Invoice",
			terms: "Terms",
			instructions: "Mail a check",
			partial: true,
			order: "oldest",
		},
	});
	await db.insert(s.people).values(
		payers.map((id, i) => ({
			id,
			createdBy: manager.userId,
			name: `Owner ${i + 1}`,
			kind: "individual" as const,
			mailingAddress: `${i + 1} Maple Hollow`,
		})),
	);
	await db.insert(s.properties).values(
		homes.map((id, i) => ({
			id,
			createdBy: manager.userId,
			lotId: String(i + 1),
			streetAddress: `${i + 1} Maple Hollow`,
			status: "active" as const,
		})),
	);
	await db.insert(s.propertyRelationships).values(
		homes.map((propertyId, i) => ({
			id: uid(),
			createdBy: manager.userId,
			propertyId,
			personId: payers[i],
			role: "owner" as const,
			residence: "unknown" as const,
			startsOn: "2030-01-01",
		})),
	);
});
afterAll(async () => {
	const files = await db
		.select({ key: s.invoices.pdfKey })
		.from(s.invoices)
		.catch(() => []);
	for (const { key } of files) if (key) await originals.deleteObject(key);
	await scratch.drop();
});

async function change(input: CollectionAction, actor = manager) {
	return changeCollections(actor, input, db as never);
}
const rule: Rule = {
	from: "2030-01-01",
	note: "Board resolution",
	grace: 10,
	flat: null,
	bps: 1000,
	base: "outstanding",
	monthly: false,
	repeatDays: null,
	cap: null,
	imported: false,
	accountId: accounts.fees,
	reminder: null,
	escalate: null,
};
const adopt = (values: Partial<Rule> = {}, scope = "association") =>
	change({
		action: "rule",
		scope: scope as "association",
		reason: "",
		rule: { ...rule, ...values },
	});
const apply = () => applyLateCharges(undefined, db as never);
/** The standing late charges of an invoice, oldest first. */
const charges = (id: string) =>
	db
		.select({
			id: s.invoiceCharges.id,
			cents: s.invoiceCharges.cents,
			cycle: s.invoiceCharges.cycle,
			day: s.invoiceCharges.day,
		})
		.from(s.invoiceCharges)
		.where(
			sql`${s.invoiceCharges.invoiceId}=${id} and ${s.invoiceCharges.removalId} is null`,
		)
		.orderBy(s.invoiceCharges.cycle);
/** Where payments put late charges from now on. */
const order = async (late: "dated" | "first") => {
	const [last] = await db
		.select()
		.from(s.billingPolicies)
		.orderBy(desc(s.billingPolicies.revision))
		.limit(1);
	await db.insert(s.billingPolicies).values({
		revision: last.revision + 1,
		actorId: manager.userId,
		settings: { ...last.settings, late },
	});
};
async function invoice(issueDate: string, dueOn: string, home = 0) {
	const id = uid();
	await write(async (tx) => {
		await createDraft(tx, manager, id, {
			payerId: payers[home],
			propertyId: homes[home],
			fundId,
			issueDate,
			dueDates: [dueOn],
			items: [
				{
					kind: "annual",
					description: "Dues",
					quantity: 1000,
					unitCents: 10000,
					accountId: accounts.dues,
				},
			],
		});
		await issueInvoice(tx, manager, id);
	});
	return id;
}
/** What owners owe in the report and in the control account, on a day. */
async function ties(day: string) {
	const sheet = await owedByOwners(day);
	const owed = last(sheet, "Owed by owners");
	expect([day, (await ledger(day)).receivables]).toEqual([day, owed]);
	expect(last(sheet, "Check: difference from the general ledger")).toBe(0);
	return owed;
}
/** Records a payment as Billing does, with what follows from it. */
async function record(
	invoiceIds: string[],
	amount: number,
	receivedOn: string,
	values: Partial<PaymentInput> = {},
	actor = clerk,
) {
	const id = uid();
	const removed = await write(async (tx) => {
		await allocateReceipt(tx, actor, {
			id,
			kind: "check",
			payerId: payers[0],
			propertyId: homes[0],
			fundId,
			invoiceIds,
			amount,
			receivedOn,
			reference: `Check ${id.slice(0, 8)}`,
			...values,
		});
		return recheckReceipt(tx, authorize(actor, "view"), id);
	});
	return { id, removed };
}
const pay = async (...input: Parameters<typeof record>) =>
	(await record(...input)).id;
async function open(id: string, asOf?: string) {
	const { list } = await readCollections(manager, db as never, asOf);
	const row = list.find((one) => one.id === id);
	if (!row) throw new Error("The invoice is not listed.");
	return row;
}
/** Applies what is due, and returns the one charge of this invoice. */
async function assess(id: string) {
	expect(await apply()).toEqual({ charged: 1, removed: 0, failed: 0 });
	const [charge] = await charges(id);
	return charge.id;
}
const fees = async (id: string) =>
	(await open(id)).due.map((charge) => charge.fee);
const remove = (id: string, paid: number, actor = manager) =>
	change({ action: "remove", id, cause: "board", paid }, actor);
/** What the first owner has in credit for that home and fund. */
async function credit() {
	const rows = await db
		.select()
		.from(s.receipts)
		.where(
			sql`reversal_id is null and payer_id=${payers[0]} and property_id=${homes[0]} and fund_id=${fundId}`,
		);
	return rows.reduce((sum, row) => sum + row.creditDelta, 0);
}
/** What each account holds at the end of a day. Debits are positive. */
async function ledger(day = "2031-12-31") {
	const { rows } = await pool.query<{
		account: string;
		debits: number;
		gap: number;
	}>(
		`select l.account_id as account,sum(case l.side when 'debit' then l.cents else -l.cents end)::int as debits
 from journal_line l join journal_entry e on e.id=l.entry_id where e.accounting_date<=$1 group by 1`,
		[day],
	);
	const { rows: uneven } = await pool.query(
		`select l.entry_id,l.fund_id from journal_line l group by 1,2 having sum(case l.side when 'debit' then l.cents else -l.cents end)<>0`,
	);
	// Each entry balances in each fund, always.
	expect(uneven).toEqual([]);
	return Object.fromEntries(
		Object.entries(accounts).map(([name, id]) => [
			name,
			rows.find((row) => row.account === id)?.debits ?? 0,
		]),
	);
}
async function moved(before: Record<string, number>) {
	const after = await ledger();
	return Object.fromEntries(
		Object.entries(after)
			.map(([name, cents]) => [name, cents - before[name]] as const)
			.filter(([, cents]) => cents),
	);
}
const owedByOwners = (to: string, more: Partial<StatementRequest> = {}) =>
	write((tx) =>
		buildStatement(tx, manager, {
			report: "receivable",
			from: to,
			to,
			...more,
		}),
	);
type Sheet = Awaited<ReturnType<typeof owedByOwners>>;
const last = (sheet: Sheet, label: string) =>
	sheet.lines.find((line) => line.label === label)?.cells?.at(-1);

it("charges nothing without a rule, and each cycle once under one", async () => {
	await noon("2030-03-20");
	const bill = await invoice("2030-02-01", "2030-03-01");
	const start = await ledger();
	const nothing = { charged: 0, removed: 0, failed: 0 };
	expect(await apply()).toEqual(nothing);
	await change(
		{ action: "rule", scope: "association", reason: "", rule },
		treasurer,
	);
	// The rule keeps working after the person who set it has left.
	await db
		.update(s.accessGrants)
		.set({ revokedAt: new Date("2030-03-01") })
		.where(eq(s.accessGrants.userId, treasurer.userId));
	expect(await apply()).toEqual({ charged: 1, removed: 0, failed: 0 });
	expect(await moved(start)).toEqual({ receivables: 1000, fees: -1000 });
	expect(await apply()).toEqual(nothing);
	await noon("2030-06-20");
	expect(await apply()).toEqual(nothing);
	const [first] = await charges(bill);
	expect(first).toMatchObject({ cents: 1000, cycle: 0, day: "2030-03-20" });
	// It is a line of the same invoice. No other invoice came of it.
	expect((await open(bill)).remaining).toBe(11000);
	expect(await db.$count(s.invoices)).toBe(1);
	// Each step is on record as the system's, under this rule.
	const audited = await db
		.select()
		.from(s.auditEvents)
		.where(eq(s.auditEvents.subjectId, first.id));
	expect(audited.map((event) => event.action)).toEqual([
		"accounting.collection.charge",
	]);
	for (const event of audited)
		expect(event).toMatchObject({
			actorType: "system",
			metadata: { revision: 1 },
		});
	// Monthly from here on: one for each month that passed, and no second one.
	await adopt({ monthly: true }, bill);
	expect(await apply()).toEqual({ charged: 3, removed: 0, failed: 0 });
	expect(await apply()).toEqual(nothing);
	expect((await charges(bill)).map((charge) => charge.cycle)).toEqual([
		0, 1, 2, 3,
	]);
	expect(await ties("2030-06-20")).toBe(14000);
	expect(await ties("2030-04-01")).toBe(11000);
	// A closing statement asks for the same, as of its day.
	for (const [day, cents] of [
		["2030-04-01", "11000"],
		["2030-06-20", "14000"],
	]) {
		const closing = await write((tx) =>
			assemble(tx, sql`true`, homes[0], day, "", []),
		);
		expect(closing.receivables).toBe(cents);
		expect(closing.open.map((row) => row.remaining)).toEqual([cents]);
	}
	// The dues were due first, so they are paid first.
	await pay([bill], 10000, "2030-06-20");
	expect((await open(bill)).parts.map((part) => part.remaining)).toEqual([
		0, 1000, 1000, 1000, 1000,
	]);
	// The overview counts the late charges too, or it would contradict Billing.
	expect(await money(db, manager)).toMatchObject({
		owed: { cents: await ties("2030-06-20") },
		year: { billed: 14000, collected: 10000, waived: 0 },
	});
	await noon("2030-08-20");
	expect(await apply()).toEqual(nothing);
	for (const { id } of await charges(bill)) await remove(id, 0);
	expect(await moved(start)).toEqual({
		undeposited: 10000,
		receivables: -10000,
	});
});

it("charges on what was open when the grace ended", async () => {
	await adopt();
	await noon("2031-03-20");
	const bill = await invoice("2031-02-01", "2031-03-01");
	expect(await fees(bill)).toEqual([1000]);
	// Received in time, and entered late.
	const part = await pay([bill], 4000, "2031-03-05");
	expect(await fees(bill)).toEqual([600]);
	// Received after the grace, so it takes nothing off the fee.
	await pay([bill], 1000, "2031-03-12");
	expect(await open(bill)).toMatchObject({ remaining: 5000 });
	expect(await fees(bill)).toEqual([600]);
	// A wrong day is corrected, by a person with the right to.
	const redate = (receivedOn: string, actor = manager) =>
		write((tx) =>
			redateReceipt(tx, actor, {
				action: "redate",
				id: part,
				receivedOn,
				reason: "Postmark",
			}),
		);
	await expect(redate("2031-03-04", clerk)).rejects.toThrow();
	await expect(redate("2031-03-21")).rejects.toThrow(/posted on 2031-03-05/);
	await redate("2031-03-04");
	// The last day of the grace is in time.
	await pay([bill], 5000, "2031-03-11");
	expect(await fees(bill)).toEqual([]);
	expect((await apply()).charged).toBe(0);
	// Aging on a day that is over counts what had been received by then.
	expect((await open(bill, "2031-03-10")).remaining).toBe(6000);
	expect((await open(bill, "2031-03-04")).remaining).toBe(6000);
	expect((await open(bill, "2031-03-03")).remaining).toBe(10000);
});

it("takes a charge back when a payment that came in time is entered", async () => {
	await noon("2031-03-20");
	const bill = await invoice("2031-02-01", "2031-03-01");
	const start = await ledger();
	const held = await credit();
	await order("first");
	const charge = await assess(bill);
	await pay([bill], 400, "2031-03-20");
	await pay(
		[bill],
		100,
		"2031-03-20",
		{ kind: "writeoff", accountId: accounts.waived },
		manager,
	);
	// Recorded by somebody who could not correct the books themselves.
	const check = await record([bill], 10000, "2031-03-08");
	expect(check.removed).toMatchObject([{ cents: 1000, due: 0, credit: 400 }]);
	// Only the two payments are left, one of them as credit.
	expect(await moved(start)).toEqual({
		undeposited: 10400,
		receivables: -10000,
		unapplied: -400,
	});
	expect((await credit()) - held).toBe(400);
	expect(await ties("2031-03-20")).toBe(0);
	const [history] = await db
		.select()
		.from(s.invoiceCharges)
		.where(eq(s.invoiceCharges.id, charge));
	expect(history).toMatchObject({
		removedBy: null,
		removedOn: "2031-03-20",
		reason: "Paid on time: received 2031-03-08",
	});
	await expect(remove(charge, 0)).rejects.toThrow(/already removed/);
	expect(await apply()).toEqual({ charged: 0, removed: 0, failed: 0 });
	// The check bounced, so the dues were late after all.
	await write((tx) =>
		reverseReceipt(tx, manager, {
			action: "reverse",
			id: check.id,
			accountingDate: "2031-03-20",
			reason: "Bounced",
		}),
	);
	await assess(bill);
	// Part of it came in time. The charge is for the rest from then on.
	const { removed } = await record([bill], 4000, "2031-03-08");
	expect(removed).toMatchObject([{ cents: 1000, due: 600, credit: 0 }]);
	expect(await charges(bill)).toMatchObject([{ cents: 600, cycle: 0 }]);
	expect(await apply()).toEqual({ charged: 0, removed: 0, failed: 0 });
	expect(await ties("2031-03-20")).toBe(6600);
	await pay([bill], 6000, "2031-03-08");
	expect(await charges(bill)).toEqual([]);
	expect(await ties("2031-03-20")).toBe(0);
	await order("dated");
});

it("removes a late charge once, and only what it posted", async () => {
	await noon("2031-03-20");
	const bill = await invoice("2031-02-01", "2031-03-01");
	const charge = await assess(bill);
	const held = await credit();
	await order("first");
	const check = await pay([bill], 400, "2031-03-20");
	await order("dated");
	expect((await open(bill)).remaining).toBe(10600);
	const before = await ledger();
	await expect(remove(charge, 400, clerk)).rejects.toThrow();
	await expect(remove(charge, 0)).rejects.toThrow(/payments on this charge/);
	await expect(remove(bill, 0)).rejects.toThrow(/late charge/);
	expect(await moved(before)).toEqual({});
	await remove(charge, 400);
	expect((await open(bill)).remaining).toBe(10000);
	expect(await ties("2031-03-20")).toBe(10000);
	// The fee and what was paid on it are back.
	const back = { receivables: -600, unapplied: -400, fees: 1000 };
	expect(await moved(before)).toEqual(back);
	expect((await credit()) - held).toBe(400);
	await expect(remove(charge, 400)).rejects.toThrow(/already removed/);
	await expect(remove(charge, 0)).rejects.toThrow(/already removed/);
	// The check bounced after all, so the credit goes too.
	await write((tx) =>
		reverseReceipt(tx, manager, {
			action: "reverse",
			id: check,
			accountingDate: "2031-03-20",
			reason: "Bounced",
		}),
	);
	expect(await credit()).toBe(held);
	expect(await moved(before)).toEqual({
		receivables: -600,
		undeposited: -400,
		fees: 1000,
	});
	// A person took it back, so no run charges it again until one lets it.
	await noon("2031-04-20");
	expect(await open(bill)).toMatchObject({ due: [], spared: true });
	expect((await apply()).charged).toBe(0);
	const hold = (kind: "waiver" | "release") =>
		change({ action: "hold", id: bill, kind, reason: "Board vote" });
	await hold("release");
	expect(await fees(bill)).toEqual([1000]);
	await hold("waiver");
	expect((await apply()).charged).toBe(0);
	await hold("release");
	// A balance from before the move is charged only if the rule says so.
	const imported = (imported: boolean) =>
		db.update(s.invoices).set({ imported }).where(eq(s.invoices.id, bill));
	await imported(true);
	expect(await fees(bill)).toEqual([]);
	await adopt({ imported: true });
	expect(await fees(bill)).toEqual([1000]);
	await imported(false);
	// Nothing is charged for a day before the rule starts.
	await adopt({ from: "2031-04-20" });
	expect(await fees(bill)).toEqual([]);
	await adopt();
	await pay([bill], 10000, "2031-03-15");
});

it("changes nothing when one payment on the charge cannot be undone", async () => {
	await noon("2031-03-20");
	const bill = await invoice("2031-02-01", "2031-03-01");
	const charge = await assess(bill);
	await order("first");
	await pay([bill], 400, "2031-03-20");
	await order("dated");
	// This write-off covers part of the dues and the rest of the charge.
	const writeoff = await pay(
		[bill],
		10600,
		"2031-03-20",
		{ kind: "writeoff", accountId: accounts.waived },
		manager,
	);
	const before = await ledger();
	const held = await credit();
	await expect(remove(charge, 1000)).rejects.toThrow(/covers other amounts/);
	expect(await moved(before)).toEqual({});
	expect(await credit()).toBe(held);
	await write((tx) =>
		reverseReceipt(tx, manager, {
			action: "reverse",
			id: writeoff,
			accountingDate: "2031-03-20",
			reason: "Entered again",
		}),
	);
	await remove(charge, 400);
	expect((await credit()) - held).toBe(400);
	await pay([bill], 10000, "2031-03-20");
});

it("counts a payment on the day it came and posts it on its own day", async () => {
	await noon("2031-06-20");
	const mine = [
		await invoice("2031-05-01", "2031-05-31"),
		await invoice("2031-05-02", "2031-06-01"),
	];
	const other = await invoice("2031-05-01", "2031-05-31", 1);
	await pay([mine[0]], 10000, "2031-06-02", { postedOn: "2031-06-15" });
	expect((await open(mine[0], "2031-06-02")).remaining).toBe(0);
	// The report follows the posted day, so it ties on every day.
	for (const [day, owed] of [
		["2031-05-01", 20000],
		["2031-06-01", 30000],
		["2031-06-02", 30000],
		["2031-06-14", 30000],
		["2031-06-15", 20000],
		["2031-06-20", 20000],
	] as const) {
		const sheet = await owedByOwners(day);
		expect([day, last(sheet, "Owed by owners")]).toEqual([day, owed]);
		expect([day, (await ledger(day)).receivables]).toEqual([day, owed]);
	}
	const between = await owedByOwners("2031-06-10");
	expect(last(between, "Owed after these payments")).toBe(20000);
	// A subtotal where a home has more than one line, or one line for each.
	const totals = between.lines.filter((line) => line.label.startsWith("Total"));
	expect(totals.map((line) => line.cells?.at(-1))).toEqual([20000]);
	const brief = await owedByOwners("2031-06-10", { per: "home" });
	expect(
		brief.lines.slice(0, 3).map((line) => [line.kind, line.cells?.at(-1)]),
	).toEqual([
		["line", 20000],
		["line", 10000],
		["total", 30000],
	]);
	for (const { cells } of brief.lines)
		if (cells) expect(cells.length).toBe(brief.columns.length);
	await pay([mine[1]], 10000, "2031-06-20");
	await pay([other], 10000, "2031-06-20", {
		payerId: payers[1],
		propertyId: homes[1],
	});
});

it("posts on the first open day when the received day is closed", async () => {
	await noon("2030-12-01");
	const bill = await invoice("2030-12-01", "2031-01-05");
	await noon("2031-01-25");
	await db
		.update(s.fiscalPeriods)
		.set({ locked: true })
		.where(eq(s.fiscalPeriods.startsOn, "2030-01-01"));
	const old = (await ledger("2030-12-31")).undeposited;
	const check = await pay([bill], 10000, "2030-12-20");
	expect((await ledger("2030-12-31")).undeposited).toBe(old);
	expect((await ledger("2031-01-01")).undeposited).toBe(old + 10000);
	expect((await open(bill, "2030-12-20")).remaining).toBe(0);
	const bank = (depositedOn: string) =>
		write((tx) =>
			deposit(tx, manager, {
				action: "deposit",
				id: uid(),
				receiptIds: [check],
				bankId,
				depositedOn,
				reference: "Batch",
			}),
		);
	// Before the posted day the ledger has no check to deposit.
	await expect(bank("2030-12-31")).rejects.toThrow(/posted on 2031-01-01/);
	await bank("2031-01-02");
	for (const postedOn of ["2030-12-20", "2030-12-19", "2031-01-26"])
		await expect(pay([], 100, "2030-12-20", { postedOn })).rejects.toThrow();
	await db.update(s.fiscalPeriods).set({ locked: false });
	// A later range can start where the first one ends.
	expect(
		firstOpenDay(
			"2030-12-20",
			[
				{ startsOn: "2031-01-01", endsOn: "2031-01-31" },
				{ startsOn: "2030-01-01", endsOn: "2030-12-31" },
			],
			"2031-02-10",
		),
	).toBe("2031-02-01");
});

it("voids an unpaid invoice with its late charges, and one that is paid not at all", async () => {
	await noon("2031-03-20");
	const bill = await invoice("2031-02-01", "2031-03-01");
	const start = await ledger("2031-03-20");
	await assess(bill);
	const undo = () =>
		write((tx) =>
			voidInvoice(tx, manager, {
				action: "void",
				id: bill,
				// Before the charge was added. Its own entry goes on its own day.
				accountingDate: "2031-03-10",
				reason: "Billed twice",
			}),
		);
	const check = await pay([bill], 400, "2031-03-20");
	await expect(undo()).rejects.toThrow(/allocations/);
	await write((tx) =>
		reverseReceipt(tx, manager, {
			action: "reverse",
			id: check,
			accountingDate: "2031-03-20",
			reason: "Wrong home",
		}),
	);
	await undo();
	expect(await charges(bill)).toEqual([]);
	const after = await ledger("2031-03-20");
	expect(after.receivables).toBe(start.receivables - 10000);
	expect(after.fees).toBe(start.fees);
	for (const day of ["2031-03-09", "2031-03-10", "2031-03-20"]) await ties(day);
	expect((await apply()).charged).toBe(0);
});

it("keeps the association's day on the last evening of a year", async () => {
	await noon("2031-12-01");
	const bill = await invoice("2031-12-01", "2031-12-21");
	// Half past seven on New Year's Eve. In UTC the next year has begun.
	await at("2032-01-01T00:30:00Z");
	expect((await readCollections(manager, db as never)).day).toBe("2031-12-31");
	expect((await apply()).charged).toBe(0);
	await expect(pay([bill], 2000, "2032-01-01")).rejects.toThrow(/date/);
	const check = await pay([bill], 2000, "2031-12-31");
	const [row] = await db
		.select({ day: s.journalEntries.accountingDate })
		.from(s.receipts)
		.innerJoin(s.journalEntries, eq(s.journalEntries.id, s.receipts.entryId))
		.where(eq(s.receipts.id, check));
	expect(row.day).toBe("2031-12-31");
	// The next day the grace is over, and that payment was in time.
	await at("2032-01-01T05:30:00Z");
	expect((await apply()).charged).toBe(1);
	expect(await charges(bill)).toMatchObject([
		{ cents: 800, day: "2032-01-01" },
	]);
});
