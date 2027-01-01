import { randomUUID as uid } from "node:crypto";
import { and, eq, isNull } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import * as s from "#/db/schema";
import { env } from "#/env";
import { reverseFromJournal } from "../accounting/corrections.server";
import type { LineChange } from "../accounting/finance";
import { readFinance } from "../accounting/finance.server";
import { postEntry, reverseEntry } from "../accounting/journal.server";
import { parseStatement } from "../accounting/parse-statement.server";
import { changeLine } from "../accounting/statement-lines.server";
import { importStatement } from "../accounting/statement-store.server";
import type { StatementLine } from "../accounting/statements";
import { authorize, lockBilling, type Tx } from "../billing/context.server";
import { type StatementInput, suggest } from "./model";
import {
	completeStatement,
	previewStatement,
	reopenStatement,
} from "./reconciliation.server";
import { buildReport } from "./reports.server";

const name = `reconcile_${uid().replaceAll("-", "")}`;
const admin = new pg.Pool({ connectionString: env.DATABASE_URL });
const url = new URL(env.DATABASE_URL);
url.pathname = `/${name}`;
const pool = new pg.Pool({ connectionString: url.href });
const db = drizzle({ client: pool, schema: s });
const actor = { userId: uid(), sessionId: uid() };
const reader = { userId: uid(), sessionId: uid() };
const operating = uid(),
	reserve = uid(),
	fees = uid(),
	interest = uid(),
	balance = uid(),
	undeposited = uid();
const allowed = authorize(actor, "correct");
const write = <T>(work: (tx: Tx) => Promise<T>) => db.transaction(work);
let code = 2000;

async function account(kind: "asset" | "income" | "expense" | "equity") {
	const id = uid();
	await db
		.insert(s.ledgerAccounts)
		.values({ id, kind, code: String(code++), name: `${kind} ${code}` });
	return id;
}
async function bank(kind: "checking" | "savings" = "checking") {
	const accountId = await account("asset");
	const [row] = await db
		.insert(s.bankAccounts)
		.values({
			accountId,
			kind,
			actorId: actor.userId,
			zeroOpeningOn: "2025-01-01",
		})
		.returning();
	return row;
}
type Bank = Awaited<ReturnType<typeof bank>>;

const line = (
	occurredOn: string,
	cents: number,
	description: string,
	externalId: string | null = null,
	pending = false,
): Omit<StatementLine, "rowNumber"> => ({
	occurredOn,
	cents,
	description,
	externalId,
	pending,
});
const bring = (
	to: Bank,
	format: "feed" | "csv",
	rows: Omit<StatementLine, "rowNumber">[],
) =>
	write((tx) =>
		importStatement(tx, actor, allowed, {
			bankId: to.id,
			digest: uid(),
			byteCount: 0,
			lines: rows.map((row, index) => ({ ...row, rowNumber: index + 1 })),
			...(format === "feed"
				? { format }
				: {
						format,
						storageKey: uid(),
						mapping: {
							date: "Date",
							description: "Description",
							amount: "Amount",
							order: "iso" as const,
						},
					}),
		}),
	);
const change = (input: LineChange, by = actor) =>
	write((tx) => changeLine(tx, by, input));
const held = (of: Bank) =>
	db
		.select()
		.from(s.bankTransactions)
		.where(eq(s.bankTransactions.bankId, of.id))
		.orderBy(s.bankTransactions.occurredOn, s.bankTransactions.cents);
const find = async (of: Bank, text: string) => {
	const row = (await held(of)).find((item) => item.description.includes(text));
	if (!row) throw new Error(`No bank line: ${text}`);
	return row;
};
const activity = (
	to: Bank,
	accountingDate: string,
	cents: number,
	reference: string,
) =>
	write((tx) =>
		postEntry(tx, actor, {
			sourceType: "deposit",
			sourceId: uid(),
			kind: "source",
			currency: "USD",
			accountingDate,
			reference,
			lines: [
				{
					fundId: operating,
					accountId: to.accountId,
					side: cents > 0 ? "debit" : "credit",
					cents: Math.abs(cents),
				},
				{
					fundId: operating,
					accountId: cents > 0 ? undeposited : fees,
					side: cents > 0 ? "credit" : "debit",
					cents: Math.abs(cents),
				},
			],
		}),
	);
const registerLine = async (of: Bank, entryId: string) => {
	const [row] = await db
		.select()
		.from(s.journalLines)
		.where(
			and(
				eq(s.journalLines.entryId, entryId),
				eq(s.journalLines.accountId, of.accountId),
			),
		);
	return row.id;
};
const january = (of: Bank, closing: number): StatementInput => ({
	bankId: of.id,
	startsOn: "2025-01-01",
	endsOn: "2025-01-31",
	opening: 0,
	closing,
});
const review = (input: StatementInput) => previewStatement(actor, input, db);
async function complete(input: StatementInput) {
	const { digest } = await review(input);
	const id = uid();
	await write(async (tx) => {
		await lockBilling(tx, allowed);
		await completeStatement(tx, actor, allowed, {
			action: "reconcile",
			id,
			digest,
			statement: input,
		});
	});
	return id;
}
const reopen = (id: string) =>
	write((tx) => reopenStatement(tx, actor, allowed, id, "Correct a match"));
const entriesFor = async (transactionId: string) =>
	(await db.select().from(s.journalEntries)).filter(
		(row) =>
			row.sourceType === "bank-line" && row.sourceId.startsWith(transactionId),
	);

beforeAll(async () => {
	await admin.query(`CREATE DATABASE "${name}"`);
	await migrate(db, { migrationsFolder: "drizzle" });
	for (const { userId, sessionId } of [actor, reader]) {
		await db.insert(s.user).values({
			id: userId,
			name: "Treasurer",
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
		displayName: "Maple Hollow Homeowners Association",
		administratorId: actor.userId,
		acceptedAt: new Date(),
		fiscalEndMonth: 12,
		fiscalEndDay: 31,
	});
	await db.insert(s.accessGrants).values([
		...["view", "post", "correct", "approve"].map((action) => ({
			userId: actor.userId,
			role: "board",
			action: `accounting.${action}`,
		})),
		...["view", "correct"].map((action) => ({
			userId: reader.userId,
			role: "board",
			action: `accounting.${action}`,
		})),
	]);
	await db.insert(s.funds).values([
		{ id: operating, code: "OP", name: "Operating", kind: "operating" },
		{ id: reserve, code: "RS", name: "Reserve", kind: "reserve" },
	]);
	await db.insert(s.ledgerAccounts).values([
		{ id: fees, code: "5000", name: "Bank fees", kind: "expense" },
		{ id: interest, code: "4000", name: "Interest", kind: "income" },
		{ id: balance, code: "3000", name: "Fund balance", kind: "equity" },
		{ id: undeposited, code: "1100", name: "Undeposited", kind: "asset" },
	]);
	await db.insert(s.postingMappings).values([
		{ fundId: operating, purpose: "balance", accountId: balance },
		{ fundId: reserve, purpose: "balance", accountId: balance },
		{ fundId: operating, purpose: "undeposited", accountId: undeposited },
	]);
	await db.insert(s.fiscalPeriods).values([
		{ startsOn: "2024-01-01", endsOn: "2024-12-31", yearEnd: "2024-12-31" },
		{ startsOn: "2025-01-01", endsOn: "2025-12-31", yearEnd: "2025-12-31" },
	]);
}, 60000);
afterAll(async () => {
	await pool.end();
	await admin.query(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`);
	await admin.end();
});

describe("statements from any source", () => {
	it("reconciles a month known only from a feed and still refuses one cent", async () => {
		const checking = await bank();
		await bring(checking, "feed", [
			line("2025-01-06", 30000, "DEPOSIT", "TRN-1"),
			line("2025-01-20", -4500, "CHECK 1041", "TRN-2"),
			line("2025-01-31", -500, "Pending purchase", "TRN-3", true),
		]);
		const deposit = await activity(checking, "2025-01-05", 30000, "Deposit 7");
		const check = await activity(checking, "2025-01-10", -4500, "Check 1041");
		await activity(checking, "2025-01-28", -2000, "Check 1042");
		const before = await review(january(checking, 25500));
		expect(before.ready).toBe(false);
		expect(before.pending).toBe(1);
		expect(before.result.unmatched).toHaveLength(2);
		await expect(complete(january(checking, 25500))).rejects.toThrow(/differ/);
		for (const [text, entry] of [
			["DEPOSIT", deposit],
			["CHECK", check],
		] as const)
			await change({
				action: "match",
				transactionId: (await find(checking, text)).id,
				lineIds: [await registerLine(checking, entry.id)],
			});
		for (const closing of [25499, 25501]) {
			const off = await review(january(checking, closing));
			expect(off.ready).toBe(false);
			await expect(complete(january(checking, closing))).rejects.toThrow(
				/differ/,
			);
		}
		await expect(
			complete({ ...january(checking, 25501), opening: 1 }),
		).rejects.toThrow(/differ/);
		const ready = await review(january(checking, 25500));
		expect(ready.ready).toBe(true);
		expect(ready.result.checks.map((row) => row.amount)).toEqual([-2000]);
		expect(ready.result.bank[0].sources).toEqual(["Bank feed"]);
		const id = await complete(january(checking, 25500));
		const [saved] = await db
			.select()
			.from(s.reconciliations)
			.where(eq(s.reconciliations.id, id));
		expect(saved.importId).toBeNull();
		expect(saved.statement.matches).toHaveLength(2);
	});

	it("requires opening evidence", async () => {
		const checking = await bank();
		await db
			.update(s.bankAccounts)
			.set({ zeroOpeningOn: null })
			.where(eq(s.bankAccounts.id, checking.id));
		await expect(review(january(checking, 0))).rejects.toThrow(/opening/);
	});

	it("counts a transaction once when a feed and a file both list it", async () => {
		const checking = await bank();
		await bring(checking, "feed", [
			line("2025-01-06", 30000, "Mobile Deposit", "TRN-1"),
			line("2025-01-06", 30000, "Mobile Deposit", "TRN-2"),
			line("2025-01-20", -4500, "Check 1041", "TRN-3"),
		]);
		await bring(checking, "csv", [
			line("2025-01-07", 30000, "MOBILE DEPOSIT REF 11", "90001"),
			line("2025-01-07", 30000, "MOBILE DEPOSIT REF 12", "90002"),
			line("2025-01-20", -4500, "CHECK 1042"),
		]);
		const rows = await held(checking);
		expect(rows).toHaveLength(6);
		const copies = rows.filter((row) => row.candidateId);
		// Different check numbers are different checks, even for one amount.
		expect(copies.map((row) => row.cents)).toEqual([30000, 30000]);
		expect(new Set(copies.map((row) => row.candidateId)).size).toBe(2);
		// Nothing counts twice while the decision is open, and nothing completes.
		const waiting = await review(january(checking, 51000));
		expect(waiting.undecided).toHaveLength(2);
		expect(waiting.result.statementVariance).toBe(0);
		expect(waiting.ready).toBe(false);
		await expect(
			change({
				action: "match",
				transactionId: copies[0].id,
				lineIds: [uid()],
			}),
		).rejects.toThrow(/duplicate/);
		await change({
			action: "resolve",
			transactionId: copies[0].id,
			resolution: "duplicate",
		});
		// Keep the file’s date for the second one.
		await change({
			action: "resolve",
			transactionId: copies[1].id,
			resolution: "duplicate",
			keep: "this",
		});
		const merged = await review(january(checking, 51000));
		expect(merged.undecided).toHaveLength(0);
		expect(merged.result.statementVariance).toBe(0);
		expect(
			merged.result.bank
				.filter((row) => row.amount === 30000)
				.map((row) => [row.day, row.sources]),
		).toEqual([
			["2025-01-06", ["Bank feed", "File"]],
			["2025-01-07", ["Bank feed", "File"]],
		]);
		// A later sync of the same range recognises every merged row.
		await bring(checking, "feed", [
			line("2025-01-06", 30000, "Mobile Deposit", "TRN-1"),
			line("2025-01-06", 30000, "Mobile Deposit", "TRN-2"),
			line("2025-01-20", -4500, "Check 1041", "TRN-3"),
		]);
		expect(await held(checking)).toHaveLength(6);
		await change({ action: "restore", transactionId: copies[0].id });
		expect(
			(await review(january(checking, 51000))).result.statementVariance,
		).toBe(-30000);
	});

	it("recognises rows of an overlapping file without transaction IDs", async () => {
		const checking = await bank();
		const mapping = {
			date: "Date",
			description: "Description",
			amount: "Amount",
			order: "iso",
		} as const;
		const file = (rows: string[]) => {
			const bytes = new TextEncoder().encode(
				["Date,Description,Amount", ...rows].join("\n"),
			);
			return { bytes, ...parseStatement(bytes, "checking", mapping) };
		};
		const first = file([
			"2025-01-30,Service charge,-5.00",
			"2025-01-30,Service charge,-5.00",
			"2025-01-31,Deposit,300.00",
		]);
		const digest = uid();
		const send = (source: ReturnType<typeof file>, key = uid()) =>
			write((tx) =>
				importStatement(tx, actor, allowed, {
					bankId: checking.id,
					format: "csv",
					mapping,
					digest: key,
					storageKey: uid(),
					byteCount: source.bytes.length,
					lines: source.lines,
				}),
			);
		await send(first, digest);
		// The bank listed two equal charges, so both are real.
		expect((await held(checking)).map((row) => row.candidateId)).toEqual([
			null,
			null,
			null,
		]);
		expect((await send(first, digest)).replayed).toBe(true);
		const wider = file([
			"2025-01-30,Service charge,-5.00",
			"2025-01-30,SERVICE  CHARGE,-5.00",
			"2025-01-31,Deposit,300.00",
			"2025-02-03,Deposit,125.00",
		]);
		const { id } = await send(wider);
		const rows = await held(checking);
		expect(rows).toHaveLength(4);
		expect(rows.every((row) => !row.candidateId)).toBe(true);
		const seen = await db
			.select()
			.from(s.statementRows)
			.where(eq(s.statementRows.importId, id))
			.orderBy(s.statementRows.rowNumber);
		expect(seen.map((row) => row.outcome)).toEqual([
			"existing",
			"existing",
			"existing",
			"new",
		]);
		expect(new Set(seen.map((row) => row.transactionId)).size).toBe(4);
		// Rows set aside stay set aside when a file lists them again.
		await change({
			action: "dismiss",
			transactionIds: [rows[3].id],
			reason: "Wrong account",
		});
		await send(file(["2025-02-03,Deposit,125.00", "2025-02-04,Deposit,80.00"]));
		expect(
			(await held(checking)).map((row) => [row.cents, row.resolution]),
		).toEqual([
			[-500, null],
			[-500, null],
			[30000, null],
			[12500, "excluded"],
			[8000, null],
		]);
	});

	it("settles a pending feed line in place", async () => {
		const checking = await bank();
		await bring(checking, "feed", [
			line("2025-01-06", -900, "Card hold", "TRN-9", true),
		]);
		await bring(checking, "feed", [
			line("2025-01-08", -900, "Card purchase", "TRN-9"),
		]);
		const rows = await held(checking);
		expect(rows).toHaveLength(1);
		expect(rows[0]).toMatchObject({ pending: false, occurredOn: "2025-01-08" });
		await bring(checking, "feed", [
			line("2025-01-06", -900, "Card hold", "TRN-9", true),
		]);
		expect(await held(checking)).toHaveLength(1);
	});

	it("keeps the posted line when it replaces a pending one without an ID", async () => {
		const checking = await bank();
		await bring(checking, "csv", [
			line("2025-01-06", -900, "Hardware store", null, true),
			line("2025-01-20", -450, "Print shop", null, true),
		]);
		await bring(checking, "csv", [
			line("2025-01-08", -900, "Hardware store"),
			line("2025-01-21", -475, "Print shop"),
		]);
		const [copy, ...others] = (await held(checking)).filter(
			(row) => row.candidateId,
		);
		expect(others).toHaveLength(0);
		await change({
			action: "resolve",
			transactionId: copy.id,
			resolution: "duplicate",
		});
		const { result, pending } = await review(january(checking, -1375));
		expect(result.bank.map((row) => [row.day, row.amount])).toEqual([
			["2025-01-08", -900],
			["2025-01-21", -475],
		]);
		expect(pending).toBe(1);
	});

	it("sets a line aside with a reason and takes it back before reconciling", async () => {
		const checking = await bank();
		await bring(checking, "feed", [
			line("2025-01-06", 30000, "Deposit", "TRN-1"),
			line("2025-01-09", -700, "Someone else", "TRN-2"),
		]);
		const stray = await find(checking, "Someone");
		const aside = {
			action: "dismiss" as const,
			transactionIds: [stray.id],
			reason: "Belongs to another customer",
		};
		await change(aside);
		await expect(change(aside)).rejects.toThrow(/set aside/);
		const without = await review(january(checking, 30000));
		expect(without.result.statementVariance).toBe(0);
		expect(without.result.excluded).toMatchObject([
			{ id: stray.id, reason: aside.reason },
		]);
		await change({ action: "restore", transactionId: stray.id });
		expect(
			(await review(january(checking, 30000))).result.statementVariance,
		).toBe(700);
		await expect(
			change({
				...aside,
				duplicateOf: (await find(checking, "Deposit")).id,
			}),
		).rejects.toThrow(/same amount/);
		await change(aside);
		const entry = await activity(checking, "2025-01-06", 30000, "Deposit 1");
		await change({
			action: "match",
			transactionId: (await find(checking, "Deposit")).id,
			lineIds: [await registerLine(checking, entry.id)],
		});
		await complete(january(checking, 30000));
		await expect(
			change({ action: "restore", transactionId: stray.id }),
		).rejects.toThrow(/reconciled through/);
		const audit = await db
			.select({ action: s.auditEvents.action })
			.from(s.auditEvents)
			.where(eq(s.auditEvents.subjectId, stray.id));
		expect(audit.map((row) => row.action).sort()).toEqual([
			"accounting.transaction.dismiss",
			"accounting.transaction.dismiss",
			"accounting.transaction.restore",
		]);
	});

	it("reconciles a quiet month and a statement typed by hand", async () => {
		const savings = await bank("savings");
		expect(
			parseStatement(
				new TextEncoder().encode("Date,Description,Amount\n"),
				"savings",
				{
					date: "Date",
					description: "Description",
					amount: "Amount",
					order: "iso",
				},
			).lines,
		).toEqual([]);
		// The bank's empty export can support more than one quiet month.
		const { id: importId } = await bring(savings, "csv", []);
		await complete({ ...january(savings, 0), importId });
		await change({
			action: "line",
			bankId: savings.id,
			occurredOn: "2025-03-31",
			cents: 42,
			description: "Interest from the paper statement",
		});
		await expect(
			review({
				bankId: savings.id,
				startsOn: "2025-04-01",
				endsOn: "2025-04-30",
				opening: 0,
				closing: 0,
			}),
		).rejects.toThrow(/Start this statement on 2025-02-01/);
		await complete({
			bankId: savings.id,
			importId,
			startsOn: "2025-02-01",
			endsOn: "2025-02-28",
			opening: 0,
			closing: 0,
		});
		const typed = await find(savings, "Interest");
		await change({
			action: "record",
			transactionId: typed.id,
			fundId: reserve,
			entry: { kind: "interest", accountId: interest },
		});
		await complete({
			bankId: savings.id,
			startsOn: "2025-03-01",
			endsOn: "2025-03-31",
			opening: 0,
			closing: 42,
		});
		await expect(
			change({
				action: "line",
				bankId: savings.id,
				occurredOn: "2025-03-15",
				cents: 5,
				description: "Too late",
			}),
		).rejects.toThrow(/reconciled through 2025-03-31/);
		// The bank file worded differently is offered as a copy, not a new line.
		await bring(savings, "csv", [line("2025-03-31", 42, "INT PMT SYS-GEN")]);
		expect((await find(savings, "INT PMT")).candidateId).toBe(typed.id);
	});
});

describe("recording from a bank line", () => {
	async function expectBalanced(entryId: string) {
		const rows = await db
			.select()
			.from(s.journalLines)
			.where(eq(s.journalLines.entryId, entryId));
		const funds = new Map<string, number>();
		for (const row of rows)
			funds.set(
				row.fundId,
				(funds.get(row.fundId) ?? 0) +
					(row.side === "debit" ? row.cents : -row.cents),
			);
		expect([...funds.values()].every((sum) => sum === 0)).toBe(true);
		return rows;
	}

	it("posts a fee, interest and other activity once each", async () => {
		const checking = await bank();
		await bring(checking, "csv", [
			line("2025-01-15", -1200, "Service charge"),
			line("2025-01-20", 2500, "Sign deposit refund"),
			line("2025-01-31", 37, "Interest paid"),
		]);
		for (const [text, kind, accountId, side] of [
			["Service", "fee", fees, "credit"],
			["refund", "other", fees, "debit"],
			["Interest", "interest", interest, "debit"],
		] as const) {
			const { id, cents, occurredOn } = await find(checking, text);
			const input = {
				action: "record",
				transactionId: id,
				fundId: operating,
				entry: { kind, accountId },
			} as const;
			await expect(change(input, reader)).rejects.toThrow(/posting access/);
			await change(input);
			const [entry, ...rest] = await entriesFor(id);
			expect(rest).toHaveLength(0);
			expect(entry).toMatchObject({ accountingDate: occurredOn, sourceId: id });
			const rows = await expectBalanced(entry.id);
			expect(rows).toHaveLength(2);
			expect(
				rows.find((row) => row.accountId === checking.accountId),
			).toMatchObject({ side, cents: Math.abs(cents) });
			for (const again of [input, { ...input, separate: true }])
				await expect(change(again)).rejects.toThrow(/already matched/);
			expect(await entriesFor(id)).toHaveLength(1);
			// The database refuses a second active explanation by itself.
			await expect(
				db.insert(s.bankMatches).values({
					transactionId: id,
					lineId: rows[1].id,
					position: 1,
					recorded: kind,
					actorId: actor.userId,
				}),
			).rejects.toThrow();
		}
		await complete(january(checking, 1337));
	});

	it("posts one entry when two people record the same line at once", async () => {
		const checking = await bank();
		await bring(checking, "feed", [
			line("2025-01-15", -1200, "Service charge", "TRN-1"),
		]);
		const { id } = await find(checking, "Service");
		const input = {
			action: "record",
			transactionId: id,
			fundId: operating,
			entry: { kind: "fee", accountId: fees },
		} as const;
		const results = await Promise.allSettled([change(input), change(input)]);
		expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
		expect(await entriesFor(id)).toHaveLength(1);
	});

	it("refuses a wrong direction, a control account and a bank account", async () => {
		const checking = await bank();
		await bring(checking, "feed", [line("2025-01-15", 1200, "Credit", "T1")]);
		const { id } = await find(checking, "Credit");
		const record = (kind: "fee" | "interest" | "other", accountId: string) =>
			change({
				action: "record",
				transactionId: id,
				fundId: operating,
				entry: { kind, accountId },
			});
		await expect(record("fee", fees)).rejects.toThrow(/money out/);
		await expect(record("interest", fees)).rejects.toThrow(/Choose an account/);
		await expect(record("other", undeposited)).rejects.toThrow(
			/Choose an account/,
		);
		await expect(record("other", checking.accountId)).rejects.toThrow(
			/Choose an account/,
		);
		expect(await entriesFor(id)).toHaveLength(0);
	});

	it("does not record activity that is matched or already in the register", async () => {
		const checking = await bank();
		await bring(checking, "feed", [line("2025-01-06", 30000, "Deposit", "T1")]);
		const { id } = await find(checking, "Deposit");
		const receipt = await activity(checking, "2025-01-04", 30000, "Receipt 9");
		const input = {
			action: "record",
			transactionId: id,
			fundId: operating,
			entry: { kind: "other", accountId: interest },
		} as const;
		await expect(change(input)).rejects.toThrow(/“Receipt 9” on 2025-01-04/);
		const lineIds = [await registerLine(checking, receipt.id)];
		await change({ action: "match", transactionId: id, lineIds });
		await expect(change({ ...input, separate: true })).rejects.toThrow(
			/already matched/,
		);
		expect(await entriesFor(id)).toHaveLength(0);
		// One register line explains one bank line.
		await bring(checking, "feed", [
			line("2025-01-07", 30000, "Second deposit", "T2"),
		]);
		await expect(
			change({
				action: "match",
				transactionId: (await find(checking, "Second")).id,
				lineIds,
			}),
		).rejects.toThrow(/unmatched register lines/);
		// The treasurer’s list no longer asks about matched activity.
		const report = await write((tx) =>
			buildReport(tx, actor, { from: "2025-01-01", to: "2025-12-31" }),
		);
		expect(
			report.reports.exceptions.filter((row) => row.entry === receipt.id),
		).toHaveLength(0);
	});

	it("pairs both accounts of a transfer, across funds and month ends", async () => {
		const checking = await bank();
		const savings = await bank("savings");
		await bring(checking, "feed", [
			line("2025-01-31", -50000, "Transfer to savings", "T1"),
		]);
		await bring(savings, "feed", [
			line("2025-02-01", 50000, "Transfer from checking", "T2"),
			line("2025-02-01", 49999, "Something else", "T3"),
		]);
		const from = await find(checking, "Transfer");
		const to = await find(savings, "Transfer");
		const input = (transactionId: string) =>
			({
				action: "record",
				transactionId: to.id,
				fundId: reserve,
				entry: {
					kind: "transfer",
					bankId: checking.id,
					fundId: operating,
					transactionId,
				},
			}) as const;
		await expect(
			change({
				...input(from.id),
				transactionId: (await find(savings, "Something")).id,
			}),
		).rejects.toThrow(/same amount/);
		await change(input(from.id));
		const [entry] = await entriesFor(to.id);
		// Dated when the money first moved, so January can use it.
		expect(entry).toMatchObject({
			kind: "transfer",
			accountingDate: "2025-01-31",
		});
		const rows = await expectBalanced(entry.id);
		expect(rows).toHaveLength(4);
		const matches = await db
			.select()
			.from(s.bankMatches)
			.where(isNull(s.bankMatches.releasedAt));
		expect(
			matches
				.filter((row) => [from.id, to.id].includes(row.transactionId))
				.map((row) => [row.transactionId, row.lineId])
				.sort(),
		).toEqual(
			[
				[from.id, await registerLine(checking, entry.id)],
				[to.id, await registerLine(savings, entry.id)],
			].sort(),
		);
		await expect(
			change({
				action: "record",
				transactionId: from.id,
				fundId: operating,
				entry: { kind: "other", accountId: fees },
			}),
		).rejects.toThrow(/already matched/);
		// January shows the savings side in transit.
		const quiet = await review(january(savings, 0));
		expect(quiet.ready).toBe(true);
		expect(quiet.result.transit.map((row) => row.amount)).toEqual([50000]);
		await complete(january(checking, -50000));
		// Undoing would change the completed side too.
		await expect(
			change({ action: "unmatch", transactionId: to.id }),
		).rejects.toThrow(/Reopen/);
	});

	it("refuses to post into a closed period", async () => {
		const checking = await bank();
		await db
			.update(s.bankAccounts)
			.set({ zeroOpeningOn: "2024-01-01" })
			.where(eq(s.bankAccounts.id, checking.id));
		await bring(checking, "feed", [
			line("2024-06-15", -1200, "Service charge", "T1"),
		]);
		const { id } = await find(checking, "Service");
		const [closing] = await db
			.insert(s.closings)
			.values({
				id: uid(),
				kind: "month",
				startsOn: "2024-06-01",
				endsOn: "2024-06-30",
				digest: uid(),
				actorId: actor.userId,
				snapshot: {} as never,
				summary: {} as never,
			})
			.returning();
		const input = {
			action: "record",
			transactionId: id,
			fundId: operating,
			entry: { kind: "fee", accountId: fees },
		} as const;
		await expect(change(input)).rejects.toThrow(/open period/);
		expect(await entriesFor(id)).toHaveLength(0);
		expect(
			await db
				.select()
				.from(s.bankMatches)
				.where(eq(s.bankMatches.transactionId, id)),
		).toHaveLength(0);
		await db
			.update(s.closings)
			.set({ reopenedAt: new Date(), reopenedBy: actor.userId })
			.where(eq(s.closings.id, closing.id));
		await change(input);
	});

	it("undoes an entry by reversing it, from the line or from the journal", async () => {
		const checking = await bank();
		await bring(checking, "feed", [
			line("2025-01-15", -1200, "Service charge", "T1"),
		]);
		const { id } = await find(checking, "Service");
		const input = {
			action: "record",
			transactionId: id,
			fundId: operating,
			entry: { kind: "fee", accountId: fees },
		} as const;
		await change(input);
		await change({ action: "unmatch", transactionId: id });
		await change(input);
		const entries = await entriesFor(id);
		expect(entries.map((row) => row.sourceId).sort()).toEqual([id, `${id}/2`]);
		const current = entries.find((row) => row.sourceId !== id);
		await write((tx) =>
			reverseEntry(tx, actor, {
				entryId: current?.id ?? "",
				accountingDate: "2025-01-31",
				reference: "Wrong fund",
			}),
		);
		const open = await review(january(checking, -1200));
		expect(open.result.unmatched.map((row) => row.id)).toEqual([id]);
		expect(open.options).toEqual([]);
		await change(input);
		const done = await review(january(checking, -1200));
		expect(done.ready).toBe(true);
		expect(done.result.checks).toEqual([]);
		expect(done.result.voided).toHaveLength(4);
		expect(done.result.bookBalance).toBe(-1200);
		await complete(january(checking, -1200));
	});
});

it("keeps history, matches and posted entries through a reopen", async () => {
	const checking = await bank();
	await bring(checking, "feed", [
		line("2025-01-06", 30000, "Mobile deposit", "T1"),
		line("2025-01-15", -1200, "Service charge", "T2"),
		line("2025-01-31", 800, "Early deposit", "T3"),
	]);
	await bring(checking, "csv", [line("2025-01-06", 30000, "Deposit mobile")]);
	const copy = await find(checking, "Deposit mobile");
	const deposit = await activity(checking, "2025-01-06", 30000, "Deposit 1");
	const depositLine = await registerLine(checking, deposit.id);
	const bankDeposit = await find(checking, "Mobile deposit");
	await change({
		action: "match",
		transactionId: bankDeposit.id,
		lineIds: [depositLine],
	});
	const fee = await find(checking, "Service");
	await change({
		action: "record",
		transactionId: fee.id,
		fundId: operating,
		entry: { kind: "fee", accountId: fees },
	});
	// Recorded in February, although the bank already had it in January.
	const late = await activity(checking, "2025-02-03", 800, "Deposit 2");
	await change({
		action: "match",
		transactionId: (await find(checking, "Early")).id,
		lineIds: [await registerLine(checking, late.id)],
	});
	// Every figure agrees, but one possible copy is still undecided.
	const waiting = await review(january(checking, 29600));
	expect(waiting.result.unmatched).toEqual([]);
	expect(waiting.result.bookVariance).toBe(0);
	expect(waiting.ready).toBe(false);
	await expect(complete(january(checking, 29600))).rejects.toThrow(/differ/);
	await change({
		action: "resolve",
		transactionId: copy.id,
		resolution: "duplicate",
	});
	const preview = await review(january(checking, 29600));
	expect(preview.ready).toBe(true);
	expect(preview.result.bookBalance).toBe(28800);
	expect(preview.result.later?.map((row) => row.amount)).toEqual([800]);
	const first = await complete(january(checking, 29600));
	for (const transactionId of [bankDeposit.id, fee.id])
		await expect(change({ action: "unmatch", transactionId })).rejects.toThrow(
			/Reopen/,
		);
	const february = {
		bankId: checking.id,
		startsOn: "2025-02-01",
		endsOn: "2025-02-28",
		opening: 29600,
		closing: 29600,
	};
	const next = await review(february);
	expect(next.ready).toBe(true);
	expect(next.result.bookBalance).toBe(29600);
	await reopen(first);
	// Everything decided so far is still there, and can now change.
	const again = await review(january(checking, 29600));
	expect(again.ready).toBe(true);
	expect(again.result.bank).toHaveLength(3);
	await change({ action: "unmatch", transactionId: bankDeposit.id });
	await expect(complete(january(checking, 29600))).rejects.toThrow(/differ/);
	await change({
		action: "match",
		transactionId: bankDeposit.id,
		lineIds: [depositLine],
	});
	expect(await entriesFor(fee.id)).toHaveLength(1);
	const second = await complete(january(checking, 29600));
	const saved = await db
		.select()
		.from(s.reconciliations)
		.where(eq(s.reconciliations.bankId, checking.id));
	expect(saved).toHaveLength(2);
	const old = saved.find((row) => row.id === first);
	expect(old).toMatchObject({ reason: "Correct a match" });
	expect(old?.snapshot.bank).toHaveLength(3);
	expect(saved.find((row) => row.id === second)?.reopenedAt).toBeNull();
	const cleared = (await readFinance(actor, db)).clearances.find(
		(row) => row.lineId === depositLine,
	);
	expect(cleared).toMatchObject({ clearedOn: "2025-01-06", revision: 3 });
});

const reverse = (entryId: string, accountingDate: string) =>
	write((tx) =>
		reverseFromJournal(tx, actor, {
			entryId,
			accountingDate,
			reference: "Entered in error",
		}),
	);
// A general entry, as the journal posts it.
const general = (of: Bank, accountingDate: string, cents: number) =>
	write((tx) =>
		postEntry(tx, actor, {
			sourceType: "manual",
			sourceId: uid(),
			kind: "manual",
			currency: "USD",
			accountingDate,
			reference: `General ${cents}`,
			lines: [
				{
					fundId: operating,
					accountId: of.accountId,
					side: "credit",
					cents,
				},
				{ fundId: operating, accountId: fees, side: "debit", cents },
			],
		}),
	);
const openItems = async (...ids: string[]) =>
	(
		await write((tx) =>
			buildReport(tx, actor, { from: "2025-01-01", to: "2025-01-31" }),
		)
	).reports.exceptions.filter(
		(row) =>
			["Deposits in transit", "Outstanding withdrawals"].includes(row.label) &&
			ids.includes(row.entry ?? ""),
	);

it("leaves an entry and its reversal out of the outstanding lists", async () => {
	const checking = await bank(),
		savings = await bank("savings");
	const mistake = await general(checking, "2025-01-10", 2000);
	const check = await general(checking, "2025-01-12", 700);
	const before = await review(january(checking, 0));
	expect(before.result.checks.map((row) => row.amount)).toEqual([-2000, -700]);
	const undo = await reverse(mistake.id, "2025-01-20");
	const { result, ready, options } = await review(january(checking, 0));
	expect(result.transit).toEqual([]);
	expect(result.checks.map((row) => row.entryId)).toEqual([check.id]);
	expect(ready).toBe(true);
	expect(
		(await openItems(mistake.id, undo.id, check.id)).map((row) => row.entry),
	).toEqual([check.id]);
	// Still in the journal, and selectable if the bank did show both.
	expect(options.filter((row) => row.reversed)).toHaveLength(2);
	const stray = {
		id: uid(),
		day: "2025-01-11",
		description: "",
		amount: -2000,
	};
	expect(suggest(stray, options)).toEqual([]);
	// As of a day before the reversal, the check was outstanding.
	const earlier = await review({
		...january(checking, 0),
		endsOn: "2025-01-15",
	});
	expect(earlier.result.checks).toHaveLength(2);

	// A transfer that only one register matched stays open there.
	const transfer = await write((tx) =>
		postEntry(tx, actor, {
			sourceType: "manual",
			sourceId: uid(),
			kind: "transfer",
			currency: "USD",
			accountingDate: "2025-01-13",
			reference: "To savings",
			lines: [
				{
					fundId: operating,
					accountId: savings.accountId,
					side: "debit",
					cents: 300,
				},
				{
					fundId: operating,
					accountId: checking.accountId,
					side: "credit",
					cents: 300,
				},
			],
		}),
	);
	const back = await reverse(transfer.id, "2025-01-14");
	await bring(checking, "feed", [line("2025-01-13", -300, "Transfer", "T1")]);
	await change({
		action: "match",
		transactionId: (await find(checking, "Transfer")).id,
		lineIds: [await registerLine(checking, transfer.id)],
	});
	expect(
		(await openItems(transfer.id, back.id)).map((row) => [
			row.entry,
			row.amount,
		]),
	).toEqual([[back.id, 300]]);
	expect(
		(await review(january(checking, -300))).result.transit.map(
			(row) => row.entryId,
		),
	).toEqual([back.id]);
});

it("reverses a matched journal entry only outside a completed reconciliation", async () => {
	const checking = await bank();
	await bring(checking, "feed", [line("2025-01-10", -900, "Withdrawal", "T1")]);
	const { id } = await find(checking, "Withdrawal");
	const active = () =>
		db
			.select()
			.from(s.bankMatches)
			.where(
				and(
					eq(s.bankMatches.transactionId, id),
					isNull(s.bankMatches.releasedAt),
				),
			);
	const match = async (entryId: string) =>
		change({
			action: "match",
			transactionId: id,
			lineIds: [await registerLine(checking, entryId)],
		});
	const entry = await general(checking, "2025-01-09", 900);
	await match(entry.id);
	const done = await complete(january(checking, -900));
	await expect(reverse(entry.id, "2025-02-01")).rejects.toThrow(
		"This entry is matched to the bank in the completed reconciliation ending 2025-01-31. Reopen that reconciliation first.",
	);
	expect(await active()).toHaveLength(1);
	await reopen(done);
	await reverse(entry.id, "2025-01-31");
	expect(await active()).toHaveLength(0);
	const freed = await review(january(checking, -900));
	expect(freed.result.unmatched.map((row) => row.id)).toEqual([id]);
	expect(freed.result.checks).toEqual([]);

	// Two entries explain one line. Losing one frees the line completely.
	const parts = [
		await general(checking, "2025-01-09", 500),
		await general(checking, "2025-01-09", 400),
	];
	await change({
		action: "match",
		transactionId: id,
		lineIds: [
			await registerLine(checking, parts[0].id),
			await registerLine(checking, parts[1].id),
		],
	});
	await reverse(parts[0].id, "2025-01-31");
	expect(await active()).toHaveLength(0);
	expect((await review(january(checking, -900))).result.unmatched).toHaveLength(
		1,
	);

	// An entry recorded from the line is freed the same way.
	await change({
		action: "record",
		transactionId: id,
		fundId: operating,
		entry: { kind: "fee", accountId: fees },
	});
	const [posted] = await entriesFor(id);
	await reverse(posted.id, "2025-01-31");
	expect(await active()).toHaveLength(0);
	const replacement = await general(checking, "2025-01-09", 900);
	await match(replacement.id);
	const last = await review(january(checking, -900));
	expect(last.ready).toBe(true);
});

it("keeps the bank's statement as evidence its author added", async () => {
	const checking = await bank();
	const evidence = async (by: typeof actor, kind: "statement" | "journal") => {
		const documentId = uid(),
			id = uid();
		await db.insert(s.documents).values({
			id: documentId,
			createdBy: by.userId,
			currentVersion: 1,
			evidence: kind,
		});
		await db.insert(s.documentVersions).values({
			id,
			documentId,
			version: 1,
			createdBy: by.userId,
			storageKey: uid(),
			name: "january.pdf",
			contentType: "application/pdf",
			byteCount: 1,
			sha256: "0".repeat(64),
		});
		return id;
	};
	const own = await evidence(actor, "statement");
	const offered = (await readFinance(actor, db)).evidence.map((row) => row.id);
	expect(offered).toEqual([own]);
	for (const evidenceId of [
		await evidence(reader, "statement"),
		await evidence(actor, "invoice" as "journal"),
		uid(),
	])
		await expect(
			review({ ...january(checking, 0), evidenceId }),
		).rejects.toThrow(/no longer available/);
	const id = await complete({ ...january(checking, 0), evidenceId: own });
	const [saved] = await db
		.select()
		.from(s.reconciliations)
		.where(eq(s.reconciliations.id, id));
	expect(saved).toMatchObject({ evidenceId: own, importId: null });
});
