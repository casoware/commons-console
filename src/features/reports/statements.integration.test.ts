// Every statement against the ledger itself, and the statements against each
// other. The ledger is added up here in another way than the reports do it.
import { randomUUID as uid } from "node:crypto";
import { eq } from "drizzle-orm";
import { expect, it } from "vitest";
import * as s from "#/db/schema";
import { postEntry, reverseEntry } from "../accounting/journal.server";
import type { Tx } from "../billing/context.server";
import { associations } from "../migration/testing";
import { financialChange, packet, previewClose } from "./close.server";
import { statementCsv } from "./export.server";
import type { Command } from "./model";
import { buildReport } from "./reports.server";
import {
	type Cell,
	cellText,
	type StatementRequest,
	sheetOf,
} from "./statement";
import { statementPdf } from "./statement-pdf.server";
import { buildStatement, packetOf, readCharts } from "./statements.server";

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
			{ code: "3100", name: "Moved between accounts", kind: "equity" },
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
	// Each side of a transfer as its own entry, as a list of bank lines has them.
	// The last one is on its way at the end of the year.
	for (const [out, into, cents] of [
		["2026-04-10", "2026-04-12", 25000],
		["2026-12-30", "2027-01-02", 700],
	] as const) {
		await post(out, "manual", ["OP", "1000", -cents], ["OP", "3100", cents]);
		await post(into, "manual", ["RS", "1010", cents], ["RS", "3100", -cents]);
	}
	const mistaken = await post(
		"2026-05-04",
		"manual",
		["OP", "1000", -9000],
		["OP", "3000", 9000],
		["RS", "1010", 9000],
		["RS", "3000", -9000],
	);
	await undo(mistaken.id, "2026-06-02");
	// Equal to a transfer in amount and day, and money spent all the same.
	await post(
		"2026-07-01",
		"manual",
		["OP", "5000", 25000],
		["OP", "1000", -25000],
	);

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
			["2026-05-01", "2026-05-31", ["OP"]],
			["2026-06-01", "2026-06-30", [undefined]],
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
				const [balance, income, cash, trial, general] = await Promise.all([
					ask("balance"),
					ask("income"),
					ask("cash"),
					ask("trial"),
					ask("ledger"),
				]);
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
				const flows = [
					"Net cash from operating activities",
					"Net cash from reserve and investing activities",
					"Net transfers",
				].reduce((all, label) => all + Number(amountOf(cash, label)), 0);
				expect(amountOf(cash, "Net change in cash")).toBe(flows || 0);
				expect(
					start + Number(amountOf(cash, "Opening balances entered")) + flows,
				).toBe(bank(to));
				// Every statement that ends with a check has passed it.
				for (const { title, lines } of [balance, income, cash]) {
					const checks = lines.filter((line) => line.kind === "check");
					expect([title, ...checks.map((line) => line.cells)]).toEqual([
						title,
						[0],
					]);
				}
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
		).toEqual([37345 - 33333, 33333, 37345 - 33333 - 33333]);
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
		expect(amountOf(reserve, "Transfers between funds")).toBe(85000);
		expect(amountOf(reserve, "Balance at the end")).toBe(held("2026-12-31"));
		await expect(
			read({ report: "trial", ...year, fund: "NONE" }),
		).rejects.toThrow(/no fund/);
	}));

it("counts money between our own accounts as neither received nor paid", () =>
	file(async (kit) => {
		const { read } = await books(kit);
		const year = { from: "2026-01-01", to: "2026-12-31" };
		const split = await read({ report: "cash", ...year, split: "funds" });
		const row = (label: string) =>
			[0, 1, 2].map((at) => amountOf(split, label, at));
		// Only what came from or went to somebody else, less what was undone.
		const operating = 1 - 50000 - 25000 + 33333;
		expect(row("Net cash from operating activities")).toEqual([
			operating,
			0,
			operating,
		]);
		expect(row("Net cash from reserve and investing activities")).toEqual([
			0, -12345, -12345,
		]);
		// In the year as a whole only the last one has not arrived yet.
		expect(row("Net transfers")).toEqual([-85700, 85000, -700]);
		const april = { from: "2026-04-01", to: "2026-04-30" };
		const month = await read({ report: "cash", ...april });
		expect(amountOf(month, "Net cash from operating activities")).toBe(1);
		// What cancels out is there with its zero, and says why.
		const moved = month.lines.find((line) => line.label === "Net transfers");
		expect(moved).toMatchObject({
			cells: [0],
			hint: expect.stringMatching(/cancel out/),
		});
		expect(cellText(moved?.cells?.[0], month.columns[0], moved)).toBe("0.00");
		// A month without transfers has no such line, and neither do other zeros.
		const quiet = await read({
			report: "cash",
			from: "2026-08-01",
			to: "2026-08-31",
		});
		expect(quiet.lines.map((line) => line.label)).toEqual([
			"Operating activities",
			"Net cash from operating activities",
			"Reserve and investing activities",
			"Net cash from reserve and investing activities",
			"Net change in cash",
			"Cash at the start",
			"Cash at the end",
			"Held in",
			"1000 · Checking",
			"1010 · Savings",
			"Check: cash at the end less the bank accounts",
		]);
		const income = await read({ report: "income", ...year, split: "funds" });
		const labels = income.lines.map((line) => line.label);
		expect(labels).toContain("Transfers between funds");
		expect(labels).not.toContain("Other changes");
		// What was undone counts against the month in which it was.
		const undone = await read({
			report: "cash",
			from: "2026-06-01",
			to: "2026-06-30",
			split: "funds",
		});
		expect(
			[0, 1, 2].map((at) => amountOf(undone, "Net transfers", at)),
		).toEqual([9000, -9000, 0]);
	}));

it("ties the processor fees to their account, with the entries no processor explains", () =>
	file(async (kit) => {
		const { accounts, ledger, read } = await books(kit);
		const [fund] = await kit.db
			.select()
			.from(s.funds)
			.where(eq(s.funds.code, "OP"));
		await kit.db.insert(s.postingMappings).values({
			fundId: fund.id,
			purpose: "processorFees",
			accountId: accounts.find((row) => row.code === "5100")?.id ?? "",
		});
		// A deposit with the fee that was kept from it, in one entry.
		const at = (code: string, side: "debit" | "credit", cents: number) => ({
			fundId: fund.id,
			accountId: accounts.find((row) => row.code === code)?.id ?? "",
			side,
			cents,
		});
		await kit.db.transaction((tx) =>
			postEntry(tx, kit.a, {
				sourceType: "manual",
				sourceId: uid(),
				kind: "manual",
				currency: "USD",
				accountingDate: "2026-09-01",
				reference: "Card payments",
				lines: [
					at("1000", "debit", 58200),
					at("5100", "debit", 1800),
					at("4000", "credit", 60000),
				],
			}),
		);
		const year = { from: "2026-01-01", to: "2026-12-31" };
		const whole = await read({ report: "fees", ...year });
		expect(
			[2, 3, 4].map((at) => amountOf(whole, "Through a processor", at)),
		).toEqual([60000, 1800, 58200]);
		expect(amountOf(whole, "Fees in the general ledger", 3)).toBe(81800);
		// The days between an entry and its reversal, and a quiet month.
		for (const [from, to, cents] of [
			["2026-02-01", "2026-02-09", 7700],
			["2026-07-01", "2026-07-31", 0],
		] as const) {
			const fees = await read({ report: "fees", from, to });
			expect(
				ledger(
					(row) => row.code === "5100" && row.day >= from && row.day <= to,
				),
			).toBe(cents);
			expect(Number(amountOf(fees, "Fees in the general ledger", 3))).toBe(
				cents,
			);
			expect(fees.notes).toEqual([
				"The fees agree with 5100 · Insurance in the general ledger.",
			]);
		}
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
		// A spreadsheet adds up what was paid too, and runs nobody's formula.
		const csv = statementCsv([
			{
				...balance,
				lines: [{ kind: "line", label: "=1+1", cells: [-123450] }],
			},
		]).toString();
		expect(csv.split("\r\n")[1]).toBe("'=1+1,-1234.50");
	}));

it("finds what a control account holds and no invoice or bill explains", () =>
	file(async (kit) => {
		const { accounts, ledger, read } = await books(kit);
		const [fund] = await kit.db
			.select()
			.from(s.funds)
			.where(eq(s.funds.code, "OP"));
		await kit.db.insert(s.postingMappings).values(
			[
				{ purpose: "receivables" as const, code: "1200" },
				{ purpose: "payables" as const, code: "2000" },
			].map(({ purpose, code }) => ({
				fundId: fund.id,
				purpose,
				accountId: accounts.find((row) => row.code === code)?.id ?? "",
			})),
		);
		const held = (code: string, to: string) =>
			ledger((row) => row.code === code && row.day <= to);
		const year = { from: "2026-01-01", to: "2026-12-31" };
		const owed = held("1200", year.to);
		expect(owed).toBe(10000 + 260000 - 1);
		// Nobody was billed, so all of it was entered by hand.
		const control = await read({ report: "control", ...year });
		expect(control.lines[0].cells).toEqual([owed, 0, owed]);
		expect(amountOf(control, "4 entries")).toBe(owed);
		// Without the rights to bills the report says what it leaves out.
		expect(control.notes.join(" ")).toMatch(
			/do(es)? not agree.*needs the right/,
		);
		const aging = await read({ report: "receivable", ...year });
		const check = aging.lines.find((line) => line.kind === "check");
		expect(check?.cells?.at(-1)).toBe(owed);
		expect(aging.see).toMatchObject({ report: "control" });
		// With the bills, and on a day when one fund has nothing on either side.
		const reader = await kit.operator([
			"accounting.view",
			"vendors.view",
			"payables.view",
		]);
		const early = await kit.db.transaction((tx) =>
			buildStatement(tx as Tx, reader, {
				report: "control",
				from: "2025-01-01",
				to: "2025-12-31",
			}),
		);
		expect(early.lines.slice(0, 2).map((line) => line.cells)).toEqual([
			[held("1200", "2025-12-31"), 0, 10000],
			[0, 0, 0],
		]);
	}));

it("says when an earlier entry makes kept statements old, and closes again with new ones", () =>
	file(async (kit) => {
		const { db, a } = kit;
		await books(kit);
		const board = await kit.operator([
			"accounting.view",
			"accounting.post",
			"accounting.correct",
			"accounting.approve",
			"accounting.publish",
		]);
		const period = { kind: "month" as const, endsOn: "2026-03-31" };
		const act = (command: Command) =>
			financialChange(board, command, db as never);
		const read = (id: string, owners = false, by = board) =>
			db.transaction(
				async (tx) => (await packet(tx as Tx, by, id, { owners })).statements,
			);
		const first = uid();
		const { digest } = await previewClose(board, period, db as never);
		await act({ action: "close", id: first, period, digest });
		await act({ action: "approve", id: first });
		await act({ action: "publish", id: first });
		const kept = await read(first, true);
		expect(kept.map((one) => one.report)).toEqual([
			"balance",
			"income",
			"cash",
			"reserve",
			"receivable",
		]);
		expect(kept.every((one) => !one.outdated)).toBe(true);
		// Published means for owners, and for nobody without a home.
		const stranger = await kit.operator(["accounting.export"]);
		await expect(read(first, true, stranger)).rejects.toThrow();
		await expect(
			act({ action: "renew", id: uid(), closing: first }),
		).rejects.toThrow(/up to date/);
		// February is still open.
		const [cash, interest] = ["1010", "4100"];
		const accounts = await db.select().from(s.ledgerAccounts);
		const [fund] = await db
			.select()
			.from(s.funds)
			.where(eq(s.funds.code, "RS"));
		await db.transaction((tx) =>
			postEntry(tx, a, {
				sourceType: "manual",
				sourceId: uid(),
				kind: "manual",
				currency: "USD",
				accountingDate: "2026-02-28",
				reference: "Interest",
				lines: (["debit", "credit"] as const).map((side, at) => ({
					fundId: fund.id,
					accountId:
						accounts.find((row) => row.code === [cash, interest][at])?.id ?? "",
					side,
					cents: 77,
				})),
			}),
		);
		const old = await read(first);
		expect(
			old.every((one) => /^Out of date: 1 entry/.test(one.outdated ?? "")),
		).toBe(true);
		const second = uid();
		await act({ action: "renew", id: second, closing: first });
		const fresh = await read(second);
		expect(fresh.every((one) => !one.outdated)).toBe(true);
		const held = (statements: typeof old) => {
			const sheet = statements.find((one) => one.report === "balance");
			return Number(sheet && amountOf(sheet, "Total assets", 2));
		};
		expect(held(fresh) - held(old)).toBe(77);
		// New figures need a new decision before owners get them.
		const rows = await db.select().from(s.closings);
		expect(rows.find((row) => row.id === second)).toMatchObject({
			approvedAt: null,
			publishedAt: null,
			reopenedAt: null,
		});
		expect(rows.find((row) => row.id === first)?.reopenedAt).not.toBeNull();
	}));

it("counts the expense entries that no vendor bill stands behind, as the ledger has them", () =>
	file(async (kit) => {
		const { db, a } = kit;
		const { accounts } = await books(kit);
		const reader = await kit.operator([
			"accounting.view",
			"vendors.view",
			"payables.view",
		]);
		const read = (request: StatementRequest) =>
			db.transaction((tx) => buildStatement(tx as Tx, reader, request));
		const id = (code: string) =>
			accounts.find((row) => row.code === code)?.id ?? "";
		const [fund] = await db
			.select()
			.from(s.funds)
			.where(eq(s.funds.code, "OP"));
		const post = (
			sourceType: string,
			sourceId: string,
			debit: string,
			credit: string,
			cents: number,
		) =>
			db.transaction((tx) =>
				postEntry(tx, a, {
					sourceType,
					sourceId,
					kind: sourceType === "manual" ? "manual" : "source",
					currency: "USD",
					accountingDate: "2026-08-10",
					reference: "Mowing",
					lines: [
						{ fundId: fund.id, accountId: id(debit), side: "debit", cents },
						{ fundId: fund.id, accountId: id(credit), side: "credit", cents },
					],
				}),
			);
		const august = { from: "2026-08-01", to: "2026-08-31" };
		// Moves a cost to another account, which spends nothing.
		await post("manual", uid(), "5100", "5000", 900);
		const quiet = await read({ report: "vendors", ...august });
		expect(quiet.lines).toEqual([]);
		expect(quiet.notes).toEqual([]);
		expect(quiet.see).toBeUndefined();
		// A bill and its payment, next to an entry without one.
		const [vendor] = await db
			.insert(s.vendors)
			.values({
				displayName: "Landscaper",
				legalName: "Landscaper Inc.",
				contacts: "",
				preferred: "",
				terms: "",
				notes: "",
				assignments: "",
			})
			.returning();
		const [bill, payment] = [uid(), uid()];
		const owed = await post("payable", bill, "5000", "2000", 4000);
		const paid = await post("payable.payment", payment, "2000", "1000", 4000);
		await db.insert(s.payables).values({
			id: bill,
			kind: "bill",
			vendorId: vendor.id,
			payee: "Landscaper",
			invoiceNumber: "77",
			description: "Mowing",
			fundId: fund.id,
			accountId: id("5000"),
			controlId: id("2000"),
			cents: 4000,
			settled: 4000,
			state: "paid",
			serviceDate: "2026-08-10",
			entryId: owed.id,
			actorId: a.userId,
		});
		const [bank] = await db
			.select()
			.from(s.bankAccounts)
			.where(eq(s.bankAccounts.accountId, id("1000")));
		await db.insert(s.payablePayments).values({
			id: payment,
			payableId: bill,
			bankId: bank.id,
			method: "check",
			cents: 4000,
			reference: "1060",
			paidOn: "2026-08-10",
			entryId: paid.id,
			actorId: a.userId,
		});
		const billed = await read({ report: "vendors", ...august });
		expect(amountOf(billed, "Landscaper")).toBe(4000);
		expect(billed.notes).toEqual([]);
		await post("bank-line", uid(), "5000", "1000", 1500);

		const undone = await db.select().from(s.journalEntries);
		/** The same number from the lines of the general ledger itself. */
		const inLedger = async (from: string, to: string, fund?: string) => {
			const { lines } = await read({ report: "ledger", from, to, fund });
			const net = new Map<string, number>();
			let spending = false;
			for (const line of lines) {
				if (line.kind === "section") spending = /^5/.test(line.label);
				if (!spending || !line.entry) continue;
				const [debit, credit] = (line.cells ?? []).slice(-3).map(Number);
				net.set(line.entry, (net.get(line.entry) ?? 0) + debit - credit);
			}
			return [...net].filter(
				([entry, cents]) =>
					cents > 0 &&
					entry !== owed.id &&
					!undone.some(
						(row) => row.reversalOf === entry && row.accountingDate <= to,
					),
			).length;
		};
		for (const [from, to, fund, count] of [
			["2026-01-01", "2026-12-31", undefined, 4],
			["2026-01-01", "2026-12-31", "OP", 3],
			["2026-01-01", "2026-12-31", "RS", 1],
			// Undone in the next year, and later in the same month.
			["2025-01-01", "2025-12-31", undefined, 1],
			["2026-02-01", "2026-02-09", undefined, 1],
			["2026-02-01", "2026-02-10", undefined, 0],
			["2026-08-01", "2026-08-31", undefined, 1],
			["2026-06-01", "2026-06-30", undefined, 0],
		] as const) {
			const { notes, see } = await read({ report: "vendors", from, to, fund });
			expect(await inLedger(from, to, fund)).toBe(count);
			expect(notes).toEqual(
				count
					? [
							count === 1
								? "1 expense entry in this period was recorded directly in the ledger."
								: `${count} expense entries in this period were recorded directly in the ledger.`,
						]
					: [],
			);
			expect(see).toEqual(
				count ? { report: "ledger", from, to, fund } : undefined,
			);
		}
		// What a processor kept has a report of its own.
		await db.insert(s.postingMappings).values({
			fundId: fund.id,
			purpose: "processorFees",
			accountId: id("5000"),
		});
		expect((await read({ report: "vendors", ...august })).notes).toEqual([]);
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
		// Vendor bills take two more, and the report names the ones that lack.
		const year = { from: "2026-01-01", to: "2026-12-31" };
		const ask = async (report: "payable" | "vendors", ...actions: string[]) => {
			const reader = await kit.operator(["accounting.view", ...actions]);
			return db.transaction((tx) =>
				buildStatement(tx as Tx, reader, { report, ...year }),
			);
		};
		for (const report of ["payable", "vendors"] as const) {
			await expect(ask(report)).rejects.toThrow(
				/needs the rights “See vendors” and “See bills to pay”/,
			);
			await expect(ask(report, "vendors.view")).rejects.toThrow(
				/needs the right “See bills to pay”/,
			);
			expect((await ask(report, "vendors.view", "payables.view")).report).toBe(
				report,
			);
		}
	}));

it("draws the charts from the statements, and for nobody without the books", () =>
	file(async (kit) => {
		const { db, a, operator } = kit;
		await books(kit);
		const reader = await operator(["accounting.view"]);
		const cell = async (request: StatementRequest, label: string) =>
			(
				await db.transaction((tx) =>
					buildStatement(tx as unknown as Tx, reader, request),
				)
			).lines.find((line) => line.label === label)?.cells?.[0];
		const range = { from: "2026-01-10", to: "2026-04-20" };
		const accounts = await db.select().from(s.ledgerAccounts);
		const [fund] = await db.select().from(s.funds);
		await db.insert(s.budgetRevisions).values({
			yearEnd: "2026-12-31",
			fundId: fund.id,
			accountId: accounts.find((row) => row.code === "5000")?.id ?? "",
			cents: 90000,
			revision: 1,
			reason: "Adopted",
			actorId: a.userId,
		});
		const charts = await readCharts(reader, range, db);
		expect(charts.months).toHaveLength(4);
		const sum = (of: "income" | "expenses") =>
			charts.months.reduce((n, month) => n + month[of], 0);
		expect(sum("income")).toBe(
			await cell({ report: "income", ...range }, "Total income"),
		);
		expect(sum("expenses")).toBe(
			await cell({ report: "income", ...range }, "Total expenses"),
		);
		expect(sum("income")).not.toBe(0);
		expect(sum("expenses")).not.toBe(0);
		for (const month of charts.months)
			expect(month.reserve).toBe(
				await cell(
					{ report: "reserve", from: month.from, to: month.to },
					"Balance at the end",
				),
			);
		// The budget is for the year, and so is what it is compared with.
		expect(
			charts.budget?.lines.find((line) => line.label.includes("5000")),
		).toMatchObject({
			budget: 90000,
			actual: await cell(
				{ report: "income", from: "2026-01-01", to: range.to },
				"5000 · Repairs",
			),
		});
		await expect(
			readCharts(await operator(["accounting.post"]), range, db),
		).rejects.toThrow(/needs the right/);
	}));
