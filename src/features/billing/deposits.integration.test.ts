import { randomUUID as uid } from "node:crypto";
import { and, eq, inArray, isNull } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import { afterAll, beforeAll, expect, it } from "vitest";
import * as s from "#/db/schema";
import { migratedDatabase } from "#/db/testing";
import { matchWaiting } from "../accounting/matching.server";
import { changeLine } from "../accounting/statement-lines.server";
import { plusDays } from "../payments/model";
import { buildReport } from "../reports/reports.server";
import { buildStatement } from "../reports/statements.server";
import { authorize, balances, type Tx } from "./context.server";
import { createDraft, issueInvoice } from "./invoices.server";
import type { PaymentInput } from "./model";
import { originals } from "./paper.server";
import {
	allocateReceipt,
	deposit,
	reverseDeposit,
	reverseReceipt,
} from "./settlement.server";

const scratch = migratedDatabase("deposits");
const { pool } = scratch;
const db = drizzle({ client: pool, schema: s });
const treasurer = { userId: uid(), sessionId: uid() };
const clerk = { userId: uid(), sessionId: uid() };
const fundId = uid(),
	income = uid(),
	payerId = uid(),
	propertyId = uid();
const accounts = {
	cash: uid(),
	receivables: uid(),
	unapplied: uid(),
	undeposited: uid(),
};
const cards = uid();
let bankId = "",
	day = "";
const write = <T>(work: (tx: Tx) => Promise<T>) => db.transaction(work);

beforeAll(async () => {
	for (const { userId, sessionId } of [treasurer, clerk]) {
		await db.insert(s.user).values({
			id: userId,
			name: "Example",
			email: `${userId}@example.test`,
			emailVerified: true,
			twoFactorEnabled: true,
		});
		await db.insert(s.session).values({
			id: sessionId,
			userId,
			token: uid(),
			expiresAt: new Date(Date.now() + 600000),
			factorVerified: true,
		});
	}
	await db.insert(s.association).values({
		administratorId: treasurer.userId,
		displayName: "Maple Hollow Homeowners Association",
		remittanceAddress: "1 Maple Hollow",
	});
	const grant = (userId: string, actions: string[]) =>
		db.insert(s.accessGrants).values(
			actions.map((action) => ({
				role: "administrator",
				userId,
				action: `accounting.${action}`,
			})),
		);
	await grant(treasurer.userId, ["view", "post", "correct"]);
	await grant(clerk.userId, ["view", "post"]);
	const {
		rows: [now],
	} = await pool.query<{ day: string }>(
		`select (now() at time zone 'America/New_York')::date::text as day`,
	);
	day = now.day;
	await db.insert(s.fiscalPeriods).values({
		startsOn: plusDays(day, -400),
		endsOn: plusDays(day, 400),
		yearEnd: plusDays(day, 400),
	});
	await db
		.insert(s.funds)
		.values({ id: fundId, name: "Operating", code: "OP", kind: "operating" });
	await db.insert(s.ledgerAccounts).values([
		{ id: income, name: "Dues", code: "400", kind: "income" as const },
		{ id: cards, name: "Cards", code: "500", kind: "expense" as const },
		...Object.entries(accounts).map(([code, id]) => ({
			id,
			code,
			name: code,
			kind: code === "unapplied" ? ("liability" as const) : ("asset" as const),
		})),
	]);
	for (const purpose of ["receivables", "unapplied", "undeposited"] as const)
		await db
			.insert(s.postingMappings)
			.values({ purpose, fundId, accountId: accounts[purpose] });
	await db
		.insert(s.postingMappings)
		.values({ purpose: "processorFees", fundId, accountId: cards });
	const [bank] = await db
		.insert(s.bankAccounts)
		.values({
			kind: "checking",
			actorId: treasurer.userId,
			accountId: accounts.cash,
		})
		.returning();
	bankId = bank.id;
	await db.insert(s.billingPolicies).values({
		revision: 1,
		actorId: treasurer.userId,
		settings: {
			prefix: "INV-",
			title: "Invoice",
			terms: "Terms",
			instructions: "Mail a check",
			partial: true,
			order: "oldest",
		},
	});
	await db.insert(s.people).values({
		id: payerId,
		createdBy: treasurer.userId,
		name: "Owner",
		kind: "individual",
		mailingAddress: "1 Maple Hollow",
	});
	await db.insert(s.properties).values({
		id: propertyId,
		createdBy: treasurer.userId,
		lotId: "1",
		streetAddress: "1 Maple Hollow",
		status: "active",
	});
});
afterAll(async () => {
	const files = await db
		.select({ key: s.invoices.pdfKey })
		.from(s.invoices)
		.catch(() => []);
	for (const { key } of files) if (key) await originals.deleteObject(key);
	await scratch.drop();
});

async function invoice() {
	const id = uid();
	await write(async (tx) => {
		await createDraft(tx, treasurer, id, {
			payerId,
			propertyId,
			fundId,
			issueDate: plusDays(day, -30),
			dueDates: [plusDays(day, -20)],
			items: [
				{
					kind: "other",
					description: "Gate remote",
					quantity: 1000,
					unitCents: 10000,
					accountId: income,
				},
			],
		});
		await issueInvoice(tx, treasurer, id);
	});
	return id;
}
async function receive(
	invoiceIds: string[],
	amount = 10000,
	values: Partial<PaymentInput> = {},
) {
	return write((tx) =>
		allocateReceipt(tx, treasurer, {
			kind: "check",
			id: uid(),
			payerId,
			propertyId,
			invoiceIds,
			fundId,
			amount,
			receivedOn: plusDays(day, -10),
			reference: uid().slice(0, 8),
			...values,
		}),
	);
}
async function bank(receiptIds: string[], feeCents?: number) {
	const id = uid();
	await write((tx) =>
		deposit(tx, treasurer, {
			action: "deposit",
			id,
			receiptIds,
			bankId,
			depositedOn: plusDays(day, -5),
			reference: "Batch",
			...(feeCents ? { feeCents } : {}),
		}),
	);
	return id;
}
const correct = (
	action: "undeposit" | "reverse" | "returned",
	id: string,
	actor = treasurer,
	accountingDate = day,
) =>
	write((tx) =>
		action === "undeposit"
			? reverseDeposit(tx, actor, {
					action,
					id,
					accountingDate,
					reason: "Correction",
				})
			: reverseReceipt(tx, actor, {
					action,
					id,
					accountingDate,
					reason: "Correction",
				}),
	);
const owed = async (id: string) =>
	(await write((tx) => balances(tx, authorize(treasurer, "post"), [id])))[0]
		.remaining;
const receipt = async (id: string) =>
	(await db.select().from(s.receipts).where(eq(s.receipts.id, id)))[0];
async function ledger() {
	const totals = Object.fromEntries(Object.keys(accounts).map((k) => [k, 0]));
	for (const line of await db.select().from(s.journalLines))
		for (const [key, id] of Object.entries(accounts))
			if (line.accountId === id)
				totals[key] += line.side === "debit" ? line.cents : -line.cents;
	return totals;
}
// Each test states its change, so leftovers from another test do not matter.
async function moved(before: Record<string, number>) {
	const after = await ledger();
	return Object.fromEntries(
		Object.entries(after).map(([k, v]) => [k, v - before[k]]),
	);
}
const report = (to = day) =>
	write((tx) => buildReport(tx, treasurer, { from: plusDays(day, -60), to }));

it("reverses a deposit batch once and returns its checks to undeposited", async () => {
	const bills = [await invoice(), await invoice()];
	const checks = [await receive([bills[0]]), await receive([bills[1]])];
	const before = await ledger();
	const batch = await bank(checks);
	expect(await moved(before)).toMatchObject({
		cash: 20000,
		undeposited: -20000,
	});
	await expect(correct("undeposit", batch, clerk)).rejects.toThrow();
	await expect(
		correct("undeposit", batch, treasurer, plusDays(day, -6)),
	).rejects.toThrow(/accounting date from/);
	await correct("undeposit", batch);
	expect(await moved(before)).toEqual({
		cash: 0,
		receivables: 0,
		unapplied: 0,
		undeposited: 0,
	});
	for (const id of checks)
		expect(await receipt(id)).toMatchObject({
			depositId: null,
			reversalId: null,
		});
	// What owners paid is untouched.
	for (const id of bills) expect(await owed(id)).toBe(0);
	await expect(correct("undeposit", batch)).rejects.toThrow(/already reversed/);
	const [saved] = await db
		.select()
		.from(s.deposits)
		.where(eq(s.deposits.id, batch));
	expect(saved.reversedReceipts?.slice().sort()).toEqual(checks.slice().sort());
	const [entry] = await db
		.select()
		.from(s.journalEntries)
		.where(eq(s.journalEntries.id, saved.reversalId ?? ""));
	expect(entry.reversalOf).toBe(saved.entryId);

	const undeposited = async (to?: string) => {
		const entries = (
			await db.select().from(s.receipts).where(inArray(s.receipts.id, checks))
		).map((r) => r.entryId);
		return (await report(to)).reports.exceptions.filter(
			(r) =>
				r.label === "Undeposited receipts" && entries.includes(r.entry ?? ""),
		).length;
	};
	expect(await undeposited()).toBe(2);
	expect(await undeposited(plusDays(day, -1))).toBe(0);
	expect(
		(await report()).reports.deposits
			.filter((r) => r.entry && [saved.entryId, entry.id].includes(r.entry))
			.map((r) => r.amount)
			.sort((a, b) => a - b),
	).toEqual([-20000, 20000]);

	// The wrong check is left out of the corrected batch.
	await bank([checks[0]]);
	expect(await moved(before)).toMatchObject({
		cash: 10000,
		undeposited: -10000,
	});
});

it("records a returned check beside its deposit and reopens only its invoice, once", async () => {
	const bills = [await invoice(), await invoice()];
	const checks = [await receive([bills[0]]), await receive([bills[1]])];
	await expect(correct("returned", checks[0])).rejects.toThrow(
		/Only a deposited/,
	);
	const batch = await bank(checks);
	const before = await ledger();
	await expect(correct("reverse", checks[0])).rejects.toThrow(
		/returned by the bank/,
	);
	await expect(correct("returned", checks[0], clerk)).rejects.toThrow();
	await correct("returned", checks[0]);
	await correct("returned", checks[0]);
	expect(await moved(before)).toEqual({
		cash: -10000,
		receivables: 10000,
		unapplied: 0,
		undeposited: 0,
	});
	expect(await owed(bills[0])).toBe(10000);
	expect(await owed(bills[1])).toBe(0);
	const row = await receipt(checks[0]);
	expect(row).toMatchObject({ depositId: batch, reason: "Correction" });
	expect(row.returnId).toBeTruthy();
	expect(
		(await report()).reports.exceptions.filter(
			(r) => r.label === "Returned payments" && r.entry === row.reversalId,
		),
	).toMatchObject([{ amount: -10000 }]);

	// Reversing the batch also removes the bank side of the return.
	await correct("undeposit", batch);
	expect(await moved(before)).toMatchObject({
		cash: -20000,
		receivables: 10000,
		undeposited: 10000,
	});
	expect(await owed(bills[0])).toBe(10000);
	expect(await receipt(checks[1])).toMatchObject({
		depositId: null,
		reversalId: null,
	});
});

it("frees the bank line of a reversed deposit for another explanation", async () => {
	const amount = 7300;
	const check = await receive([await invoice()], amount);
	const change = (input: Parameters<typeof changeLine>[2]) =>
		write((tx) => changeLine(tx, treasurer, input));
	await change({
		action: "line",
		bankId,
		occurredOn: plusDays(day, -4),
		cents: amount,
		description: "Counter credit",
	});
	const [{ id: transactionId }] = await db
		.select()
		.from(s.bankTransactions)
		.where(eq(s.bankTransactions.description, "Counter credit"));
	const match = async (batch: string) => {
		const lines = await db
			.select({ id: s.journalLines.id })
			.from(s.journalLines)
			.innerJoin(s.deposits, eq(s.deposits.entryId, s.journalLines.entryId))
			.where(
				and(
					eq(s.deposits.id, batch),
					eq(s.journalLines.accountId, accounts.cash),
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
	for (let round = 0; round < 2; round++) {
		const batch = await bank([check]);
		await match(batch);
		expect(await active()).toHaveLength(1);
		await correct("undeposit", batch);
		expect(await active()).toHaveLength(0);
	}
	// The reversed deposits do not stand in the way of recording the line.
	await change({
		action: "record",
		transactionId,
		fundId,
		entry: { kind: "other", accountId: income },
	});
	expect(await active()).toMatchObject([{ recorded: "other" }]);
});

it("keeps a deposit that a completed reconciliation matched", async () => {
	const check = await receive([await invoice()]);
	const batch = await bank([check]);
	const [{ entryId }] = await db
		.select()
		.from(s.deposits)
		.where(eq(s.deposits.id, batch));
	const line = (
		await db
			.select()
			.from(s.journalLines)
			.where(eq(s.journalLines.entryId, entryId))
	).find((l) => l.accountId === accounts.cash);
	if (!line) throw new Error("missing");
	const actorId = treasurer.userId;
	const [source] = await db
		.insert(s.statementImports)
		.values({
			bankId,
			actorId,
			format: "csv",
			storageKey: uid(),
			digest: uid(),
			byteCount: 1,
			rowCount: 1,
			totalCents: 10000,
		})
		.returning();
	const range = { startsOn: plusDays(day, -9), endsOn: day };
	const id = uid();
	await db.insert(s.reconciliations).values({
		id,
		actorId,
		digest: uid(),
		bankId,
		importId: source.id,
		...range,
		statement: {
			bankId,
			importId: source.id,
			...range,
			opening: 0,
			closing: 10000,
			matches: [{ transactionId: uid(), lineIds: [line.id] }],
		},
		snapshot: {
			bank: [],
			book: [],
			adjustments: [],
			unmatched: [],
			transit: [],
			checks: [],
			expected: 10000,
			statementVariance: 0,
			bookVariance: 0,
			bookBalance: 10000,
			priorBalance: 0,
			openingVariance: 0,
		},
	});
	const before = await ledger();
	await expect(correct("undeposit", batch)).rejects.toThrow(
		/matched to the bank in the completed reconciliation/,
	);
	expect((await receipt(check)).depositId).toBe(batch);
	// A return is a new bank movement, so the matched deposit stays matched.
	await correct("returned", check);
	expect(await moved(before)).toMatchObject({ cash: -10000 });
	await db
		.update(s.reconciliations)
		.set({ reopenedAt: new Date(), reopenedBy: actorId, reason: "Wrong batch" })
		.where(eq(s.reconciliations.id, id));
	await correct("undeposit", batch);
	expect(await moved(before)).toMatchObject({ cash: -10000 });
});

const spent = async () => {
	const { rows } = await pool.query<{ cents: number }>(
		"select coalesce(sum(case side when 'debit' then cents else -cents end),0)::int cents from journal_line where account_id=$1",
		[cards],
	);
	return rows[0].cents;
};
// What the report adds up to, which has to be what the fee account holds.
const kept = async () => {
	const { lines, notes } = await write((tx) =>
		buildStatement(tx, treasurer, {
			report: "fees",
			from: plusDays(day, -60),
			to: day,
		}),
	);
	expect(notes).toEqual([expect.stringMatching(/^The fees agree with/)]);
	return lines.at(-1)?.cells?.slice(2);
};

it("posts what a processor kept together with the deposit", async () => {
	const payments = [
		await receive([await invoice()]),
		await receive([await invoice()]),
	];
	const before = await ledger();
	const expense = await spent();
	await expect(bank(payments, 20000)).rejects.toThrow(/less than the payments/);
	const batch = await bank(payments, 590);
	expect(await moved(before)).toMatchObject({
		cash: 19410,
		undeposited: -20000,
	});
	expect((await spent()) - expense).toBe(590);
	expect(await kept()).toEqual([20000, 590, 19410]);
	await correct("undeposit", batch);
	expect(await moved(before)).toMatchObject({ cash: 0, undeposited: 0 });
	expect(await spent()).toBe(expense);
	expect(await kept()).toEqual([0, 0, 0]);
});

it("matches a payout that is less than its deposits, and takes the fee back with the match", async () => {
	const batches = [
		await bank([await receive([await invoice()])]),
		await bank([await receive([await invoice()])]),
	];
	const change = (input: Parameters<typeof changeLine>[2], actor = treasurer) =>
		write((tx) => changeLine(tx, actor, input));
	await change({
		action: "line",
		bankId,
		occurredOn: plusDays(day, -3),
		cents: 19409,
		description: "Card payout",
	});
	const [{ id: transactionId }] = await db
		.select()
		.from(s.bankTransactions)
		.where(eq(s.bankTransactions.description, "Card payout"));
	const lineIds = (
		await db
			.select({ id: s.journalLines.id })
			.from(s.journalLines)
			.innerJoin(s.deposits, eq(s.deposits.entryId, s.journalLines.entryId))
			.where(
				and(
					inArray(s.deposits.id, batches),
					eq(s.journalLines.accountId, accounts.cash),
				),
			)
	).map((line) => line.id);
	const active = async () =>
		(
			await db
				.select()
				.from(s.bankMatches)
				.where(
					and(
						eq(s.bankMatches.transactionId, transactionId),
						isNull(s.bankMatches.releasedAt),
					),
				)
		).length;
	const match = { action: "match", transactionId, lineIds } as const;
	// What an invoice still owes, and with it "past due" in a vote, comes from
	// these rows. A fee must leave them alone.
	const applied = () =>
		db
			.select({ allocation: s.allocations, reversed: s.receipts.reversalId })
			.from(s.allocations)
			.innerJoin(s.receipts, eq(s.receipts.id, s.allocations.receiptId))
			.orderBy(s.allocations.receiptId);
	const paid = await applied();
	expect(paid.length).toBeGreaterThan(1);
	const before = await ledger();
	const expense = await spent();
	const whole = { cash: 0, undeposited: 0, receivables: 0 };
	await expect(change(match)).rejects.toThrow(/equal the bank amount/);
	await expect(change({ ...match, feeCents: 590 })).rejects.toThrow(
		/less the processing fee/,
	);
	for (const undo of [
		() => change({ action: "unmatch", transactionId }),
		() => correct("undeposit", batches[0]),
	]) {
		await change({ ...match, feeCents: 591 });
		expect(await moved(before)).toMatchObject({ cash: -591 });
		expect((await spent()) - expense).toBe(591);
		expect(await active()).toBe(3);
		expect(await applied()).toEqual(paid);
		expect(await kept()).toEqual([20000, 591, 19409]);
		await undo();
		expect(await active()).toBe(0);
		expect(await applied()).toEqual(paid);
		expect(await spent()).toBe(expense);
		expect(await kept()).toEqual([0, 0, 0]);
		const now = await moved(before);
		expect(now.cash + now.undeposited).toBe(whole.cash);
	}
});

// A payment has the day it was received and the day it posted. Neither is when
// the money reached the bank, and a wrong day would leave the line unmatched.
it("compares a bank line with the day of the deposit, not of the payment", async () => {
	const receipt = await receive([await invoice()], 4321, {
		receivedOn: plusDays(day, -20),
		postedOn: plusDays(day, -8),
	});
	const batch = await bank([receipt]);
	const [line] = await db
		.insert(s.bankTransactions)
		.values({
			bankId,
			occurredOn: plusDays(day, -4),
			cents: 4321,
			description: "DEPOSIT",
			pending: false,
		})
		.returning();
	await matchWaiting(db);
	const [match] = await db
		.select({
			reason: s.bankMatches.automatic,
			day: s.journalEntries.accountingDate,
			batch: s.journalEntries.sourceId,
		})
		.from(s.bankMatches)
		.innerJoin(s.journalLines, eq(s.journalLines.id, s.bankMatches.lineId))
		.innerJoin(
			s.journalEntries,
			eq(s.journalEntries.id, s.journalLines.entryId),
		)
		.where(eq(s.bankMatches.transactionId, line.id));
	expect(match).toEqual({
		reason: "Same amount, 1 day earlier",
		day: plusDays(day, -5),
		batch,
	});
});
