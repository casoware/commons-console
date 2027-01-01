import { randomUUID as uid } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { and, eq, inArray, isNull } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import pg from "pg";
import { afterAll, beforeAll, expect, it } from "vitest";
import * as s from "#/db/schema";
import { env } from "#/env";
import type { Actor } from "../access/access.server";
import { changeFinance } from "../accounting/finance.server";
import { changeLine } from "../accounting/statement-lines.server";
import { authorize, lockBilling } from "../billing/context.server";
import {
	completeStatement,
	previewStatement,
	reopenStatement,
} from "../reports/reconciliation.server";
import { buildReport } from "../reports/reports.server";
import { evidenceStore } from "./evidence.server";
import { type Command, command } from "./input";
import { changeVendor } from "./payables.server";
import { readVendors } from "./read.server";

const name = `corrections_${uid().replaceAll("-", "")}`;
const admin = new pg.Pool({ connectionString: env.DATABASE_URL });
const url = new URL(env.DATABASE_URL);
url.pathname = `/${name}`;
const pool = new pg.Pool({ connectionString: url.href });
const db = drizzle({ client: pool, schema: s });
let directory = "";
let store: ReturnType<typeof evidenceStore>;
// Drafts, pays, and posts, but may not correct.
let clerk: Actor, reviewer: Actor, treasurer: Actor;
let fundId = "",
	expenseId = "",
	controlId = "",
	cashId = "",
	bankId = "";
// The first half of the year gets locked by one test. Each test uses its own
// vendor, so totals do not mix.
const june = "2025-06-02",
	july = "2025-07-10",
	august = "2025-08-01";
const shared = ["vendors.view", "payables.view", "accounting.view"];

async function person(actions: string[]) {
	const actor = { userId: uid(), sessionId: uid() };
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
		token: uid(),
		expiresAt: new Date(Date.now() + 600000),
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
const save = (input: Command, a: Actor) =>
	changeVendor(db, a, command.parse(input), store);
const vendor = () =>
	save(
		{
			action: "profile",
			profile: {
				displayName: "Landscaper",
				legalName: `Landscaper ${uid()}`,
				categories: ["Grounds"],
				contacts: "",
				preferred: "",
				terms: "",
				notes: "",
				assignments: "",
				responsibleOfficeId: null,
			},
		},
		treasurer,
	);
const evidence = () => ({
	kind: "upload" as const,
	name: "bill.txt",
	body: Buffer.from(uid()).toString("base64"),
});
const find = async (id: string) => {
	const [bill] = await db
		.select()
		.from(s.payables)
		.where(eq(s.payables.id, id));
	return bill;
};
const draft = (vendorId: string, values: Record<string, unknown> = {}) =>
	save(
		{
			action: "draft",
			kind: "bill",
			vendorId,
			invoiceNumber: uid().slice(0, 8),
			description: "Mowing",
			serviceDate: june,
			dueDate: june,
			cents: 1000,
			fundId,
			accountId: expenseId,
			evidence: evidence(),
			...values,
		} as Command,
		clerk,
	);
async function approve(id: string, accountingDate = june, reason = "") {
	const { revision } = await find(id);
	await save({ action: "submit", id, revision }, clerk);
	await save(
		{
			action: "approve",
			id,
			revision: revision + 1,
			accountingDate,
			reason,
			confirmed: true,
		},
		reviewer,
	);
	return id;
}
const approved = async (vendorId: string, values = {}) =>
	approve(await draft(vendorId, values));
async function pay(
	id: string,
	cents: number,
	reference = uid().slice(0, 8),
	from = bankId,
) {
	const { revision } = await find(id);
	await save(
		{
			action: "pay",
			id,
			revision,
			cents,
			bankId: from,
			reference,
			method: "check",
			paidOn: june,
			accountingDate: june,
		},
		clerk,
	);
	const payments = await paymentsOf(id);
	const made = payments.find(
		(p) => p.reference === reference && !p.voidEntryId,
	);
	if (!made) throw new Error("missing");
	return made;
}
const paymentsOf = (id: string) =>
	db
		.select()
		.from(s.payablePayments)
		.where(eq(s.payablePayments.payableId, id));
async function voidPayment(
	id: string,
	paymentId: string,
	a = treasurer,
	accountingDate = july,
) {
	const { revision } = await find(id);
	return save(
		{
			action: "voidPayment",
			id,
			revision,
			paymentId,
			accountingDate,
			reason: "Wrong amount",
		},
		a,
	);
}
async function voidRecord(id: string, a = treasurer, accountingDate = july) {
	const { revision } = await find(id);
	return save(
		{ action: "void", id, revision, accountingDate, reason: "Entered twice" },
		a,
	);
}
const report = (to = "2025-12-31") =>
	db.transaction((tx) =>
		buildReport(tx, treasurer, { from: "2025-01-01", to }),
	);
// What the register, the reports and the ledger each say about one vendor.
async function position(vendorId: string, to?: string) {
	const bills = (
		await db.select().from(s.payables).where(eq(s.payables.vendorId, vendorId))
	).map((b) => b.id);
	const lines = await db
		.select({ line: s.journalLines, day: s.journalEntries.accountingDate })
		.from(s.journalLines)
		.innerJoin(
			s.journalEntries,
			eq(s.journalEntries.id, s.journalLines.entryId),
		)
		.where(eq(s.journalLines.vendorId, vendorId));
	const sum = (accountId: string) =>
		lines
			.filter((l) => l.line.accountId === accountId && (!to || l.day <= to))
			.reduce(
				(n, { line }) => n + (line.side === "debit" ? 1 : -1) * line.cents,
				0,
			);
	const { reports } = await report(to);
	const { timeline } = await readVendors(db, treasurer, { contracts: true });
	return {
		expense: sum(expenseId),
		owed: -sum(controlId) + 0,
		paid: -sum(cashId) + 0,
		aging: reports.payable
			.filter((r) => r.payable && bills.includes(r.payable))
			.reduce((n, r) => n + r.amount, 0),
		spend: timeline.years
			.filter((y) => y.vendor === vendorId)
			.reduce((n, y) => n + Number(y.cents), 0),
	};
}
const books = (expense: number, owed: number, paid: number) => ({
	expense,
	owed,
	paid,
	aging: owed,
	spend: paid,
});
// Every account moved by these entries comes back to zero in every fund.
async function cancels(entryIds: (string | null)[]) {
	const lines = await db
		.select()
		.from(s.journalLines)
		.where(
			inArray(
				s.journalLines.entryId,
				entryIds.filter((x) => x !== null),
			),
		);
	const totals = new Map<string, number>();
	for (const l of lines) {
		const key = `${l.fundId}/${l.accountId}`;
		totals.set(
			key,
			(totals.get(key) ?? 0) + (l.side === "debit" ? l.cents : -l.cents),
		);
	}
	return lines.length > 0 && [...totals.values()].every((n) => n === 0);
}
const bankLine = async (entryId: string) => {
	const [line] = (
		await db
			.select()
			.from(s.journalLines)
			.where(eq(s.journalLines.entryId, entryId))
	).filter((l) => l.accountId === cashId);
	return line;
};

beforeAll(async () => {
	await admin.query(`CREATE DATABASE "${name}"`);
	await migrate(db, { migrationsFolder: "drizzle" });
	directory = await mkdtemp(join(tmpdir(), "corrections-"));
	store = evidenceStore(directory);
	clerk = await person([
		...shared,
		"accounting.post",
		"payables.draft",
		"payables.pay",
	]);
	reviewer = await person([...shared, "accounting.approve", "accounting.post"]);
	treasurer = await person([
		...shared,
		"vendors.correct",
		"access.manage",
		"accounting.correct",
		"accounting.approve",
		"payables.draft",
	]);
	await db.insert(s.association).values({
		administratorId: treasurer.userId,
		displayName: "Maple Hollow Homeowners Association",
	});
	const [cash, control, expense] = await db
		.insert(s.ledgerAccounts)
		.values([
			{ kind: "asset", name: "Checking", code: "10" },
			{ kind: "liability", name: "Payables", code: "20" },
			{ kind: "expense", name: "Grounds", code: "50" },
		])
		.returning();
	const [fund] = await db
		.insert(s.funds)
		.values({ name: "Operating", code: "OP", kind: "operating" })
		.returning();
	[cashId, controlId, expenseId, fundId] = [
		cash.id,
		control.id,
		expense.id,
		fund.id,
	];
	await db
		.insert(s.postingMappings)
		.values({ accountId: controlId, fundId, purpose: "payables" });
	const [bank] = await db
		.insert(s.bankAccounts)
		.values({ kind: "checking", actorId: treasurer.userId, accountId: cashId })
		.returning();
	bankId = bank.id;
	await db.insert(s.fiscalPeriods).values([
		{ startsOn: "2025-01-01", endsOn: "2025-06-30", yearEnd: "2025-12-31" },
		{ startsOn: "2025-07-01", endsOn: "2025-12-31", yearEnd: "2025-12-31" },
	]);
	const grants = await db
		.select()
		.from(s.accessGrants)
		.where(eq(s.accessGrants.action, "accounting.approve"));
	for (const grant of grants)
		await save(
			{
				action: "authority",
				grantId: grant.id,
				maximum: null,
				allowPreparer: false,
				enabled: true,
				revision: 0,
			},
			treasurer,
		);
}, 60000);
afterAll(async () => {
	await pool.end();
	await admin.query(`DROP DATABASE IF EXISTS "${name}"`);
	await admin.end();
	await rm(directory, { recursive: true, force: true });
});

it("voids one payment, reopens exactly that much of the bill and lets the check be recorded again", async () => {
	const vendorId = await vendor();
	const id = await approved(vendorId);
	const first = await pay(id, 400, "1001");
	const second = await pay(id, 600, "1002");
	expect((await find(id)).state).toBe("paid");
	expect(await position(vendorId)).toEqual(books(1000, 0, 1000));

	for (const a of [clerk, reviewer])
		await expect(voidPayment(id, second.id, a)).rejects.toThrow(/Access/);
	expect(await position(vendorId)).toEqual(books(1000, 0, 1000));

	await voidPayment(id, second.id);
	expect(await find(id)).toMatchObject({ state: "partial", settled: 400 });
	expect(await position(vendorId)).toEqual(books(1000, 600, 400));
	const undone = (await paymentsOf(id)).find((p) => p.id === second.id);
	expect(await cancels([second.entryId, undone?.voidEntryId ?? null])).toBe(
		true,
	);
	// The report as of an earlier day still shows the payment.
	expect((await position(vendorId, june)).aging).toBe(0);
	await expect(voidPayment(id, second.id)).rejects.toThrow(/already voided/);

	const view = await readVendors(db, treasurer, {});
	expect(view.paid.filter((p) => p.payment.payableId === id)).toHaveLength(2);
	expect(
		view.voids.find((v) => v.entryId === undone?.voidEntryId),
	).toMatchObject({
		accountingDate: july,
		reason: "Wrong amount",
		actor: "Example",
		cents: 600,
	});
	const [reversal] = await db
		.select()
		.from(s.journalEntries)
		.where(eq(s.journalEntries.id, undone?.voidEntryId ?? ""));
	expect(reversal.reversalOf).toBe(second.entryId);
	expect(reversal.memo).toContain(june);
	// Neither side of a voided check stays on the list of outstanding items.
	const outstanding = (await report()).reports.exceptions.filter(
		(r) => r.entry === second.entryId || r.entry === reversal.id,
	);
	expect(outstanding).toHaveLength(0);

	await pay(id, 600, "1002");
	expect(await position(vendorId)).toEqual(books(1000, 0, 1000));
	await voidPayment(id, first.id);
	expect(await position(vendorId)).toEqual(books(1000, 400, 600));
});

it("keeps a completed reconciliation intact and releases a cleared date otherwise", async () => {
	const vendorId = await vendor();
	const id = await approved(vendorId);
	const payment = await pay(id, 1000);
	const line = await bankLine(payment.entryId);
	const transactionId = uid(),
		reconciliationId = uid();
	const [source] = await db
		.insert(s.statementImports)
		.values({
			bankId,
			actorId: treasurer.userId,
			format: "csv",
			storageKey: uid(),
			digest: uid(),
			byteCount: 1,
			rowCount: 1,
			totalCents: -1000,
		})
		.returning();
	const range = { startsOn: "2025-06-01", endsOn: "2025-06-30" };
	const row = {
		id: line.id,
		entryId: payment.entryId,
		day: june,
		reference: payment.reference,
		type: "payable.payment",
		party: "",
		amount: -1000,
		clearedOn: null,
		matched: transactionId,
	};
	await db.insert(s.reconciliations).values({
		id: reconciliationId,
		actorId: treasurer.userId,
		digest: uid(),
		bankId,
		importId: source.id,
		...range,
		statement: {
			bankId,
			importId: source.id,
			...range,
			opening: 0,
			closing: -1000,
			matches: [{ transactionId, lineIds: [line.id] }],
		},
		snapshot: {
			bank: [{ id: transactionId, day: june, description: "", amount: -1000 }],
			book: [row],
			adjustments: [],
			unmatched: [],
			transit: [],
			checks: [],
			expected: -1000,
			statementVariance: 0,
			bookVariance: 0,
			bookBalance: -1000,
			priorBalance: 0,
			openingVariance: 0,
		},
	});
	await expect(voidPayment(id, payment.id)).rejects.toThrow(
		/reconciliation ending 2025-06-30. Reopen/,
	);
	expect(await position(vendorId)).toEqual(books(1000, 0, 1000));
	await db.transaction((tx) =>
		reopenStatement(
			tx,
			treasurer,
			authorize(treasurer, "correct"),
			reconciliationId,
			"Wrong check",
		),
	);
	const cleared = async () =>
		(await readVendors(db, treasurer, {})).paid.find(
			(p) => p.payment.id === payment.id,
		)?.clearedOn;
	const [last] = await db
		.select()
		.from(s.clearanceEvents)
		.where(eq(s.clearanceEvents.lineId, line.id));
	await db.transaction((tx) =>
		changeFinance(tx, treasurer, {
			action: "clear",
			lineId: line.id,
			revision: last.revision,
			clearedOn: june,
		}),
	);
	expect(await cleared()).toBe(june);
	await voidPayment(id, payment.id);
	expect(await cleared()).toBeNull();
	expect(await position(vendorId)).toEqual(books(1000, 1000, 0));
});

it("frees the bank line of a voided payment until its reconciliation is completed", async () => {
	const [account] = await db
		.insert(s.ledgerAccounts)
		.values({ kind: "asset", name: "Second checking", code: "11" })
		.returning();
	const [second] = await db
		.insert(s.bankAccounts)
		.values({
			kind: "checking",
			actorId: treasurer.userId,
			accountId: account.id,
			zeroOpeningOn: "2025-01-01",
		})
		.returning();
	const change = (input: Parameters<typeof changeLine>[2]) =>
		db.transaction((tx) => changeLine(tx, treasurer, input));
	await change({
		action: "line",
		bankId: second.id,
		occurredOn: "2025-06-05",
		cents: -1000,
		description: "Check",
	});
	const [{ id: transactionId }] = await db
		.select()
		.from(s.bankTransactions)
		.where(eq(s.bankTransactions.bankId, second.id));
	const match = async (entryId: string) => {
		const lines = await db
			.select()
			.from(s.journalLines)
			.where(
				and(
					eq(s.journalLines.entryId, entryId),
					eq(s.journalLines.accountId, account.id),
				),
			);
		await change({
			action: "match",
			transactionId,
			lineIds: lines.map((line) => line.id),
		});
	};
	const active = () =>
		db
			.select()
			.from(s.bankMatches)
			.where(
				and(
					eq(s.bankMatches.transactionId, transactionId),
					isNull(s.bankMatches.releasedAt),
				),
			);
	const statement = {
		bankId: second.id,
		startsOn: "2025-06-01",
		endsOn: "2025-06-30",
		opening: 0,
		closing: -1000,
	};
	const review = (input = statement) => previewStatement(treasurer, input, db);

	const id = await approved(await vendor());
	const wrong = await pay(id, 1000, "2001", second.id);
	await match(wrong.entryId);
	expect((await review()).ready).toBe(true);
	await voidPayment(id, wrong.id);
	expect(await active()).toHaveLength(0);
	expect((await review()).result.unmatched.map((row) => row.id)).toEqual([
		transactionId,
	]);

	const right = await pay(id, 1000, "2001", second.id);
	await match(right.entryId);
	// The void posts in July, so in June its check was still outstanding.
	const june = await review();
	expect(june.result.checks.map((row) => row.entryId)).toEqual([wrong.entryId]);
	const all = await review({ ...statement, endsOn: "2025-07-31" });
	expect([...all.result.checks, ...all.result.transit]).toEqual([]);
	expect(june.ready && all.ready).toBe(true);

	const allowed = authorize(treasurer, "correct");
	await db.transaction(async (tx) => {
		await lockBilling(tx, allowed);
		await completeStatement(tx, treasurer, allowed, {
			action: "reconcile",
			id: uid(),
			digest: june.digest,
			statement,
		});
	});
	await expect(voidPayment(id, right.id)).rejects.toThrow(
		/reconciliation ending 2025-06-30. Reopen/,
	);
	expect(await active()).toHaveLength(1);
});

it("voids an unpaid bill, and only the unpaid part of a partly paid one", async () => {
	const vendorId = await vendor();
	const unpaid = await approved(vendorId, { invoiceNumber: "A-1" });
	await expect(voidRecord(unpaid, clerk)).rejects.toThrow(/Access/);
	await expect(voidRecord(unpaid, reviewer)).rejects.toThrow(/Access/);
	await voidRecord(unpaid);
	expect(await position(vendorId)).toEqual(books(0, 0, 0));
	expect((await position(vendorId, june)).aging).toBe(1000);
	await expect(voidRecord(unpaid)).rejects.toThrow(/already voided/);
	await expect(pay(unpaid, 1000)).rejects.toThrow(/Approval is required/);
	// The corrected bill reuses the number without a duplicate warning.
	const again = await approved(vendorId, { invoiceNumber: "A-1", cents: 900 });
	expect(await position(vendorId)).toEqual(books(900, 900, 0));
	await pay(again, 900);
	await expect(voidRecord(again)).rejects.toThrow(/payments or credits first/);

	const other = await vendor();
	const partly = await approved(other);
	const payment = await pay(partly, 400);
	await voidRecord(partly);
	expect(await find(partly)).toMatchObject({ state: "void", settled: 400 });
	expect(await position(other)).toEqual(books(400, 0, 400));
	// Voiding the remaining payment later leaves no stray liability or expense.
	await expect(
		voidPayment(partly, payment.id, treasurer, june),
	).rejects.toThrow(/on or after 2025-07-10/);
	await voidPayment(partly, payment.id, treasurer, august);
	expect(await find(partly)).toMatchObject({ state: "void", settled: 0 });
	expect(await position(other)).toEqual(books(0, 0, 0));
	expect((await position(other, july)).owed).toBe(0);
	expect(
		(await report()).reports.exceptions.filter((r) =>
			r.detail.includes("payable.void"),
		),
	).toHaveLength(0);
});

it("reverses an applied vendor credit and leaves unposted records to review", async () => {
	const vendorId = await vendor();
	const id = await approved(vendorId);
	const credit = await save(
		{
			action: "credit",
			originalId: id,
			cents: 1000,
			serviceDate: june,
			invoiceNumber: "CR-1",
			description: "Missed visits",
			evidence: evidence(),
		},
		clerk,
	);
	await expect(voidRecord(credit)).rejects.toThrow(/never posted/);
	await approve(credit);
	expect((await find(id)).state).toBe("paid");
	expect(await position(vendorId)).toEqual(books(0, 0, 0));
	await expect(voidRecord(credit, clerk)).rejects.toThrow(/Access/);
	await voidRecord(credit);
	expect(await find(id)).toMatchObject({ state: "approved", settled: 0 });
	expect(await find(credit)).toMatchObject({ state: "void", settled: 0 });
	expect(await position(vendorId)).toEqual(books(1000, 1000, 0));
	await expect(voidRecord(credit)).rejects.toThrow(/already voided/);

	const rejected = await draft(vendorId);
	await save({ action: "submit", id: rejected, revision: 1 }, clerk);
	const entries = (await db.select().from(s.journalEntries)).length;
	await save(
		{
			action: "review",
			id: rejected,
			revision: 2,
			decision: "rejected",
			reason: "Not ours",
		},
		reviewer,
	);
	expect((await find(rejected)).state).toBe("rejected");
	expect(await db.select().from(s.journalEntries)).toHaveLength(entries);
});

it("bars a person with an interest in the payee from voiding", async () => {
	const vendorId = await vendor();
	const id = await approved(vendorId);
	const conflict = await save(
		{ action: "conflict", vendorId, userId: treasurer.userId },
		treasurer,
	);
	await expect(voidRecord(id)).rejects.toThrow(/interest/);
	await save({ action: "clear", id: conflict }, treasurer);
	const claim = await approve(
		await save(
			{
				action: "reimburse",
				claimantId: treasurer.userId,
				invoiceNumber: "R-1",
				description: "Stamps",
				serviceDate: june,
				dueDate: null,
				cents: 500,
				fundId,
				accountId: expenseId,
				evidence: evidence(),
			},
			clerk,
		),
	);
	const payment = await pay(claim, 500);
	await expect(voidPayment(claim, payment.id)).rejects.toThrow(/interest/);
	await voidRecord(id);
	expect(await position(vendorId)).toEqual(books(0, 0, 0));
});

it("blocks approval only for a likely duplicate", async () => {
	const vendorId = await vendor();
	const first = await approved(vendorId, { invoiceNumber: "M-06" });
	const flagged = async (id: string) =>
		(await readVendors(db, clerk, {})).attention
			.filter((m) => m.id === id)
			.map((m) => m.likely);
	const nextMonth = await draft(vendorId, { serviceDate: "2025-07-02" });
	expect(await flagged(nextMonth)).toEqual([]);
	await approve(nextMonth);
	const soon = await draft(vendorId, { serviceDate: "2025-06-10" });
	expect(await flagged(soon)).toEqual([false]);
	await approve(soon);
	for (const values of [
		{ invoiceNumber: " m-06 ", cents: 700, serviceDate: "2025-09-01" },
		{ serviceDate: june },
	]) {
		const id = await draft(vendorId, values);
		expect(await flagged(id)).toContain(true);
		await expect(approve(id)).rejects.toThrow(/possible duplicate/);
		await save(
			{
				action: "review",
				id,
				revision: 2,
				decision: "rejected",
				reason: "Duplicate",
			},
			reviewer,
		);
	}
	const elsewhere = await draft(await vendor(), { invoiceNumber: "M-06" });
	expect(await flagged(elsewhere)).toEqual([]);
	expect(await flagged(first)).toEqual([false]);
});

// Runs last because it locks the first half of the year.
it("posts the void of a payment from a closed period in the open one", async () => {
	const vendorId = await vendor();
	const id = await approved(vendorId);
	const payment = await pay(id, 1000);
	await db
		.update(s.fiscalPeriods)
		.set({ locked: true })
		.where(eq(s.fiscalPeriods.startsOn, "2025-01-01"));
	await expect(
		voidPayment(id, payment.id, treasurer, "2025-06-30"),
	).rejects.toThrow(/open period/);
	expect(await find(id)).toMatchObject({ state: "paid", settled: 1000 });
	await voidPayment(id, payment.id, treasurer, july);
	expect(await position(vendorId)).toEqual(books(1000, 1000, 0));
	expect(await position(vendorId, "2025-06-30")).toMatchObject({
		owed: 0,
		paid: 1000,
		aging: 0,
	});
	const made = (await paymentsOf(id))[0];
	const [entry] = await db
		.select()
		.from(s.journalEntries)
		.where(eq(s.journalEntries.id, made.voidEntryId ?? ""));
	expect(entry).toMatchObject({
		accountingDate: july,
		memo: `Original entry dated ${june}`,
	});
});
