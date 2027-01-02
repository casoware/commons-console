import { eq } from "drizzle-orm";
import { expect, it } from "vitest";
import * as schema from "#/db/schema";
import { formatAmount } from "../accounting/journal";
import type { Options } from "./history-model";
import type { Layout } from "./input";
import { balancesAt } from "./opening.server";
import { associations } from "./testing";

const association = associations();
type Kit = Parameters<Parameters<typeof association>[0]>[0];
type Records = Extract<Options["plan"], { type: "records" }>;

const members = `Address,Name,Since
12 Oak Drive,Ada Birch,2019-03-14
14 Oak Drive,Cal Cedar,2020-12-31
18 Oak Drive,Dana Elm,2021-01-02
`;
const roster: Layout = {
	sheet: 0,
	header: 0,
	end: 4,
	sequence: { prefix: "", start: 1 },
	mapping: { street: 0, name: 1, starts: 2 },
};
const fixed = (otherwise: string) => ({
	parts: [],
	join: " " as const,
	otherwise,
});
const basis = {
	agreement: "Board minutes",
	strategy: "full",
	cutover: "2025-12-31",
} as const;
const sheet = { type: "records", sheet: 0, header: 0 } as const;
// Two payouts of a card processor, each less than the payments it covers.
const ledger = `Date,ID,Amount,Description,Late
2025-01-10,PO-1,388.10,Payout,
2025-02-12,PO-2,212.97,Payout,20.00
2025-03-01,CK-1,50.00,Check,
`;
const charges = `Home,Number,Date,Due,Billed,Late
12 Oak Drive,1,2025-01-01,2025-01-31,200.00,
14 Oak Drive,2,2025-01-01,2025-01-31,200.00,
18 Oak Drive,3,2025-01-01,2025-01-31,220.00,20.00
`;
const payments = `ID,Paid,Home,Amount,Fee,Payout
P-1,2025-01-08,12 Oak Drive,200.00,5.95,PO-1
P-2,2025-01-08,14 Oak Drive,200.00,5.95,PO-1
P-3,2025-02-10,18 Oak Drive,220.00,7.03,PO-2
`;
const moves = (sourceId: string, more: Records["mapping"] = {}): Options => ({
	...basis,
	sourceId,
	plan: {
		...sheet,
		mapping: {
			category: fixed("bank"),
			date: 0,
			id: 1,
			bank: fixed("1000"),
			contra: fixed("4000"),
			amount: 2,
			label: 3,
			fund: fixed("OP"),
			late: 4,
			lateAccount: fixed("4100"),
			...more,
		},
	},
});
const bills = (sourceId: string): Options => ({
	...basis,
	sourceId,
	plan: {
		...sheet,
		billed: true,
		mapping: {
			category: fixed("invoice"),
			street: 0,
			id: 1,
			date: 2,
			due: 3,
			amount: 4,
			late: 5,
			fund: fixed("OP"),
			credit: fixed("4000"),
			lateAccount: fixed("4100"),
		},
	},
});
const receipts = (
	sourceId: string,
	mapping: Records["mapping"] = {},
	more: Partial<Records> = {},
): Options => ({
	...basis,
	sourceId,
	plan: {
		...sheet,
		payments: "ledger",
		...more,
		mapping: {
			category: fixed("payment"),
			id: 0,
			date: 1,
			street: 2,
			amount: 3,
			...mapping,
		},
	},
});

async function books(kit: Kit, mapped = true) {
	const { db, a, pool } = kit;
	await kit.addRoster(members, roster);
	const chart = await kit.chart();
	await db.insert(schema.bankAccounts).values({
		accountId: chart.id("1000"),
		kind: "checking",
		actorId: a.userId,
	});
	const [expense] = await db
		.insert(schema.ledgerAccounts)
		.values({ code: "5900", kind: "expense", name: "Card processing" })
		.returning();
	const map = () =>
		db.insert(schema.postingMappings).values({
			fundId: chart.fund.id,
			accountId: expense.id,
			purpose: "processorFees",
		});
	if (mapped) await map();
	const net = async () =>
		Object.fromEntries(
			(
				await pool.query<{ k: string; net: string }>(
					"select account_code k, sum(case side when 'debit' then cents else -cents end)::text net from journal_line group by 1 having sum(case side when 'debit' then cents else -cents end)<>0",
				)
			).rows.map((r) => [r.k, Number(r.net)]),
		);
	// Each payout: what reached the bank, and the fees recorded for it.
	const payouts = async () =>
		(
			await pool.query(
				`select a.external id, l.cents::int net, sum(f.cents)::int fee from processor_fee f
 join journal_line l on l.id=f.line_id join archive_record a on a.entry_id=l.entry_id and a.category='bank'
 where not exists(select 1 from journal_entry r where r.reversal_of=f.entry_id) group by 1,2 order by 1`,
			)
		).rows;
	const journal = async () =>
		(
			await pool.query(
				"select l.*, e.fingerprint from journal_line l join journal_entry e on e.id=l.entry_id order by l.id",
			)
		).rows;
	return { ...chart, map, net, payouts, journal };
}
// What the books say once the fees are in: the bank as the bank has it, income
// as billed, and the fee as an expense.
const complete = {
	"1000": 65107,
	"4000": -60000 - 5000,
	"4100": -2000,
	"5900": 1893,
};
const paidOuts = [
	{ id: "PO-1", net: 38810, fee: 1190 },
	{ id: "PO-2", net: 21297, fee: 703 },
];

it("ties gross payments to net payouts and posts the fee in the same entry", async () => {
	await association(async (kit) => {
		const { net, payouts, map } = await books(kit, false);
		await kit.apply(moves(await kit.stage(ledger)));
		await kit.apply(bills(await kit.stage(charges)));
		const source = await kit.stage(payments);

		// Without the fee, the payments are more than the payout.
		const gross = await kit.rehearse(receipts(source, { deposit: 5 }));
		expect(gross.blockers.join()).toContain(
			`exceed its ${formatAmount(38810)} by ${formatAmount(1190)}`,
		);
		// The expense account is the installation's choice.
		const options = receipts(source, { deposit: 5 }, { fees: "difference" });
		expect((await kit.rehearse(options)).blockers).toEqual([
			"Map processor fees for fund OP to an expense account in Accounting, under Automatic posting.",
		]);
		await map();

		const trial = await kit.rehearse(options);
		expect(trial.blockers).toEqual([]);
		expect(trial.totals).toMatchObject({ fees: "1893", applied: "62000" });
		expect(trial.warnings).toEqual([
			expect.stringContaining("processing fee of 2 deposits, $18.93 in all"),
		]);
		await kit.apply(options, true);
		expect(await net()).toEqual(complete);
		expect(await payouts()).toEqual(paidOuts);
		expect(await kit.imbalance()).toEqual([]);
		// One entry for each payment holds the charge, the fee and the accounts of
		// the payout, which keep their split.
		const { rows } = await kit.pool.query(
			"select l.account_code code, l.side, l.cents::int from archive_record a join journal_line l on l.entry_id=a.entry_id where a.external='P-3' order by 1",
		);
		expect(rows).toEqual([
			{ code: "1100", side: "credit", cents: 22000 },
			{ code: "4000", side: "debit", cents: 19297 },
			{ code: "4100", side: "debit", cents: 2000 },
			{ code: "5900", side: "debit", cents: 703 },
		]);
	});
});

it("takes the fee a file states, with the payout named or found", async () => {
	await association(async (kit) => {
		const { net, payouts } = await books(kit);
		await kit.apply(moves(await kit.stage(ledger)));
		const billed = await kit.stage(charges);
		await kit.apply(bills(billed));
		const source = await kit.stage(payments);
		for (const mapping of [{ deposit: 5, fee: 4 }, { fee: 4 }]) {
			const id = await kit.apply(receipts(source, mapping));
			expect(await net()).toEqual(complete);
			expect(await payouts()).toEqual(paidOuts);
			// The same sheet again is no proposal: it says that it is applied.
			expect(await kit.rehearse(receipts(source, mapping))).toMatchObject({
				id,
				applied: { financial: true, kept: null },
			});
			expect((await kit.rehearse(bills(billed))).applied?.kept).toContain(
				"undo the later batches first",
			);
			await kit.act({ kind: "undo", id, reason: "Another way" });
			expect(await payouts()).toEqual([]);
			expect(await kit.imbalance()).toEqual([]);
		}

		// A payout whose payments are not all there is named.
		const part = await kit.rehearse(
			receipts(await kit.stage(payments.replace(/^P-2.*\n/m, ""), "part.csv"), {
				deposit: 5,
				fee: 4,
			}),
		);
		expect(part.warnings.join()).toContain(
			"1 deposit does not tie. The payments of this file come to less than the bank received: PO-1 of 2025-01-10, Payout: $194.05 of $388.10.",
		);
	});
});

it("reads the fee from the ledger row itself", async () => {
	await association(async (kit) => {
		const { net, payouts } = await books(kit);
		const source = await kit.stage(
			ledger
				.replace("Late", "Late,Fee")
				.replace("Payout,\n", "Payout,,11.90\n")
				.replace("20.00\n", "20.00,-7.03\n"),
		);
		const trial = await kit.rehearse(moves(source, { fee: 5 }));
		expect(trial.blockers).toEqual([]);
		expect(trial.totals).toMatchObject({
			inflow: "65107",
			fees: "1893",
			debits: "67000",
		});
		await kit.apply(moves(source, { fee: 5 }));
		expect(await net()).toEqual({
			"1000": 65107,
			"4000": -65000,
			"4100": -2000,
			"5900": 1893,
		});
		await kit.apply(bills(await kit.stage(charges)));
		// The payments may state the fee again. It is counted once.
		await kit.apply(
			receipts(await kit.stage(payments), { deposit: 5, fee: 4 }),
		);
		expect(await net()).toEqual(complete);
		expect(await payouts()).toEqual(paidOuts);
		expect(await kit.imbalance()).toEqual([]);
	});
});

it("adds fees to payments that are already imported, without changing a posting", async () => {
	await association(async (kit) => {
		const { db, a } = kit;
		const { net, payouts, journal, id } = await books(kit);
		await kit.apply(moves(await kit.stage(ledger)));
		await kit.apply(bills(await kit.stage(charges)));
		const source = await kit.stage(payments);
		// As an installation had to do it before: no payout matches, so the
		// operator names the account.
		await kit.apply(receipts(source, { contra: fixed("4000") }), true);
		const understated = await net();
		expect(understated).toEqual({
			"1000": 65107,
			"4000": -61107,
			"4100": -4000,
		});
		const balances = (await balancesAt(db, a, basis.cutover)).filter((r) =>
			["asset", "liability"].includes(r.kind),
		);
		await kit.act({
			kind: "declare",
			strategy: "full",
			cutover: basis.cutover,
			agreement: "Board minutes",
			lines: balances.map((r) => ({
				fund: r.fund,
				account: r.account,
				cents: r.cents,
				...(r.account === "1000" ? { asOf: basis.cutover } : {}),
			})),
		});

		const before = await journal();
		// What homes still owe stays too, so nobody becomes past due by a fee.
		const paid = await db.select().from(schema.allocations);
		expect(paid.length).toBeGreaterThan(0);
		const later = (fee: boolean): Options => ({
			sourceId: source,
			agreement: "Treasurer",
			plan: {
				type: "fees",
				sheet: 0,
				header: 0,
				mapping: { id: 0, deposit: 5, ...(fee ? { fee: 4 } : {}) },
			},
		});
		const trial = await kit.rehearse(later(false));
		expect(trial.blockers).toEqual([]);
		expect(trial.totals).toMatchObject({ rows: 3, fees: "1893" });
		const batch = await kit.apply(later(false), true);
		expect(await net()).toEqual(complete);
		expect(await payouts()).toEqual(paidOuts);
		expect(await kit.imbalance()).toEqual([]);
		// Every line that was there is there unchanged, and one entry came for
		// each payout.
		const after = await journal();
		const old = new Set(before.map((line) => line.id));
		expect(after.filter((line) => old.has(line.id))).toEqual(before);
		expect(await db.select().from(schema.allocations)).toEqual(paid);
		expect(
			new Set(
				after.filter((line) => !old.has(line.id)).map((line) => line.entry_id),
			).size,
		).toBe(2);

		// Again, the same way and another way: nothing is left to record.
		expect(await kit.apply(later(false), true)).toBe(batch);
		const again = await kit.rehearse(later(true));
		expect(again.totals).toMatchObject({ rows: 0, skipped: 3 });
		expect(again.blockers).toEqual([
			"There is no fee to record. Every row is left out.",
		]);
		expect(await journal()).toEqual(after);
		await expect(
			db.update(schema.processorFees).set({ cents: 1 }),
		).rejects.toThrow();

		await kit.act({ kind: "undo", id: batch, reason: "Wrong file" });
		expect(await net()).toEqual(understated);
		const [payment] = await db
			.select()
			.from(schema.archiveRecords)
			.where(eq(schema.archiveRecords.external, "P-1"));
		expect(payment).toMatchObject({ ledgerId: null, feeCents: null });
		await kit.apply(later(true));
		expect(await net()).toEqual(complete);
		expect(await payouts()).toEqual(paidOuts);

		const viewer = await kit.operator([
			"migration.manage",
			"accounting.view",
			"accounting.post",
		]);
		await expect(
			kit.act({ kind: "rehearse", options: later(true) }, viewer),
		).rejects.toThrow();
		expect(id("1000")).toBeTruthy();
	});
});
