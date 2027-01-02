import { randomUUID as uid } from "node:crypto";
import { and, eq, isNull } from "drizzle-orm";
import { expect, it } from "vitest";
import * as s from "#/db/schema";
import type { Tx } from "../billing/context.server";
import { authorize, lockBilling } from "../billing/context.server";
import { associations } from "../migration/testing";
import type { StatementInput } from "../reports/model";
import {
	completeStatement,
	keepDraft,
	previewStatement,
	startOf,
} from "../reports/reconciliation.server";
import { readFigures } from "./figures.server";
import type { AccountingChange } from "./finance";
import { changeFinance, readFinance } from "./finance.server";
import { currentYears, ensureYears } from "./fiscal.server";
import { postEntry } from "./journal.server";
import { readPosting } from "./posting.server";
import { reviewOf } from "./review";
import { changeSetup } from "./setup.server";
import { changeLine } from "./statement-lines.server";
import { checkStatement, importStatement } from "./statement-store.server";

const file = associations();
type Kit = Parameters<Parameters<typeof file>[0]>[0];
async function prepare(kit: Kit) {
	const { db } = kit;
	const a = await kit.operator([
		"accounting.view",
		"accounting.post",
		"accounting.correct",
		"accounting.approve",
	]);
	const [operating, reserve] = await db
		.insert(s.funds)
		.values([
			{ code: "OP", name: "Operating", kind: "operating" },
			{ code: "RS", name: "Reserve", kind: "reserve" },
		])
		.returning();
	const [cash, savings, income, repairs, charges] = await db
		.insert(s.ledgerAccounts)
		.values([
			{ code: "1000", name: "Checking", kind: "asset" },
			{ code: "1010", name: "Savings", kind: "asset" },
			{ code: "4000", name: "Assessments", kind: "income" },
			{ code: "5000", name: "Repairs", kind: "expense" },
			{ code: "5100", name: "Bank charges", kind: "expense" },
		])
		.returning();
	const [checking, second] = await db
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
	const change = (input: AccountingChange, by = a) =>
		db.transaction((tx) => changeLine(tx as Tx, by, input as never));
	const finance = (
		input: Parameters<typeof changeFinance>[2],
		by: typeof a = a,
	) => db.transaction((tx) => changeFinance(tx as Tx, by, input));
	const line = async (
		occurredOn: string,
		cents: number,
		description: string,
		bankId = checking.id,
	) => {
		await change({ action: "line", bankId, occurredOn, cents, description });
		const [row] = await db
			.select()
			.from(s.bankTransactions)
			.where(eq(s.bankTransactions.description, description));
		return row.id;
	};
	const post = (on: string, cents: number, reference: string) =>
		db.transaction(async (tx) => {
			const { id } = await postEntry(tx, a, {
				sourceType: "manual",
				sourceId: uid(),
				kind: "manual",
				currency: "USD",
				accountingDate: on,
				reference,
				lines: [
					{
						fundId: operating.id,
						accountId: cash.id,
						side: cents > 0 ? "debit" : "credit",
						cents: Math.abs(cents),
					},
					{
						fundId: operating.id,
						accountId: cents > 0 ? income.id : repairs.id,
						side: cents > 0 ? "credit" : "debit",
						cents: Math.abs(cents),
					},
				],
			});
			const [own] = await tx
				.select()
				.from(s.journalLines)
				.where(
					and(
						eq(s.journalLines.entryId, id),
						eq(s.journalLines.accountId, cash.id),
					),
				);
			return own.id;
		});
	return {
		a,
		db,
		operating: operating.id,
		cash: cash.id,
		reserve: reserve.id,
		repairs: repairs.id,
		charges: charges.id,
		checking: checking.id,
		savings: second.id,
		change,
		finance,
		line,
		post,
		entries: () => db.select().from(s.journalEntries),
		matches: () =>
			db.select().from(s.bankMatches).where(isNull(s.bankMatches.releasedAt)),
		review: async () => reviewOf(await readFinance(a, db), checking.id),
	};
}
const books = (
	work: (f: Awaited<ReturnType<typeof prepare>>, kit: Kit) => Promise<void>,
) => file(async (kit) => work(await prepare(kit), kit));

it("suggests, and posts or matches only what somebody accepts", () =>
	books(async (f, kit) => {
		const deposit = await f.post("2025-01-10", 30000, "Deposit 14");
		for (const reference of ["Check 1", "Check 2"])
			await f.post("2025-01-12", -4000, reference);
		const exact = await f.line("2025-01-11", 30000, "MOBILE DEPOSIT");
		const twice = await f.line("2025-01-13", -4000, "CHECK PAID");
		const fee = await f.line("2025-01-31", -1200, "MAINTENANCE FEE JAN 8841");
		const plain = await f.line("2025-01-20", -7500, "NORTHSIDE SNOW 4417");
		const before = (await f.entries()).length;
		const kinds = async () =>
			new Map(
				(await f.review()).review.map((row) => [row.line.id, row.suggestion]),
			);
		const first = await kinds();
		expect(first.get(exact)).toMatchObject({ kind: "match", exact: true });
		expect(first.get(twice)).toMatchObject({ kind: "several", count: 2 });
		expect(first.get(fee)).toMatchObject({ kind: "record", as: "fee" });
		expect(first.get(plain)).toEqual({ kind: "none" });

		// A rule fills in the suggestion, and nothing else happens.
		const rule = {
			action: "rule",
			bankId: f.checking,
			wording: "northside snow",
			direction: "out",
			accountId: f.repairs,
			fundId: f.operating,
		} as const;
		const reader = await kit.operator(["accounting.view"]);
		await expect(f.finance(rule, reader)).rejects.toThrow(/unavailable/);
		await f.finance(rule);
		expect((await kinds()).get(plain)).toMatchObject({
			kind: "record",
			because: "rule",
			accountId: f.repairs,
			fundId: f.operating,
		});
		expect(await f.entries()).toHaveLength(before);
		expect(await f.matches()).toEqual([]);

		// Two browsers accept the same one at once.
		const accept: AccountingChange = {
			action: "accept",
			items: [{ transactionId: exact, lineIds: [deposit] }],
		};
		const both = await Promise.allSettled([f.change(accept), f.change(accept)]);
		expect(both.some((one) => one.status === "fulfilled")).toBe(true);
		await f.change(accept).catch(() => {});
		expect(await f.matches()).toHaveLength(1);
		expect(await f.entries()).toHaveLength(before);
		expect((await f.review()).done.map((row) => row.id)).toEqual([exact]);
	}));

it("knows a check by its number, and says what a file would add before it adds it", () =>
	books(async (f) => {
		for (const [on, cents, reference] of [
			["2025-01-20", -4000, "Check 1042"],
			["2025-01-08", -4000, "Check 1041"],
			["2025-01-09", 9900, "Deposit 15"],
		] as const)
			await f.post(on, cents, reference);
		const allowed = authorize(f.a, "correct");
		const bring = (
			format: "feed" | "csv",
			lines: Parameters<typeof importStatement>[3]["lines"],
		) =>
			f.db.transaction((tx) =>
				importStatement(tx as Tx, f.a, allowed, {
					bankId: f.checking,
					digest: uid(),
					byteCount: 1,
					lines,
					...(format === "feed"
						? { format }
						: { format, storageKey: uid(), mapping }),
				}),
			);
		const mapping = {
			date: "Date",
			description: "Description",
			amount: "Amount",
			order: "iso" as const,
		};
		const row = (
			rowNumber: number,
			occurredOn: string,
			cents: number,
			description: string,
			more: { checkNumber?: string; pending?: boolean } = {},
		) => ({
			rowNumber,
			occurredOn,
			cents,
			description,
			externalId: `T-${rowNumber}`,
			pending: false,
			...more,
		});
		await bring("feed", [
			row(1, "2025-01-10", 9900, "DEPOSIT"),
			row(2, "2025-01-21", -1500, "HARDWARE", { pending: true }),
		]);
		const lines = [
			row(11, "2025-01-10", 9900, "Deposit"),
			row(12, "2025-01-22", -1500, "Hardware"),
			// Nearer in time to the other check of the same amount.
			row(13, "2025-01-19", -4000, "No description", { checkNumber: "1041" }),
		];
		const check = await checkStatement(f.db, allowed, {
			bankId: f.checking,
			digest: uid(),
			format: "csv",
			lines,
			dates: [{ column: "Posted", lines }],
		});
		expect(check).toEqual({
			before: false,
			outcomes: { 11: "existing", 12: "review", 13: "new" },
			pairs: [{ column: "Posted", rows: 1 }],
		});
		// Looking changes nothing.
		expect(await f.db.select().from(s.bankTransactions)).toHaveLength(2);
		await bring("csv", lines);
		const { review, pending } = await f.review();
		// The pending line and its posted one are one question.
		expect(pending).toEqual([]);
		const of = (cents: number) =>
			review.find((one) => one.line.cents === cents);
		expect(of(-4000)?.suggestion).toMatchObject({
			kind: "match",
			exact: true,
			candidate: { lines: [{ reference: "Check 1041" }] },
		});
		const copy = of(-1500);
		expect(copy?.suggestion).toMatchObject({
			kind: "copy",
			other: { pending: true },
		});
		await f.change({
			action: "resolve",
			transactionId: copy?.line.id ?? "",
			resolution: "advance",
		});
		const after = await f.review();
		expect(after.review.filter((one) => one.line.cents === -1500)).toHaveLength(
			1,
		);
		expect(after.pending).toEqual([]);
	}));

it("records one line as several parts that are the whole line", () =>
	books(async (f) => {
		const id = await f.line("2025-02-03", -10000, "HARDWARE");
		const split = (...cents: number[]) => ({
			action: "record" as const,
			transactionId: id,
			fundId: f.operating,
			entry: {
				kind: "split" as const,
				parts: cents.map((part, index) => ({
					accountId: index ? f.charges : f.repairs,
					fundId: f.operating,
					cents: part,
				})),
			},
		});
		await expect(f.change(split(6000, 3999))).rejects.toThrow();
		expect(await f.entries()).toEqual([]);
		await f.change(split(6000, 4000));
		const lines = await f.db.select().from(s.journalLines);
		expect(
			lines.map((row) => [row.accountCode, row.side, row.cents]).sort(),
		).toEqual([
			["1000", "credit", 10000],
			["5000", "debit", 6000],
			["5100", "debit", 4000],
		]);
		await expect(f.change(split(6000, 4000))).rejects.toThrow();
		expect(await f.entries()).toHaveLength(1);
	}));

it("finishes with ticked entries only at a difference of zero, and then holds still", () =>
	books(async (f, kit) => {
		const allowed = authorize(f.a, "correct");
		const deposit = await f.post("2025-01-10", 30000, "Deposit 14");
		const check = await f.post("2025-01-12", -4000, "Check 1");
		const open = await f.post("2025-01-30", -900, "Check 2");
		const january = (closing: number, ticked: string[]): StatementInput => ({
			bankId: f.checking,
			startsOn: "2025-01-01",
			endsOn: "2025-01-31",
			opening: 0,
			closing,
			ticked,
		});
		const finish = async (statement: StatementInput, seen?: string) => {
			const digest =
				seen ?? (await previewStatement(f.a, statement, f.db)).digest;
			await f.db.transaction(async (tx) => {
				await lockBilling(tx as Tx, allowed);
				await completeStatement(tx as Tx, f.a, allowed, {
					action: "reconcile",
					id: uid(),
					digest,
					statement,
				});
			});
		};
		// The ticks are kept for later, and count for nothing.
		const draft = { bankId: f.checking, statement: january(26000, [deposit]) };
		const reader = await kit.operator(["accounting.view"]);
		await expect(
			f.db.transaction((tx) => keepDraft(tx as Tx, reader, draft)),
		).rejects.toThrow();
		await f.db.transaction((tx) => keepDraft(tx as Tx, f.a, draft));
		const start = await f.db.transaction((tx) =>
			startOf(tx as Tx, f.a, f.checking),
		);
		expect(start.draft?.statement.ticked).toEqual([deposit]);
		await expect(finish(january(26000, [deposit]))).rejects.toThrow(/differ/);
		await expect(finish(january(26001, [deposit, check]))).rejects.toThrow(
			/differ/,
		);
		const ready = january(26000, [deposit, check]);
		const { digest } = await previewStatement(f.a, ready, f.db);
		// Something that is posted after the look stops it.
		await f.post("2025-01-31", -100, "Check 3");
		await expect(finish(ready, digest)).rejects.toThrow();
		await finish(ready);
		const [saved] = await f.db.select().from(s.reconciliations);
		expect(saved.snapshot.checks.map((row) => row.amount)).toEqual([
			-900, -100,
		]);
		expect(
			(await f.db.transaction((tx) => startOf(tx as Tx, f.a, f.checking)))
				.draft,
		).toBeNull();
		// Nothing finishes the month twice, and its entries are spoken for.
		await expect(finish(ready)).rejects.toThrow();
		await expect(
			finish({
				...january(30000, [deposit]),
				startsOn: "2025-02-01",
				endsOn: "2025-02-28",
				opening: 26000,
			}),
		).rejects.toThrow(/no longer open/);
		const late = await f.line("2025-02-03", 30000, "MOBILE DEPOSIT");
		await expect(
			f.change({ action: "match", transactionId: late, lineIds: [deposit] }),
		).rejects.toThrow();
		await finish({
			...january(25100, [open]),
			startsOn: "2025-02-01",
			endsOn: "2025-02-02",
			opening: 26000,
		});
		expect(await f.db.select().from(s.reconciliations)).toHaveLength(2);
	}));

it("adds every fiscal year once and never lets two share a day", () =>
	books(async (f, kit) => {
		const years = () =>
			f.db
				.select({ from: s.fiscalPeriods.startsOn, to: s.fiscalPeriods.endsOn })
				.from(s.fiscalPeriods)
				.orderBy(s.fiscalPeriods.startsOn);
		await f.db.delete(s.fiscalPeriods);
		// One that somebody made by hand stays as it is.
		await f.db.insert(s.fiscalPeriods).values({
			startsOn: "2023-01-01",
			endsOn: "2023-06-30",
			yearEnd: "2023-12-31",
		});
		await Promise.all(
			[1, 2, 3].map(() =>
				f.db.transaction((tx) =>
					ensureYears(tx, ["2023-03-01", "2023-08-01", "2024-02-29"]),
				),
			),
		);
		const expected = [
			{ from: "2023-01-01", to: "2023-06-30" },
			{ from: "2023-07-01", to: "2023-12-31" },
			{ from: "2024-01-01", to: "2024-12-31" },
		];
		expect(await years()).toEqual(expected);
		await expect(
			f.db.insert(s.fiscalPeriods).values({
				startsOn: "2024-12-31",
				endsOn: "2025-12-31",
				yearEnd: "2025-12-31",
			}),
		).rejects.toThrow();
		await f.db.transaction(currentYears);
		const now = await years();
		await f.db.transaction(currentYears);
		expect(await years()).toEqual(now);
		await expect(
			f.db.transaction((tx) => ensureYears(tx, ["2999-01-01"])),
		).rejects.toThrow(/no fiscal year/);
		const reader = await kit.operator(["accounting.view"]);
		await expect(
			changeSetup(reader, { operation: "fiscal", startMonth: 7 }, f.db),
		).rejects.toThrow();
	}));

it("shows its figures only to somebody who may see the books", () =>
	books(async (f, kit) => {
		const stranger = await kit.operator(["accounting.correct"]);
		for (const read of [readFigures, readPosting, readFinance])
			await expect(read(stranger, f.db)).rejects.toThrow();
		await expect(
			f.db.transaction((tx) => startOf(tx as Tx, stranger, f.checking)),
		).rejects.toThrow();
		expect((await readFigures(f.a, f.db)).banks).toHaveLength(2);
	}));

it("posts to any account of the right type, but never holds what is owed in a bank account", () =>
	books(async (f) => {
		const [due] = await f.db
			.insert(s.ledgerAccounts)
			.values({ code: "1200", name: "Due from owners", kind: "asset" })
			.returning();
		const choose = (accountId: string, purpose: "receivables" | "cash") =>
			changeSetup(
				f.a,
				{
					operation: "map",
					fundId: f.operating,
					purpose,
					accountId,
					revision: 0,
				},
				f.db,
			);
		await expect(choose(f.repairs, "receivables")).rejects.toThrow(/type/);
		await expect(choose(f.cash, "receivables")).rejects.toThrow(/bank/);
		await choose(due.id, "receivables");
		await choose(f.cash, "cash");
	}));
