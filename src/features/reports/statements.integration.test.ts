// Every statement against the ledger itself, and the statements against each
// other. The ledger is added up here in another way than the reports do it.
import { randomUUID as uid } from "node:crypto";
import { expect, it } from "vitest";
import * as s from "#/db/schema";
import { postEntry, reverseEntry } from "../accounting/journal.server";
import type { Tx } from "../billing/context.server";
import { associations } from "../migration/testing";
import { buildReport } from "./reports.server";
import { type Cell, type StatementRequest, sheetOf } from "./statement";
import { statementPdf } from "./statement-pdf.server";
import { buildStatement, packetOf } from "./statements.server";

const file = associations();
type Kit = Parameters<Parameters<typeof file>[0]>[0];
type Side = [fund: "OP" | "RS", code: string, cents: number];

// Two years with an opening, a transfer between funds, and reversals: one in
// the same year, and one of the year before.
async function books({ db, a }: Kit) {
	const funds = await db
		.insert(s.funds)
		.values([
			{ code: "OP", name: "Operating", kind: "operating" },
			{ code: "RS", name: "Reserve", kind: "reserve" },
		])
		.returning();
	const accounts = await db
		.insert(s.ledgerAccounts)
		.values([
			{ code: "1000", name: "Checking", kind: "asset" },
			{ code: "1010", name: "Savings", kind: "asset" },
			{ code: "1200", name: "Assessments due", kind: "asset" },
			{ code: "2000", name: "Bills to pay", kind: "liability" },
			{ code: "3000", name: "Fund balance", kind: "equity" },
			{ code: "4000", name: "Assessments", kind: "income" },
			{ code: "4100", name: "Interest", kind: "income" },
			{ code: "5000", name: "Repairs", kind: "expense" },
			{ code: "5100", name: "Insurance", kind: "expense" },
		])
		.returning();
	const account = (code: string) => {
		const found = accounts.find((row) => row.code === code);
		if (!found) throw new Error(code);
		return found;
	};
	const fund = (code: string) =>
		funds.find((row) => row.code === code)?.id ?? "";
	await db.insert(s.bankAccounts).values(
		["1000", "1010"].map((code) => ({
			accountId: account(code).id,
			kind: "checking" as const,
			actorId: a.userId,
		})),
	);
	await db.insert(s.fiscalPeriods).values(
		[2024, 2025, 2026].map((year) => ({
			startsOn: `${year}-01-01`,
			endsOn: `${year}-12-31`,
			yearEnd: `${year}-12-31`,
		})),
	);
	// Positive amounts are debits.
	const post = (
		on: string,
		kind: "opening" | "transfer" | "manual",
		...sides: Side[]
	) =>
		db.transaction((tx) =>
			postEntry(tx, a, {
				sourceType: "manual",
				sourceId: uid(),
				kind,
				currency: "USD",
				accountingDate: on,
				reference: `${kind} ${on}`,
				lines: sides.map(([of, code, cents]) => ({
					fundId: fund(of),
					accountId: account(code).id,
					side: cents > 0 ? ("debit" as const) : ("credit" as const),
					cents: Math.abs(cents),
				})),
			}),
		);
	const undo = (entryId: string, accountingDate: string) =>
		db.transaction((tx) =>
			reverseEntry(tx, a, { entryId, accountingDate, reference: "Wrong" }),
		);
	await post(
		"2024-12-31",
		"opening",
		["OP", "1000", 500000],
		["OP", "3000", -500000],
		["RS", "1010", 900000],
		["RS", "3000", -900000],
	);
	await post(
		"2025-02-01",
		"manual",
		["OP", "1200", 250000],
		["OP", "4000", -250000],
	);
	await post(
		"2025-02-20",
		"manual",
		["OP", "1000", 240000],
		["OP", "1200", -240000],
	);
	const lastYear = await post(
		"2025-12-30",
		"manual",
		["OP", "5000", 33333],
		["OP", "1000", -33333],
	);
	await post("2025-12-31", "manual", ["RS", "1010", 411], ["RS", "4100", -411]);
	// Dated on the first day of the next year.
	await undo(lastYear.id, "2026-01-01");
	await post(
		"2026-01-15",
		"manual",
		["OP", "1200", 260000],
		["OP", "4000", -260000],
	);
	const wrong = await post(
		"2026-02-03",
		"manual",
		["OP", "5100", 7700],
		["OP", "1000", -7700],
	);
	await undo(wrong.id, "2026-02-10");
	await post(
		"2026-02-11",
		"manual",
		["OP", "5100", 80000],
		["OP", "2000", -80000],
	);
	await post(
		"2026-03-02",
		"manual",
		["OP", "2000", 50000],
		["OP", "1000", -50000],
	);
	await post(
		"2026-03-05",
		"transfer",
		["OP", "1000", -60000],
		["OP", "3000", 60000],
		["RS", "1010", 60000],
		["RS", "3000", -60000],
	);
	await post(
		"2026-03-31",
		"manual",
		["RS", "5000", 12345],
		["RS", "1010", -12345],
	);
	await post("2026-04-01", "manual", ["OP", "1000", 1], ["OP", "1200", -1]);

	const lines = (await db.query.journalLines.findMany().execute()).map(
		(line) => line,
	);
	const entries = new Map(
		(await db.select().from(s.journalEntries)).map((row) => [row.id, row]),
	);
	const all = lines.map((line) => ({
		code: line.accountCode,
		fund: line.fundCode,
		kind: account(line.accountCode).kind,
		day: entries.get(line.entryId)?.accountingDate ?? "",
		cents: line.side === "debit" ? line.cents : -line.cents,
	}));
	type Posted = (typeof all)[number];
	return {
		accounts,
		/** Debits less credits. */
		ledger: (which: (row: Posted) => boolean) =>
			all.filter(which).reduce((sum, row) => sum + row.cents, 0),
		read: (request: StatementRequest) =>
			db.transaction((tx) => buildStatement(tx as Tx, a, request)),
	};
}
const amountOf = (
	statement: Awaited<ReturnType<typeof buildStatement>>,
	label: string,
	column = 0,
): Cell => {
	const found = statement.lines.filter(
		(line) => line.kind !== "section" && line.label === label,
	);
	return found.at(-1)?.cells?.[column] ?? 0;
};

it("ties every statement to the ledger and to the trial balance", () =>
	file(async (kit) => {
		const { accounts, ledger, read } = await books(kit);
		const ranges = [
			["2025-01-01", "2025-12-31", [undefined]],
			["2026-01-01", "2026-12-31", [undefined, "OP", "RS"]],
			["2026-02-01", "2026-02-28", [undefined]],
		] as const;
		for (const [from, to, funds] of ranges)
			for (const fund of funds) {
				const year = `${to.slice(0, 4)}-01-01`;
				const mine = (row: { fund: string }) => !fund || row.fund === fund;
				const ask = (report: StatementRequest["report"]) =>
					read({ report, from, to, fund });
				const label = (code: string) => {
					const found = accounts.find((row) => row.code === code);
					return `${code} · ${found?.name}`;
				};
				const [balance, income, cash, trial, general] = [
					await ask("balance"),
					await ask("income"),
					await ask("cash"),
					await ask("trial"),
					await ask("ledger"),
				];
				for (const { code, kind } of accounts) {
					const own = (row: { code: string; fund: string }) =>
						mine(row) && row.code === code;
					const closing = ledger((row) => own(row) && row.day <= to);
					const period = ledger(
						(row) => own(row) && row.day >= from && row.day <= to,
					);
					const yearly = ledger(
						(row) => own(row) && row.day >= year && row.day <= to,
					);
					const result = kind === "income" || kind === "expense";
					const debits =
						Number(amountOf(trial, label(code))) -
						Number(amountOf(trial, label(code), 1));
					expect(debits).toBe(result ? yearly : closing);
					if (result)
						expect(amountOf(income, label(code))).toBe(
							kind === "income" ? -period || 0 : period,
						);
					else
						expect(amountOf(balance, label(code))).toBe(
							kind === "asset" ? closing : -closing || 0,
						);
				}
				const sum = (kinds: string[], first = "0000", last = to) =>
					ledger(
						(row) =>
							mine(row) &&
							kinds.includes(row.kind) &&
							row.day >= first &&
							row.day <= last,
					);
				const result = -sum(["income", "expense"], from);
				expect(amountOf(income, "Net result")).toBe(result || 0);
				expect(amountOf(balance, "Total assets")).toBe(sum(["asset"]));
				// Assets are what is owed and what is owned.
				expect(amountOf(balance, "Total liabilities and fund balances")).toBe(
					sum(["asset"]),
				);
				expect(amountOf(income, "At the end")).toBe(
					amountOf(balance, "Total fund balances"),
				);
				const bank = (last: string, strict = false) =>
					ledger(
						(row) =>
							mine(row) &&
							["1000", "1010"].includes(row.code) &&
							(strict ? row.day < last : row.day <= last),
					);
				const start = Number(amountOf(cash, "Cash at the start"));
				expect(start).toBe(bank(from, true));
				expect(amountOf(cash, "Cash at the end")).toBe(bank(to));
				expect(
					start +
						Number(amountOf(cash, "Opening balances entered")) +
						Number(amountOf(cash, "Total received")) -
						Number(amountOf(cash, "Total paid")),
				).toBe(bank(to));
				// The entries of the general ledger are the ones of the period.
				const posted = general.lines.filter((line) => line.entry);
				const count = (title: string) =>
					general.columns.findIndex((column) => column.title === title);
				const side = (title: string) =>
					posted.reduce(
						(all, line) => all + Number(line.cells?.[count(title)] ?? 0),
						0,
					);
				expect(side("Debit")).toBe(side("Credit"));
				expect(side("Debit")).toBeGreaterThan(0);
			}
	}));

it("compares years, shows each fund, and follows the reserve", () =>
	file(async (kit) => {
		const { ledger, read } = await books(kit);
		const year = { from: "2026-01-01", to: "2026-12-31" };
		const compared = await read({ report: "income", ...year, compare: "year" });
		expect(compared.columns.map((column) => column.title)).toEqual([
			"2026",
			"2025",
			"Change",
		]);
		// What was undone this year was an expense of the last one.
		expect(
			[0, 1, 2].map((at) => amountOf(compared, "5000 · Repairs", at)),
		).toEqual([12345 - 33333, 33333, 12345 - 33333 - 33333]);
		const split = await read({ report: "balance", ...year, split: "funds" });
		expect(split.columns.map((column) => column.title)).toEqual([
			"Operating",
			"Reserve",
			"Total",
		]);
		for (const line of split.lines)
			if (line.cells) {
				const [operating, reserve, all] = line.cells.map(Number);
				expect(operating + reserve).toBe(all);
			}
		const reserve = await read({ report: "reserve", ...year });
		const held = (to: string) =>
			ledger((row) => row.code === "1010" && row.day <= to);
		expect(amountOf(reserve, "Balance at the start")).toBe(held("2025-12-31"));
		expect(amountOf(reserve, "Transfers from and to other funds")).toBe(60000);
		expect(amountOf(reserve, "Balance at the end")).toBe(held("2026-12-31"));
		await expect(
			read({ report: "trial", ...year, fund: "NONE" }),
		).rejects.toThrow(/no fund/);
	}));

it("says what is left of a budget during the year, and how it went at its end", () =>
	file(async (kit) => {
		const { accounts, read } = await books(kit);
		const [fund] = await kit.db.select().from(s.funds);
		await kit.db.insert(s.budgetRevisions).values(
			[
				{ code: "4000", cents: 300000 },
				{ code: "5100", cents: 90000 },
			].map(({ code, cents }) => ({
				actorId: kit.a.userId,
				yearEnd: "2026-12-31",
				fundId: fund.id,
				accountId: accounts.find((row) => row.code === code)?.id ?? "",
				revision: 1,
				cents,
				reason: "Adopted",
			})),
		);
		const column = async (to: string) => {
			const statement = await read({
				report: "income",
				from: "2026-01-01",
				to,
				compare: "budget",
			});
			return [
				statement.columns[2].title,
				amountOf(statement, "4000 · Assessments", 2),
				amountOf(statement, "5100 · Insurance", 2),
			];
		};
		// 2,600 of 3,000 came in, and 800 of 900 was spent.
		expect(await column("2026-03-31")).toEqual(["Left", 40000, 10000]);
		expect(await column("2026-12-31")).toEqual([
			"Better or (worse)",
			-40000,
			10000,
		]);
	}));

it("keeps the statements of a period, and prints and exports the same figures", () =>
	file(async (kit) => {
		const { db, a } = kit;
		const { read } = await books(kit);
		const range = { from: "2026-01-01", to: "2026-03-31" };
		const packet = await db.transaction(async (tx) =>
			packetOf(tx as Tx, a, await buildReport(tx as Tx, a, range)),
		);
		expect(packet.map((one) => one.report)).toEqual(
			expect.arrayContaining(["balance", "income", "cash", "reserve", "trial"]),
		);
		const balance = await read({ report: "balance", ...range });
		const pdf = await statementPdf(packet, "Apr 2, 2026");
		expect(Buffer.from(pdf).subarray(0, 5).toString()).toBe("%PDF-");
		const sheet = sheetOf(balance);
		const totals = sheet.rows.find((row) => row.includes("Total assets"));
		expect(totals?.at(-1)).toBe(
			(Number(amountOf(balance, "Total assets")) / 100).toFixed(2),
		);
	}));

it("opens the books only to somebody who may see them", () =>
	file(async (kit) => {
		const { db } = kit;
		await books(kit);
		const stranger = await kit.operator(["accounting.correct"]);
		for (const report of ["balance", "ledger", "receivable"] as const)
			await expect(
				db.transaction((tx) =>
					buildStatement(tx as Tx, stranger, {
						report,
						from: "2026-01-01",
						to: "2026-12-31",
					}),
				),
			).rejects.toThrow(/rights/);
	}));
