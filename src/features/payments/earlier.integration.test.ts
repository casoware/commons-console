// Imported balances that come under the late charge rule, as a sheet says. Each
// of these tests guards money: nobody may owe more or less because of where a
// late fee is kept, and nobody may be charged twice for one month.
import { eq, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import pg from "pg";
import { expect, it } from "vitest";
import * as s from "#/db/schema";
import { env } from "#/env";
import { trackFixturePool } from "../../../scripts/stripe-fixture-pool";
import { homeAccounts } from "../billing/accounts.server";
import { authorize, balances, type Tx } from "../billing/context.server";
import { allocateReceipt } from "../billing/settlement.server";
import type { Options } from "../migration/history-model";
import { associations } from "../migration/testing";
import { buildStatement } from "../reports/statements.server";
import { applyLateCharges, changeCollections } from "./collections.server";
import { readDecisions, type SheetRow } from "./earlier";
import { convertEarlier, exportEarlier, operatorFor } from "./earlier.server";
import type { Rule } from "./model";

const association = associations(undefined, ["accounting.approve"]);
const street = (home: number) => `${home} Maple Hollow Lane`;
const roster = [
	"Address,Name,Since",
	...[1, 2, 3, 4].map((home) => `${street(home)},Owner ${home},2015-01-01`),
].join("\n");
// Shaped like an export of an earlier system: each assessment for itself, and
// the late fees of a year on an invoice of their own that names no assessment.
const due = (home: number, year: number) =>
	`${home},D${home}-${year},${year}-01-15,${year}-03-31,300.00,Assessment,D${year},,${year} dues`;
const fee = (home: number, group: string, month: string, belongs = "") =>
	`${home},F${home}-${month},${month}-01,${month}-01,10.00,Late fee,${group},${belongs},late fee ${month}`;
const charges = [
	"Home,Number,Date,Due,Amount,Type,Invoice,For invoice,Description",
	due(1, 2024),
	due(1, 2025),
	fee(1, "F2024", "2024-11"),
	fee(1, "F2024", "2024-12"),
	fee(1, "F2025", "2025-01"),
	fee(1, "F2025", "2025-04", "D2025"),
	fee(1, "F2025", "2025-05"),
	fee(1, "F2025", "2025-12", "D2024"),
	"1,L1,2025-06-01,2025-06-30,85.00,Legal cost,L2025,,Court filing",
	due(2, 2025),
	"2,F2,2025-04-01,2025-04-01,25.00,Late fee,F2025,,2025",
	due(3, 2025),
	due(4, 2025),
]
	.join("\n")
	.replace(/^(\d),/gm, (_, home) => `${street(Number(home))},`);
const fixed = (otherwise: string) => ({
	parts: [],
	join: " " as const,
	otherwise,
});
const rule: Rule = {
	from: "2024-01-01",
	note: "Board resolution",
	grace: 10,
	flat: 1000,
	bps: null,
	base: "outstanding",
	monthly: true,
	repeatDays: null,
	cap: 4500,
	imported: false,
	accountId: null,
	reminder: null,
	escalate: null,
};

/** Imports the charges, and then lets it be 5 December 2025. */
async function earlier(
	work: (kit: Awaited<ReturnType<typeof prepare>>) => Promise<void>,
) {
	await association(async (kit) => {
		const url = new URL(env.DATABASE_URL);
		url.pathname = `/${(await kit.pool.query("select current_database() as name")).rows[0].name}`;
		// One connection, which has the clock of this test.
		const pool = new pg.Pool({
			connectionString: url.href,
			max: 1,
			options: "-c search_path=clock,pg_catalog,public",
		});
		const end = trackFixturePool(pool);
		try {
			await work(await prepare(kit, pool));
		} finally {
			await end();
		}
	});
}
type Kit = Parameters<Parameters<typeof association>[0]>[0];
/** Adds the homes, and what imports these charges. */
async function importOf(kit: Kit, sheet: string): Promise<Options> {
	await kit.addRoster(roster, {
		sheet: 0,
		header: 0,
		end: 5,
		sequence: { prefix: "", start: 1 },
		mapping: { street: 0, name: 1, starts: 2 },
	});
	return {
		sourceId: await kit.stage(sheet),
		agreement: "Board minutes",
		strategy: "full",
		cutover: "2025-12-04",
		plan: {
			type: "records",
			sheet: 0,
			header: 0,
			billed: true,
			mapping: {
				category: fixed("invoice"),
				street: 0,
				id: 1,
				date: 2,
				due: 3,
				amount: 4,
				charge: 5,
				invoice: 6,
				belongs: 7,
				label: 8,
				fund: fixed("OP"),
				credit: fixed("4000"),
				lateAccount: fixed("4100"),
				legalAccount: fixed("4200"),
			},
		},
	};
}
async function prepare(kit: Kit, pool: pg.Pool) {
	const { fund, id } = await kit.chart();
	await kit.db.insert(s.fiscalPeriods).values(
		[2024, 2026].map((year) => ({
			startsOn: `${year}-01-01`,
			endsOn: `${year}-12-31`,
			yearEnd: `${year}-12-31`,
		})),
	);
	const batch = await kit.apply(await importOf(kit, charges));
	await pool.query("create schema clock");
	const noon = (day: string) =>
		pool.query(
			`create or replace function clock.statement_timestamp() returns timestamptz language sql stable as $$ select '${day}T17:00:00Z'::timestamptz $$`,
		);
	await noon("2025-12-05");
	// The rights were given today, which is after the day of the test.
	await pool.query("update access_grant set starts_at='epoch'");
	const db = drizzle(pool, { schema: s });
	const [{ email }] = await db
		.select({ email: s.user.email })
		.from(s.user)
		.where(eq(s.user.id, kit.a.userId));
	await changeCollections(
		kit.a,
		{
			action: "rule",
			scope: "association",
			reason: "",
			rule: { ...rule, accountId: id("4100") },
		},
		db as never,
	);
	const { rows: named } = await pool.query<{ id: string; reference: string }>(
		"select record_id as id, reference from record_reference",
	);
	const ref = (record: string) =>
		named.find((row) => row.id === record)?.reference ?? "";
	const read = <T>(work: (tx: Tx) => Promise<T>) =>
		db.transaction((tx) => work(tx as Tx));
	const allowed = authorize(kit.a, "view");
	const bills = () => read((tx) => balances(tx, allowed));
	const { rows: homes } = await pool.query<{ id: string; street: string }>(
		"select id, street_address as street from property order by 2",
	);
	const first = await bills();
	/** The reference of an imported invoice, by home and what its first line says. */
	const bill = (home: number, text: string) => {
		const row = first.find(
			(one) =>
				one.propertyId === homes[home - 1].id &&
				one.items[0].description.includes(text),
		);
		if (!row) throw new Error(`No ${text}`);
		return { id: row.id, ref: ref(row.id), payerId: row.payerId };
	};
	/** What each home owes, by the invoices, by the statement and by the ledger. */
	const owed = async () => {
		const { accounts } = await read((tx) => homeAccounts(tx, allowed));
		const { rows } = await pool.query<{ id: string; cents: number }>(
			"select property_id as id, sum(case side when 'debit' then cents else -cents end)::int as cents from journal_line where purpose='receivables' group by 1",
		);
		const all = await bills();
		return homes.map(({ id }) => {
			const cents = all
				.filter((row) => row.propertyId === id)
				.reduce((sum, row) => sum + row.remaining, 0);
			expect([
				accounts.find((row) => row.propertyId === id)?.balance,
				rows.find((row) => row.id === id)?.cents,
			]).toEqual([cents, cents]);
			return cents;
		});
	};
	/** What each account of the ledger holds. */
	const ledger = async () =>
		Object.fromEntries(
			(
				await pool.query<{ code: string; cents: number }>(
					"select a.code, sum(case l.side when 'debit' then l.cents else -l.cents end)::int as cents from journal_line l join ledger_account a on a.id=l.account_id group by 1 order by 1",
				)
			).rows.map((row) => [row.code, row.cents]),
		);
	const report = (day: string) =>
		read((tx) =>
			buildStatement(tx, kit.a, { report: "receivable", from: day, to: day }),
		);
	const actor = await operatorFor(db, email);
	const sheet = () => exportEarlier(actor, db);
	const convert = async (rows: Partial<SheetRow>[], dryRun = false) => {
		const { decisions, problems } = readDecisions(rows as SheetRow[]);
		if (problems.length) return { problems, results: [], applied: false };
		return convertEarlier(actor, decisions, dryRun, db);
	};
	/** The sheet as the association completed it. */
	const completed = async (only = [1, 2, 3, 4]) => {
		const wanted = new Set(only.map((home) => ref(homes[home - 1].id)));
		const rows = (await sheet()).filter((row) => wanted.has(row.home));
		return rows.map((row) => ({
			...row,
			...(row.type === "home"
				? row.home === ref(homes[2].id)
					? { rule: "no", hold: "Payment plan of the board" }
					: { rule: "yes" }
				: row.type === "fee" && row.month === "2025-05"
					? { into: bill(1, "2025 dues").ref }
					: row.type === "fee" && !row.month
						? { month: "2025-04", into: bill(2, "2025 dues").ref }
						: {}),
		}));
	};
	/** A check for the oldest charges of one invoice. */
	const pay = (home: number, invoice: string, amount: number) =>
		read((tx) =>
			allocateReceipt(tx, kit.a, {
				id: crypto.randomUUID(),
				kind: "check",
				payerId: bill(home, "2025").payerId,
				propertyId: homes[home - 1].id,
				fundId: fund.id,
				invoiceIds: [invoice],
				amount,
				receivedOn: "2025-12-05",
				reference: `Check ${home}`,
			}),
		);
	const lines = async (invoice: string) =>
		(await bills())
			.find((row) => row.id === invoice)
			?.charges.filter((one) => !one.removalId)
			.map((one) => [one.month ?? one.day, one.cents, one.remaining]);
	return {
		...kit,
		batch,
		db,
		email,
		noon,
		homes,
		ref,
		bill,
		bills,
		owed,
		ledger,
		report,
		sheet,
		convert,
		completed,
		pay,
		lines,
		apply: () => applyLateCharges(undefined, db as never),
		remove: (id: string) =>
			changeCollections(
				kit.a,
				{ action: "remove", id, cause: "board", paid: 0 },
				db as never,
			),
	};
}

it("exports what is open, and says where a late fee belongs only if it is certain", async () => {
	await earlier(async ({ sheet, pay, bill, homes, ref }) => {
		await pay(4, bill(4, "2025 dues").id, 30000);
		const rows = await sheet();
		// The home that owes nothing is not in it.
		expect(
			rows
				.filter((row) => row.type === "home")
				.map((row) => [row.home, row.open]),
		).toEqual([
			[ref(homes[0].id), "745.00"],
			[ref(homes[1].id), "325.00"],
			[ref(homes[2].id), "300.00"],
		]);
		const [older, newer] = [bill(1, "2024 dues").ref, bill(1, "2025 dues").ref];
		expect(
			rows
				.filter((row) => row.type === "fee")
				.map((row) => [row.month, row.line, row.amount, row.into, row.note]),
		).toEqual([
			["2024-11", "1", "10.00", older, ""],
			["2024-12", "2", "10.00", older, ""],
			["2025-01", "1", "10.00", older, ""],
			// The import named these two.
			["2025-04", "2", "10.00", newer, ""],
			["2025-05", "3", "10.00", "", `Choose: ${older} ${newer}`],
			["2025-12", "4", "10.00", older, ""],
			["", "1", "25.00", "", ""],
		]);
		expect(
			rows.filter((row) => row.type === "other").map((row) => row.amount),
		).toEqual(["85.00"]);
	});
});

it("moves each late fee to its assessment to the cent", async () => {
	await earlier(async (kit) => {
		const { bill, convert, completed, lines, owed, ledger } = kit;
		const [older, newer, other] = [
			bill(1, "2024 dues"),
			bill(1, "2025 dues"),
			bill(2, "2025 dues"),
		];
		// Half a payment on the old invoice goes along, to the fees that it paid.
		await kit.pay(1, bill(1, "late fee 2025-01").id, 2500);
		const before = [await owed(), await ledger()];
		expect(before[0]).toEqual([72000, 32500, 30000, 30000]);
		const yesterday = await kit.report("2025-12-04");
		const sheet = await completed([1, 2]);
		const { problems, results, applied } = await convert(sheet);
		expect([problems, applied]).toEqual([[], true]);
		expect(
			results.map((row) => [row.state, row.carried, row.merged, row.next]),
		).toEqual([
			["changed", 6, 2, "2025-12-11"],
			["changed", 1, 1, "2025-12-11"],
		]);
		expect([await owed(), await ledger()]).toEqual(before);
		expect(await kit.report("2025-12-04")).toEqual(yesterday);
		expect(await lines(older.id)).toEqual([
			["2024-11", 1000, 1000],
			["2024-12", 1000, 1000],
			["2025-01", 1000, 0],
			["2025-12", 1000, 1000],
		]);
		expect(await lines(newer.id)).toEqual([
			["2025-04", 1000, 0],
			["2025-05", 1000, 500],
		]);
		expect(await lines(other.id)).toEqual([["2025-04", 2500, 2500]]);
	});
});

it("never charges a carried month again, and counts it toward the most", async () => {
	await earlier(async (kit) => {
		const { bill, lines, noon, apply } = kit;
		const [older, newer] = [bill(1, "2024 dues").id, bill(1, "2025 dues").id];
		const sheet = await kit.completed([1]);
		expect((await kit.convert(sheet)).problems).toEqual([]);
		const books = await kit.ledger();
		expect(await kit.convert(sheet)).toMatchObject({
			problems: [],
			results: [{ state: "done" }],
		});
		expect(await kit.ledger()).toEqual(books);
		// The import can no longer be undone under it.
		await expect(
			kit.act({ kind: "undo", id: kit.batch, reason: "Wrong sheet" }),
		).rejects.toThrow("came under the late charge rule");
		const nothing = { charged: 0, removed: 0, failed: 0 };
		expect(await apply()).toEqual(nothing);
		// The older one has its late fee for December. Nothing else is under the rule.
		await noon("2025-12-20");
		expect(await apply()).toEqual({ ...nothing, charged: 1 });
		expect((await lines(older))?.length).toBe(4);
		expect((await lines(newer))?.at(-1)).toEqual(["2025-12-20", 1000, 1000]);
		// Four of 10.00 were carried over, and the rule allows 45.00 in all.
		await noon("2026-02-20");
		expect(await apply()).toEqual({ ...nothing, charged: 3 });
		expect((await lines(older))?.at(-1)).toEqual(["2026-02-20", 500, 500]);
		expect(await kit.owed()).toEqual([77500, 32500, 30000, 30000]);
		// A person can still take one back. It is dated after its own entry.
		const carried = (await kit.bills())
			.find((row) => row.id === older)
			?.charges.find((one) => one.month === "2024-11");
		await kit.remove(carried?.id ?? "");
		expect(await kit.owed()).toEqual([76500, 32500, 30000, 30000]);
	});
});

it("adds the months that the sheet lists, at the amount of the rule", async () => {
	await earlier(
		async ({ bill, convert, completed, lines, owed, ledger, apply, noon }) => {
			const { id, ref } = bill(2, "2025 dues");
			const start = await ledger();
			const rows = [
				...(await completed([2])).map((row) =>
					row.type === "home" ? { ...row, hold: "Payment plan" } : row,
				),
				{ type: "catchup", invoice: ref, month: "2025-11" },
				{ type: "catchup", invoice: ref, month: "2025-10" },
			];
			const { results, problems } = await convert(rows);
			expect(problems).toEqual([]);
			expect(results[0]).toMatchObject({
				before: 32500,
				after: 34500,
				caughtUp: 2,
				caughtUpCents: 2000,
			});
			expect(await owed()).toEqual([74500, 34500, 30000, 30000]);
			expect(await ledger()).toEqual({
				...start,
				"1100": start["1100"] + 2000,
				"4100": start["4100"] - 2000,
			});
			expect(await lines(id)).toEqual([
				["2025-04", 2500, 2500],
				["2025-10", 1000, 1000],
				["2025-11", 1000, 1000],
			]);
			// The daily run neither repeats them nor takes them back, and adds none
			// while the home is on hold.
			await noon("2025-12-20");
			expect(await apply()).toEqual({ charged: 0, removed: 0, failed: 0 });
		},
	);
});

it("changes nothing on a dry run", async () => {
	await earlier(async (kit) => {
		const { convert, completed } = kit;
		const state = async () => [
			await kit.census(),
			await kit.bills(),
			await kit.ledger(),
		];
		const before = await state();
		const rehearsed = await convert(await completed([1, 3]), true);
		expect(rehearsed).toMatchObject({ problems: [], applied: false });
		expect(rehearsed.results.map((row) => row.carried)).toEqual([6, 0]);
		expect(rehearsed.results.map((row) => row.state)).toEqual([
			"changed",
			"held",
		]);
		expect(await state()).toEqual(before);
	});
});

it("changes nothing for anybody if one row is wrong", async () => {
	await earlier(async (kit) => {
		const { bill, convert, completed } = kit;
		const before = await kit.census();
		const [older, newer, paid] = [
			bill(1, "2024 dues").ref,
			bill(1, "2025 dues").ref,
			bill(4, "2025 dues").ref,
		];
		const fees = bill(1, "late fee 2025-01").ref;
		const good = await completed([1]);
		const edit = (
			month: string,
			values: Partial<SheetRow>,
		): Partial<SheetRow>[] =>
			good.map((row) =>
				row.type === "fee" && row.month === month ? { ...row, ...values } : row,
			);
		const cases: [Partial<SheetRow>[], RegExp][] = [
			[edit("2025-05", { into: "INV-ZZZZZ" }), /there is no invoice INV-ZZZZZ/],
			[[...good, { type: "fee", invoice: "INV-ZZZZZ" }], /there is no invoice/],
			[
				[...good, { type: "home", home: "HOME-ZZZZZ", rule: "yes" }],
				/there is no home HOME-ZZZZZ/,
			],
			// One late fee for two invoices.
			[
				[
					...good,
					{
						type: "fee",
						invoice: fees,
						line: "3",
						month: "2025-05",
						into: older,
					},
				],
				/repeats row/,
			],
			[edit("2025-05", { into: "" }), /say which invoice/],
			[edit("2025-05", { into: paid }), /is not among the assessments/],
			[edit("2025-05", { into: newer, month: "2025-02" }), /was not late in/],
			[
				good.filter((row) => row.month !== "2025-05"),
				/has 4 lines, and the sheet names 3/,
			],
			[
				[...good, { type: "assessment", invoice: fees }],
				/is itself an invoice for late fees/,
			],
			[
				[...good, { type: "catchup", invoice: newer, month: "2025-05" }],
				/has the late fee for 2025-05 already/,
			],
			[
				[...good, { type: "catchup", invoice: newer, month: "2025-02" }],
				/asks for no late charge/,
			],
		];
		for (const [rows, message] of cases) {
			const result = await convert(rows);
			expect(result.applied).toBe(false);
			expect(result.problems.join("\n")).toMatch(message);
		}
		expect(await kit.census()).toEqual(before);
	});
});

it("runs only in the name of somebody who may post, correct and approve", async () => {
	await earlier(async ({ db, email }) => {
		await expect(operatorFor(db, "nobody@example.test")).rejects.toThrow(
			"No account has that email address.",
		);
		await operatorFor(db, email.toUpperCase());
		await db
			.update(s.accessGrants)
			.set({ revokedAt: sql`'2025-12-01'` })
			.where(eq(s.accessGrants.action, "accounting.approve"));
		await expect(operatorFor(db, email)).rejects.toThrow("needs the rights");
	});
});

// The fee would else end up with the wrong assessment, or silently with none.
it("warns at the import when a late fee names an invoice that the home lacks", async () => {
	await association(async (kit) => {
		await kit.chart();
		await kit.db.insert(s.fiscalPeriods).values({
			startsOn: "2024-01-01",
			endsOn: "2024-12-31",
			yearEnd: "2024-12-31",
		});
		const { blockers, warnings } = await kit.rehearse(
			await importOf(kit, charges.replace("F2025,D2024", "F2025,D2023")),
		);
		expect(blockers).toEqual([]);
		expect(warnings).toEqual([
			expect.stringContaining(
				"Late fees for an invoice that this home does not have: row 9.",
			),
		]);
	});
});
