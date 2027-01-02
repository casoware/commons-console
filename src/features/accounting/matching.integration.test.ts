// What the application does with the books by itself. Nobody looks before it
// happens, so each of these guards money: nothing twice, nothing made up, and
// nothing that a person or a finished period has settled.
import { randomUUID as uid } from "node:crypto";
import { eq, isNull } from "drizzle-orm";
import { expect, it } from "vitest";
import * as s from "#/db/schema";
import type { Tx } from "../billing/context.server";
import { associations } from "../migration/testing";
import type { AccountingChange } from "./finance";
import { changeFinance, readFinance } from "./finance.server";
import { postEntries } from "./journal.server";
import { matchWaiting } from "./matching.server";
import { reviewOf } from "./review";
import { changeLine } from "./statement-lines.server";

const file = associations();
type Kit = Parameters<Parameters<typeof file>[0]>[0];
type Item = {
	on: string;
	cents: number;
	text: string;
	pending?: true;
	copyOf?: string;
	savings?: true;
};
async function prepare({ db, operator, imbalance }: Kit) {
	const a = await operator([
		"accounting.view",
		"accounting.post",
		"accounting.correct",
	]);
	const [operating, reserve] = await db
		.insert(s.funds)
		.values([
			{ code: "OP", name: "Operating", kind: "operating" },
			{ code: "RS", name: "Reserve", kind: "reserve" },
		])
		.returning();
	const [cash, savings, income, repairs, charges, interest] = await db
		.insert(s.ledgerAccounts)
		.values([
			{ code: "1000", name: "Checking", kind: "asset" },
			{ code: "1010", name: "Savings", kind: "asset" },
			{ code: "4000", name: "Assessments", kind: "income" },
			{ code: "5000", name: "Repairs", kind: "expense" },
			{ code: "5100", name: "Bank fees", kind: "expense" },
			{ code: "4900", name: "Interest earned", kind: "income" },
		])
		.returning();
	const banks = await db
		.insert(s.bankAccounts)
		.values(
			[cash, savings].map((account) => ({
				accountId: account.id,
				kind: "checking" as const,
				actorId: a.userId,
				zeroOpeningOn: "2025-01-01",
			})),
		)
		.returning();
	await db.insert(s.bankMatching).values({ recordsFrom: "2025-01-01" });
	const lines = async (items: Item[]) =>
		(
			await db
				.insert(s.bankTransactions)
				.values(
					items.map((row) => ({
						bankId: banks[row.savings ? 1 : 0].id,
						occurredOn: row.on,
						cents: row.cents,
						description: row.text,
						pending: !!row.pending,
						candidateId: row.copyOf,
					})),
				)
				.returning({ id: s.bankTransactions.id })
		).map((row) => row.id);
	const entries = (items: Item[]) =>
		db.transaction((tx) =>
			postEntries(
				tx,
				a,
				items.map(({ on, cents, text }) => ({
					sourceType: "manual",
					sourceId: uid(),
					kind: "manual",
					currency: "USD",
					accountingDate: on,
					reference: text,
					lines: [
						{
							fundId: operating.id,
							accountId: cash.id,
							side: cents > 0 ? ("debit" as const) : ("credit" as const),
							cents: Math.abs(cents),
						},
						{
							fundId: operating.id,
							accountId: cents > 0 ? income.id : repairs.id,
							side: cents > 0 ? ("credit" as const) : ("debit" as const),
							cents: Math.abs(cents),
						},
					],
				})),
			),
		);
	const act = (input: AccountingChange, by = a) =>
		db.transaction((tx) => changeLine(tx as Tx, by, input as never));
	const rule = (wording: string, automatic: boolean) =>
		db.transaction((tx) =>
			changeFinance(tx as Tx, a, {
				action: "rule",
				bankId: null,
				wording,
				direction: "out",
				accountId: repairs.id,
				fundId: reserve.id,
				automatic,
			}),
		);
	const matches = () =>
		db.select().from(s.bankMatches).where(isNull(s.bankMatches.releasedAt));
	return {
		a,
		db,
		act,
		rule,
		lines,
		entries,
		matches,
		imbalance,
		operating: operating.id,
		reserve: reserve.id,
		charges: charges.id,
		interest: interest.id,
		checking: banks[0].id,
		run: () => matchWaiting(db),
		journal: () => db.select().from(s.journalEntries),
		lineOf: async (id: string) =>
			(
				await db
					.select()
					.from(s.bankTransactions)
					.where(eq(s.bankTransactions.id, id))
			)[0],
		review: async () => reviewOf(await readFinance(a, db), banks[0].id).review,
	};
}
const books = (
	work: (f: Awaited<ReturnType<typeof prepare>>, kit: Kit) => Promise<void>,
) => file(async (kit) => work(await prepare(kit), kit));

it("matches each line and each entry once, however many runs there are at a time", () =>
	books(async (f) => {
		const [deposit, check, both] = await f.lines([
			{ on: "2025-02-03", cents: 30000, text: "DEPOSIT" },
			{ on: "2025-02-14", cents: -52000, text: "CHECK 1042" },
			{ on: "2025-03-10", cents: 65000, text: "DEPOSIT" },
			...[1, 2, 3].map(() => ({
				on: "2025-04-01",
				cents: 25000,
				text: "DEPOSIT",
			})),
			// A choice stays one.
			{ on: "2025-05-05", cents: 7000, text: "DEPOSIT" },
		]);
		await f.entries([
			{ on: "2025-02-03", cents: 30000, text: "Harper" },
			{ on: "2025-02-07", cents: -52000, text: "Check 1042" },
			{ on: "2025-03-10", cents: 30000, text: "Reed" },
			{ on: "2025-03-10", cents: 35000, text: "Nair" },
			...["Cole", "Marsh", "Vance"].map((text) => ({
				on: "2025-04-01",
				cents: 25000,
				text,
			})),
			{ on: "2025-05-05", cents: 7000, text: "Pell" },
			{ on: "2025-05-05", cents: 7000, text: "Boone" },
		]);
		const before = await f.journal();
		const results = await Promise.all([f.run(), f.run(), f.run()]);
		expect(results.filter(Boolean)).toEqual([
			{ matched: 6, joined: 0, recorded: 0 },
		]);
		const found = await f.matches();
		expect(found).toHaveLength(7);
		expect(new Set(found.map((row) => row.lineId)).size).toBe(7);
		const why = (id: string) =>
			found.find((row) => row.transactionId === id)?.automatic;
		expect([deposit, check, both].map(why)).toEqual([
			"Same amount, the same day",
			"Check 1042",
			"2 entries that add up to it",
		]);
		// Nobody did it, and nothing was posted.
		expect(found.every((row) => row.actorId === null)).toBe(true);
		const events = (await f.db.select().from(s.auditEvents)).filter(
			(row) => row.action === "accounting.transaction.match",
		);
		expect(events).toHaveLength(6);
		expect(
			events.every(
				(row) => row.actorType === "system" && row.actorId === "bank-matching",
			),
		).toBe(true);
		expect(await f.journal()).toEqual(before);
		// Nothing changed, so nothing is looked at again.
		expect(await f.run()).toBeNull();
		expect((await f.review()).map(({ line }) => line.cents)).toEqual([7000]);
	}));

it("records only what the bank or a rule says, and only when nothing else could be it", () =>
	books(async (f) => {
		await f.rule("NORTHSIDE SNOW", true);
		await f.rule("LAKESIDE ELECTRIC", false);
		const [fee, interest, snow] = await f.lines([
			{ on: "2025-01-31", cents: -1200, text: "MAINTENANCE FEE JAN 8841" },
			{ on: "2025-02-28", cents: 42, text: "INTEREST PAID" },
			{ on: "2025-03-10", cents: -45000, text: "NORTHSIDE SNOW 0310" },
			// Suggested, and no more.
			{ on: "2025-04-10", cents: -9000, text: "LAKESIDE ELECTRIC" },
			// A bill of somebody, not a charge of the bank.
			{ on: "2025-05-10", cents: -60000, text: "HILLTOP MANAGEMENT FEE" },
			// Part of it may be in the books.
			{ on: "2025-06-10", cents: -45000, text: "NORTHSIDE SNOW 0610" },
			{ on: "2025-07-31", cents: -1200, text: "MAINTENANCE FEE JUL 9917" },
		]);
		await f.entries([
			{ on: "2025-06-09", cents: -20000, text: "Snow, first half" },
			{ on: "2025-07-30", cents: -1000, text: "Postage" },
			// No fee of $12 is part of this.
			{ on: "2025-01-30", cents: -80000, text: "Paving" },
		]);
		expect(await f.run()).toEqual({ matched: 0, joined: 0, recorded: 3 });
		const posted = (await f.journal()).filter((row) => !row.actorId);
		expect(
			posted
				.map((row) => [row.accountingDate, row.kind, row.sourceType])
				.sort(),
		).toEqual([
			["2025-01-31", "fee", "bank-line"],
			["2025-02-28", "interest", "bank-line"],
			["2025-03-10", "manual", "bank-line"],
		]);
		const rows = await f.db.select().from(s.journalLines);
		const of = (source: string) => {
			const entry = posted.find((row) => row.sourceId === source);
			return rows
				.filter((row) => row.entryId === entry?.id)
				.map((row) => [row.accountCode, row.fundCode, row.side, row.cents])
				.sort();
		};
		expect(of(fee)).toEqual([
			["1000", "OP", "credit", 1200],
			["5100", "OP", "debit", 1200],
		]);
		expect(of(interest)).toEqual([
			["1000", "OP", "debit", 42],
			["4900", "OP", "credit", 42],
		]);
		expect(of(snow)).toEqual([
			["1000", "RS", "credit", 45000],
			["5000", "RS", "debit", 45000],
		]);
		expect(await f.imbalance()).toEqual([]);
		expect((await f.matches()).map((row) => row.automatic).sort()).toEqual([
			"Rule “NORTHSIDE SNOW”",
			"The bank calls it a fee",
			"The bank calls it interest",
		]);
		expect(await f.review()).toHaveLength(4);
		// The database takes an entry of nobody from nowhere else.
		await expect(
			f.db
				.update(s.journalEntries)
				.set({ actorId: null })
				.where(eq(s.journalEntries.reference, "Paving")),
		).rejects.toThrow();
	}));

// Imported books may hold a fee of last year in a way that no search pairs with
// its line. A second copy in a year that is finished is worse than a question.
it("records nothing from before it was first turned on, and still matches it", () =>
	books(async (f) => {
		const now = new Date().toLocaleDateString("en-CA", {
			timeZone: "America/New_York",
		});
		await f.rule("NORTHSIDE SNOW", true);
		await f.lines([
			{ on: "2025-01-31", cents: -1200, text: "MAINTENANCE FEE" },
			{ on: "2025-02-28", cents: 42, text: "INTEREST PAID" },
			{ on: "2025-03-10", cents: -45000, text: "NORTHSIDE SNOW" },
			{ on: "2025-04-10", cents: 30000, text: "DEPOSIT" },
			{ on: now, cents: -1300, text: "MAINTENANCE FEE" },
		]);
		await f.entries([{ on: "2025-04-10", cents: 30000, text: "Harper" }]);
		await f.db.insert(s.fiscalPeriods).values({
			startsOn: "2026-01-01",
			endsOn: "2099-12-31",
			yearEnd: "2099-12-31",
		});
		const begun = async () =>
			(await readFinance(f.a, f.db)).matching.recordsFrom;
		// As after an upgrade: the first run sets the day.
		await f.db.delete(s.bankMatching);
		expect(await f.run()).toEqual({ matched: 1, joined: 0, recorded: 1 });
		expect(await begun()).toBe(now);
		expect(
			(await f.journal())
				.filter((row) => !row.actorId)
				.map((row) => row.accountingDate),
		).toEqual([now]);
		expect(
			(await f.review()).map((row) => [row.suggestion.kind, row.held]),
		).toEqual(Array(3).fill(["record", "early"]));
		// Turning it off and on does not move the day, in either direction.
		await f.db.update(s.bankMatching).set({ recordsFrom: "2025-02-15" });
		for (const active of [false, true])
			await f.db.transaction((tx) =>
				changeFinance(tx as Tx, f.a, { action: "matching", active }),
			);
		expect(await begun()).toBe("2025-02-15");
		expect(await f.run()).toEqual({ matched: 0, joined: 0, recorded: 2 });
		expect((await f.review()).map(({ line }) => line.cents)).toEqual([-1200]);
	}));

it("takes the fee of a payout that the books have, and never records it twice", () =>
	books(async (f) => {
		const [payout, short] = await f.lines([
			{ on: "2025-04-09", cents: 48530, text: "QUICKPAY PAYOUT" },
			{ on: "2025-06-09", cents: 39000, text: "QUICKPAY PAYOUT" },
		]);
		await f.entries([
			{ on: "2025-04-08", cents: 30000, text: "Harper" },
			{ on: "2025-04-08", cents: 20000, text: "Reed" },
			{ on: "2025-04-08", cents: -1470, text: "Processor fee" },
			{ on: "2025-06-08", cents: 30000, text: "Nair" },
			{ on: "2025-06-08", cents: 10000, text: "Pell" },
			// Two could be it, and a person decides.
			{ on: "2025-06-08", cents: -1000, text: "Processor fee, June" },
			{ on: "2025-06-06", cents: -1000, text: "Postage" },
		]);
		const before = await f.journal();
		expect(await f.run()).toEqual({ matched: 1, joined: 0, recorded: 0 });
		const found = await f.matches();
		expect(found.map((row) => row.transactionId)).toEqual(
			Array(3).fill(payout),
		);
		expect(await f.journal()).toEqual(before);
		// Nor can somebody who takes only the payments.
		const { book } = await readFinance(f.a, f.db);
		const payments = book[f.checking].filter((row) => row.amount > 0);
		await expect(
			f.act({
				action: "match",
				transactionId: short,
				lineIds: payments.map((row) => row.id),
				feeCents: 1000,
			}),
		).rejects.toThrow(/unmatched entry of this fee/);
		expect(await f.journal()).toEqual(before);
	}));

it("leaves to a person what a person undid, exactly as it was", () =>
	books(async (f, kit) => {
		const [deposit, fee, pending] = await f.lines([
			{ on: "2025-02-03", cents: 30000, text: "DEPOSIT" },
			{ on: "2025-02-28", cents: -1200, text: "SERVICE CHARGE" },
			{ on: "2025-03-10", cents: -4500, text: "HARDWARE 7", pending: true },
		]);
		const [posted] = await f.lines([
			{ on: "2025-03-11", cents: -4500, text: "HARDWARE", copyOf: pending },
		]);
		await f.entries([
			{ on: "2025-02-02", cents: 30000, text: "Harper" },
			{ on: "2025-03-11", cents: -4500, text: "Hardware" },
		]);
		const all = [deposit, fee, pending, posted];
		const before = await Promise.all(all.map(f.lineOf));
		const books = await f.journal();
		expect(await f.run()).toEqual({ matched: 2, joined: 1, recorded: 1 });
		const ids = [deposit, fee, posted];
		const undo = { action: "undo" as const, transactionIds: ids };
		const reader = await kit.operator(["accounting.view"]);
		await expect(f.act(undo, reader)).rejects.toThrow(/unavailable/);
		await expect(
			f.act({ action: "restore", transactionId: pending }, reader),
		).rejects.toThrow(/unavailable/);
		// The pending line comes back once its posted line is free.
		await expect(
			f.act({ action: "restore", transactionId: pending }),
		).rejects.toThrow(/Undo the match/);
		await f.act(undo);
		await f.act({ action: "restore", transactionId: pending });
		expect(await f.matches()).toEqual([]);
		const after = await Promise.all(all.map(f.lineOf));
		const plain = (rows: typeof after) =>
			rows.map(({ decidedBy: _by, decidedAt: _at, ...row }) => row);
		expect(plain(after)).toEqual(plain(before));
		// What was recorded is reversed, and the accounts are as they were.
		const entries = await f.journal();
		expect(entries).toHaveLength(books.length + 2);
		expect(await f.imbalance()).toEqual([]);
		const { book } = await readFinance(f.a, f.db);
		expect(book[f.checking].map((row) => row.reference).sort()).toEqual([
			"Hardware",
			"Harper",
		]);
		expect(await f.run()).toEqual({ matched: 0, joined: 0, recorded: 0 });
		expect(await f.matches()).toEqual([]);
		expect(await f.journal()).toEqual(entries);
		expect(
			(await f.review()).find(({ line }) => line.id === deposit),
		).toMatchObject({ held: "undone", suggestion: { exact: true } });
		// A person can still accept it.
		const { suggestion } =
			(await f.review()).find(({ line }) => line.id === deposit) ?? {};
		if (suggestion?.kind !== "match") throw new Error(suggestion?.kind);
		await f.act({
			action: "match",
			transactionId: deposit,
			lineIds: suggestion.candidate.lines.map((row) => row.id),
		});
		expect(await f.matches()).toMatchObject([
			{ actorId: f.a.userId, automatic: null },
		]);
	}));

it("never reaches into a closed period or a completed reconciliation", () =>
	books(async (f) => {
		await f.db.delete(s.fiscalPeriods);
		await f.db.insert(s.fiscalPeriods).values([
			{
				startsOn: "2025-01-01",
				endsOn: "2025-03-31",
				yearEnd: "2025-12-31",
			},
			{ startsOn: "2025-04-01", endsOn: "2025-12-31", yearEnd: "2025-12-31" },
		]);
		await f.entries([
			{ on: "2025-01-31", cents: 30000, text: "Harper" },
			{ on: "2025-03-31", cents: 40000, text: "Reed" },
			{ on: "2025-05-10", cents: 50000, text: "Nair" },
		]);
		await f.lines([
			// Each pair has a foot on the other side of an end.
			{ on: "2025-02-02", cents: 30000, text: "DEPOSIT" },
			{ on: "2025-04-01", cents: 40000, text: "DEPOSIT" },
			{ on: "2025-03-15", cents: -1200, text: "SERVICE CHARGE" },
			{ on: "2025-05-10", cents: 50000, text: "DEPOSIT" },
		]);
		await f.db.insert(s.reconciliations).values({
			id: uid(),
			bankId: f.checking,
			startsOn: "2025-01-01",
			endsOn: "2025-01-31",
			digest: "0".repeat(64),
			sourceDigest: null,
			statement: { matches: [] } as never,
			snapshot: {} as never,
			actorId: f.a.userId,
		} as typeof s.reconciliations.$inferInsert);
		await f.db
			.update(s.fiscalPeriods)
			.set({ locked: true })
			.where(eq(s.fiscalPeriods.endsOn, "2025-03-31"));
		const before = await f.journal();
		expect(await f.run()).toEqual({ matched: 1, joined: 0, recorded: 0 });
		expect(await f.journal()).toEqual(before);
		expect((await f.review()).map((row) => row.held)).toEqual([
			"closed",
			undefined,
			"closed",
		]);
	}));

it("does nothing by itself while it is turned off, which takes the right to post", () =>
	books(async (f, kit) => {
		await f.lines([
			{ on: "2025-02-03", cents: 30000, text: "DEPOSIT" },
			{ on: "2025-02-28", cents: -1200, text: "SERVICE CHARGE" },
		]);
		await f.entries([{ on: "2025-02-03", cents: 30000, text: "Harper" }]);
		const turn = (active: boolean, by = f.a) =>
			f.db.transaction((tx) =>
				changeFinance(tx as Tx, by, { action: "matching", active }),
			);
		for (const rights of [
			["accounting.view"],
			["accounting.view", "accounting.correct"],
		])
			await expect(turn(false, await kit.operator(rights))).rejects.toThrow();
		await turn(false);
		expect(await f.run()).toBeNull();
		expect(await f.matches()).toEqual([]);
		// The person accepts, as before.
		const rows = await f.review();
		expect(rows.map(({ suggestion }) => suggestion)).toMatchObject([
			{ kind: "record", as: "fee" },
			{ kind: "match", exact: true },
		]);
		await turn(true);
		expect(await f.run()).toEqual({ matched: 1, joined: 0, recorded: 1 });
		expect((await readFinance(f.a, f.db)).matching.ranAt).toBeInstanceOf(Date);
	}));

it("answers 500 waiting lines beside 1,000 entries in less than two seconds", () =>
	books(async (f) => {
		const day = (n: number) =>
			new Date(Date.UTC(2025, 0, 2 + (n % 360))).toISOString().slice(0, 10);
		const items = Array.from({ length: 1000 }, (_, n) => ({
			on: day(n),
			cents: (n % 3 ? 1 : -1) * (10000 + n * 7),
			text: `Entry ${n}`,
		}));
		await f.entries(items);
		await f.lines(items.slice(0, 500).map((row) => ({ ...row, text: "ACH" })));
		const start = performance.now();
		const done = await f.run();
		const time = performance.now() - start;
		expect(done).toMatchObject({ matched: 500 });
		expect(time).toBeLessThan(2000);
		if (process.env.TIMED) console.log(time);
	}));
