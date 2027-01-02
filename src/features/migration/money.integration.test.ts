import { randomUUID } from "node:crypto";
import { eq, isNull } from "drizzle-orm";
import { expect, it } from "vitest";
import * as schema from "#/db/schema";
import { can } from "../access/access-sql.server";
import { matchWaiting } from "../accounting/matching.server";
import { changeLine } from "../accounting/statement-lines.server";
import { lockBilling } from "../billing/context.server";
import { assignPayments } from "../billing/imported.server";
import { propertyMoney } from "../billing/property-money.server";
import {
	homeInvoice,
	importedPayments,
	ownImported,
} from "../billing/read.server";
import type { Settlement } from "../reports/model";
import {
	completeSettlement,
	completeStatement,
	previewSettlement,
	previewStatement,
	reopenStatement,
} from "../reports/reconciliation.server";
import { buildReport } from "../reports/reports.server";
import { archiveData } from "./history.server";
import type { Options } from "./history-model";
import type { Layout } from "./input";
import { associations } from "./testing";

const association = associations();

const fixed = (otherwise: string) => ({
	parts: [],
	join: " " as const,
	otherwise,
});
const words = (column: number, values: Record<string, string>) => ({
	parts: [{ column }],
	join: " " as const,
	values,
});
const members = `Address,Name,Since,Kind
12 Oak Drive,Ada Birch,2019-03-14,Person
14 Oak Drive,Cedar Family Trust,2020-12-31,Trust
18 Oak Drive,Dana Elm,2021-01-02,Person
`;
const roster: Layout = {
	sheet: 0,
	header: 0,
	end: 4,
	sequence: { prefix: "", start: 1 },
	mapping: { street: 0, name: 1, starts: 2, kind: 3 },
};
// The bank activity of the earlier system: a sign, a category, no ID and no
// account codes.
const ledger = `Date,Account,Category,Amount,Description
2024-01-15,Checking,Dues,$600.00,Deposit
2024-02-01,Checking,Mowing,($150.00),Green Lawn
2024-03-05,Checking,Dues,$50.00,Deposit
2024-04-01,Checking,Transfer,-100.00,To savings
2024-04-01,Savings,Transfer,100.00,From checking
2025-01-20,Checking,Dues,$200.00,Deposit
2025-02-01,Checking,Mowing,($160.00),Green Lawn
`;
// One row for each line of an invoice, with what was billed and what is open.
const charges = `Home,Year,Type,Charged,Due,Billed,Open
12 Oak Drive,2024,Dues,2024-01-01,2024-01-31,200.00,0.00
14 Oak Drive,2024,Dues,2024-01-01,2024-01-31,200.00,0.00
18 Oak Drive,2024,Dues,2024-01-01,2024-01-31,200.00,0.00
18 Oak Drive,2024,Late fee,2024-02-15,2024-02-15,20.00,0.00
18 Oak Drive,2024,Attorney,2024-02-20,2024-03-20,30.00,0.00
12 Oak Drive,2025,Dues,2025-01-01,2025-01-31,200.00,0.00
14 Oak Drive,2025,Dues,2025-01-01,2025-01-31,200.00,200.00
18 Oak Drive,2025,Dues,2025-01-01,2025-01-31,200.00,200.00
`;
const payments = `Paid,Home,Amount,For,Payer
2024-01-12,12 Oak Drive,200.00,2024,Ada Birch
2024-01-12,14 Oak Drive,200.00,2024,
2024-01-12,18 Oak Drive,200.00,2024,Dana Elm
2024-03-04,18 Oak Drive,50.00,2024,
2025-01-18,12 Oak Drive,200.00,2025,Gus Hazel
2025-05-01,14 Oak Drive,75.00,,
`;
const basis = {
	agreement: "Board minutes",
	strategy: "full",
	cutover: "2025-12-31",
} as const;
const sheet = { type: "records", sheet: 0, header: 0 } as const;
const moves = (sourceId: string): Options => ({
	...basis,
	sourceId,
	plan: {
		...sheet,
		mapping: {
			category: fixed("bank"),
			date: 0,
			bank: words(1, { checking: "1000", savings: "1010" }),
			contra: words(2, { dues: "4000", mowing: "5000", transfer: "1900" }),
			amount: 3,
			label: 4,
			fund: fixed("OP"),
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
			invoice: 1,
			charge: words(2, { dues: "assessment", attorney: "legal" }),
			date: 3,
			due: 4,
			amount: 5,
			open: 6,
			label: 2,
			fund: fixed("OP"),
			credit: fixed("4000"),
			lateAccount: fixed("4100"),
			legalAccount: fixed("4200"),
		},
	},
});
const receipts = (sourceId: string): Options => ({
	...basis,
	sourceId,
	plan: {
		...sheet,
		payments: "ledger",
		mapping: {
			category: fixed("payment"),
			date: 0,
			street: 1,
			amount: 2,
			invoice: 3,
			payer: 4,
		},
	},
});
type Kit = Parameters<Parameters<typeof association>[0]>[0];

async function books(kit: Kit) {
	const { db, a } = kit;
	const chart = await kit.chart();
	const more = await db
		.insert(schema.ledgerAccounts)
		.values([
			{ code: "1010", kind: "asset", name: "Savings" },
			{ code: "1900", kind: "asset", name: "Transfers between accounts" },
			{ code: "5000", kind: "expense", name: "Grounds" },
		])
		.returning();
	await db.insert(schema.fiscalPeriods).values({
		startsOn: "2024-01-01",
		endsOn: "2024-12-31",
		yearEnd: "2024-12-31",
	});
	const id = (code: string) =>
		more.find((r) => r.code === code)?.id ?? chart.id(code);
	const registers = await db
		.insert(schema.bankAccounts)
		.values(
			(["1000", "1010"] as const).map((code) => ({
				accountId: id(code),
				kind: code === "1000" ? ("checking" as const) : ("savings" as const),
				actorId: a.userId,
			})),
		)
		.returning();
	const register = (code: string) =>
		registers.find((r) => r.accountId === id(code))?.id ?? "";
	const net = async (by: "account_code" | "property_id", where = "true") =>
		Object.fromEntries(
			(
				await kit.pool.query<{ k: string; net: string }>(
					`select ${by} k, sum(case side when 'debit' then cents else -cents end)::text net from journal_line where ${where} group by 1 having sum(case side when 'debit' then cents else -cents end)<>0`,
				)
			).rows.map((r) => [r.k, Number(r.net)]),
		);
	const owed = async () => {
		const homes = await db.select().from(schema.properties);
		const sums = await net("property_id", "account_code='1100'");
		return Object.fromEntries(
			homes.map((h) => [h.streetAddress, sums[h.id] ?? 0]),
		);
	};
	return { ...chart, id, register, net, owed };
}

it("loads full history so that cash, receivables and funds equal the earlier system", async () => {
	await association(async (kit) => {
		const { db, a, apply, act, rehearse } = kit;
		await kit.addRoster(members, roster);
		const { register, net, owed } = await books(kit);
		const load = {
			moves: moves(await kit.stage(ledger)),
			bills: bills(await kit.stage(charges)),
			receipts: receipts(await kit.stage(payments)),
		};
		const undo = (id: string) =>
			act({ kind: "undo", id, reason: "Loaded again" });

		// Payments wait for the ledger, and never post on an assumption.
		const { payments: _choice, ...silent } = load.receipts.plan as Extract<
			Options["plan"],
			{ type: "records" }
		>;
		expect(
			(await rehearse({ ...load.receipts, plan: silent })).blockers.join(),
		).toContain("already holds the money");
		expect((await rehearse(load.receipts)).blockers.join()).toContain(
			"Import the bank ledger",
		);

		const before = await kit.census();
		const trial = await rehearse(load.moves);
		expect(await kit.census()).toEqual(before);
		expect(trial.blockers).toEqual([]);
		expect(trial.totals).toMatchObject({
			rows: 7,
			inflow: "95000",
			outflow: "41000",
			debits: "136000",
		});
		const first = await apply(load.moves);
		expect(await apply(load.moves)).toBe(first);
		const bank = { "1000": 44000, "1010": 10000 };
		const cash = async () => {
			const all = await net("account_code");
			return { "1000": all["1000"], "1010": all["1010"] };
		};
		expect(await cash()).toEqual(bank);
		// Both sides of a transfer meet in one account and leave nothing there.
		expect((await net("account_code"))["1900"]).toBeUndefined();

		// A batch can go and come back before the next one builds on it, but not
		// while its rows are settled.
		const gate = can(a, "accounting.correct");
		const settle = async (settlement: Settlement) => {
			const id = randomUUID();
			const { digest } = await previewSettlement(a, settlement, db);
			await db.transaction(async (tx) => {
				await lockBilling(tx, gate);
				await completeSettlement(tx, a, gate, {
					action: "settle",
					id,
					settlement,
					basis: "February statement, compared by the treasurer",
					digest,
				});
			});
			return id;
		};
		const reopen = (id: string) =>
			db.transaction((tx) =>
				reopenStatement(tx, a, gate, id, "Wrong statement"),
			);
		const early = await settle({
			bankId: register("1010"),
			through: "2024-04-30",
			balance: 10000,
			outstanding: [],
		});
		await expect(undo(first)).rejects.toThrow("reopen the reconciliation");
		await reopen(early);
		await undo(first);
		expect(await net("account_code")).toEqual({});
		await apply(load.moves);
		expect(await cash()).toEqual(bank);

		const invoiced = await rehearse(load.bills);
		expect(invoiced.warnings).toEqual([]);
		expect(invoiced.created).toMatchObject({ invoices: 6, entries: 6 });
		await apply(load.bills);
		const [grouped] = await db
			.select()
			.from(schema.invoices)
			.where(eq(schema.invoices.totalCents, 25000));
		expect(grouped.items.map((i) => i.unitCents)).toEqual([20000, 2000, 3000]);
		expect(grouped.installments.map((i) => [i.dueOn, i.cents])).toEqual([
			["2024-01-31", 20000],
			["2024-02-15", 2000],
			["2024-03-20", 3000],
		]);
		expect(await net("account_code")).toMatchObject({
			...bank,
			"1100": 125000,
			"4100": -2000,
			"4200": -3000,
		});

		const quiet = await kit.census();
		const paid = await rehearse(load.receipts);
		expect(await kit.census()).toEqual(quiet);
		expect(paid.blockers).toEqual([]);
		expect(paid.totals).toMatchObject({
			archived: "92500",
			applied: "85000",
			untied: "7500",
		});
		expect(paid.warnings.join()).toContain("1 payment is not matched");
		expect(paid.rows[0].notes.join()).toContain("matched by amount and date");
		expect(paid.rows[5].outcome).toContain("Keeps $75.00 as history");
		await expect(apply(load.receipts)).rejects.toThrow("not matched");
		await expect(
			act({
				kind: "apply",
				options: load.receipts,
				confirmation: {
					snapshot: paid.snapshot,
					rows: 6,
					debits: paid.totals.debits,
					archived: "92500",
					attachments: 0,
				},
			}),
		).rejects.toThrow("Read and accept");
		const last = await apply(load.receipts, true);

		// What the source still shows as open, home by home, and not a cent of
		// cash more than the ledger holds.
		const open = {
			"12 Oak Drive": 0,
			"14 Oak Drive": 20000,
			"18 Oak Drive": 20000,
		};
		const totals = {
			...bank,
			"1100": 40000,
			"4000": -120000,
			"4100": -2000,
			"4200": -3000,
			"5000": 31000,
		};
		expect(await owed()).toEqual(open);
		expect(await net("account_code")).toEqual(totals);
		expect(await kit.imbalance()).toEqual([]);

		const entries = await db.select().from(schema.journalEntries);
		await undo(last);
		expect((await owed())["18 Oak Drive"]).toBe(45000);
		expect(await cash()).toEqual(bank);
		await apply(load.receipts, true);
		expect(await owed()).toEqual(open);
		expect(await net("account_code")).toEqual(totals);
		expect(await kit.imbalance()).toEqual([]);
		// Nothing that was posted changed on the way.
		const now = new Map(
			(await db.select().from(schema.journalEntries)).map((e) => [e.id, e]),
		);
		for (const entry of entries) expect(now.get(entry.id)).toEqual(entry);

		// Staff see every payment with its ledger row. A payment names its payer
		// only when somebody recorded one.
		const view = can(a, "accounting.view");
		const list = await importedPayments(db, view);
		expect(list.map((p) => [p.date, !!p.ledger, p.applied])).toEqual([
			["2025-05-01", false, null],
			["2025-01-18", true, 20000],
			["2024-03-04", true, 5000],
			["2024-01-12", true, 20000],
			["2024-01-12", true, 20000],
			["2024-01-12", true, 20000],
		]);
		const homes = await db.select().from(schema.properties);
		const home = (street: string) =>
			homes.find((h) => h.streetAddress === street)?.id ?? "";
		const people = await db.select().from(schema.people);
		const person = (name: string) =>
			people.find((p) => p.name === name)?.id ?? "";
		const panel = await propertyMoney(a, home("18 Oak Drive"), db);
		expect(panel).toMatchObject({ owed: 20000, credit: 0, payments: [] });
		expect(panel?.imported).toHaveLength(2);
		const outsider = await kit.operator(["properties.view"]);
		expect(await propertyMoney(outsider, home("18 Oak Drive"), db)).toBeNull();

		const seenBy = async (name: string) => {
			const actor = await kit.resident(person(name));
			return {
				actor,
				payments: (await importedPayments(db, ownImported(actor))).map(
					(p) => p.amount,
				),
				invoices: (
					await db
						.select({ home: schema.invoices.propertyId })
						.from(schema.invoices)
						.where(homeInvoice(actor))
				).map((i) => i.home),
			};
		};
		// A payment that names nobody shows on its home, one that names somebody
		// else does not, and no one sees another home.
		const dana = await seenBy("Dana Elm");
		expect(dana.payments).toEqual([5000, 20000]);
		expect(new Set(dana.invoices)).toEqual(new Set([home("18 Oak Drive")]));
		expect((await seenBy("Ada Birch")).payments).toEqual([20000]);

		const unnamed = list.find((p) => p.date === "2024-03-04");
		if (!unnamed) throw new Error("No payment");
		// A name in the file that is nobody on record is somebody else too.
		const label = (payerName: string | null) =>
			db
				.update(schema.archiveRecords)
				.set({ payerName })
				.where(eq(schema.archiveRecords.id, unnamed.id));
		await label("Gus Hazel");
		expect(
			(await importedPayments(db, ownImported(dana.actor))).map(
				(p) => p.amount,
			),
		).toEqual([20000]);
		await label(null);
		const assign = (personId?: string, actor = a) =>
			db.transaction((tx) =>
				assignPayments(tx, actor, {
					action: "assign",
					ids: [unnamed.id],
					personId,
				}),
			);
		await expect(assign(person("Ada Birch"))).rejects.toThrow(
			"present or past owner",
		);
		await expect(assign(undefined, outsider)).rejects.toThrow();
		// Somebody who may have owned the home that day leaves it to a person.
		const [former] = await db
			.insert(schema.people)
			.values({
				id: randomUUID(),
				name: "Former Fir",
				kind: "individual",
				createdBy: a.userId,
			})
			.returning();
		const [past] = await db
			.insert(schema.propertyRelationships)
			.values({
				id: randomUUID(),
				propertyId: home("18 Oak Drive"),
				personId: former.id,
				role: "owner",
				residence: "unknown",
				startsOn: null,
				endsOn: "2024-06-01",
				createdBy: a.userId,
			})
			.returning();
		await expect(assign()).rejects.toThrow("exactly one owner");
		await db
			.update(schema.propertyRelationships)
			.set({ endsOn: "2024-03-04" })
			.where(eq(schema.propertyRelationships.id, past.id));
		await assign();
		const named = (await importedPayments(db, view)).find(
			(p) => p.id === unnamed.id,
		);
		expect(named?.payer).toBe("Dana Elm");
		expect(await net("account_code")).toEqual(totals);

		// Rows settle only at a balance of the bank, and say what it rests on.
		const settlement: Settlement = {
			bankId: register("1000"),
			through: "2025-02-28",
			balance: 60000,
			outstanding: [],
		};
		const events = async () =>
			(await db.select().from(schema.clearanceEvents)).length;
		const earlier = await events();
		expect((await previewSettlement(a, settlement, db)).difference).toBe(16000);
		await expect(settle(settlement)).rejects.toThrow("Nothing was settled");
		expect(await events()).toBe(earlier);
		const view1 = await previewSettlement(a, settlement, db);
		const check = view1.lines.find((l) => l.amount === -16000);
		const exact = { ...settlement, outstanding: [check?.id ?? ""] };
		const settled = await settle(exact);
		expect(await events()).toBe(earlier + 5);
		const logged = await db
			.select({ metadata: schema.auditEvents.metadata })
			.from(schema.auditEvents)
			.where(eq(schema.auditEvents.action, "accounting.reconciliation.settle"));
		expect(logged.map((r) => r.metadata)).toContainEqual(
			expect.objectContaining({
				rows: 5,
				outstanding: 1,
				basis: "February statement, compared by the treasurer",
			}),
		);
		// The next statement starts where the history ended.
		const march = {
			bankId: register("1000"),
			startsOn: "2025-03-01",
			endsOn: "2025-03-31",
			opening: 60000,
			closing: 60000,
		};
		const next = await previewStatement(a, march, db);
		expect(next.result).toMatchObject({
			openingVariance: 0,
			bookVariance: 0,
		});
		expect(next.result.checks.map((l) => l.amount)).toEqual([-16000]);
		const latest = (await archiveData(db, a, "")).latest;
		await undo(latest ?? "");
		await apply(load.receipts, true);

		// Full history asks for balances only, and dates each bank balance.
		const state = await archiveData(db, a, "");
		expect(state.years).toEqual([
			{ yearEnd: "2024-12-31", income: "65000", expense: "15000" },
			{ yearEnd: "2025-12-31", income: "60000", expense: "16000" },
		]);
		const line = (account: string, cents: string, asOf?: string) => ({
			fund: "OP",
			account,
			cents,
			asOf,
		});
		const declare = (day: string | undefined, accepted?: true) =>
			act({
				kind: "declare",
				strategy: "full",
				cutover: basis.cutover,
				agreement: "Treasurer",
				lines: [
					line("1000", "44000", day),
					line("1010", "10000", basis.cutover),
					line("1100", "40000"),
				],
				accepted,
			});
		await expect(declare(undefined)).rejects.toThrow("date of the bank");
		await expect(declare("2025-11-30")).rejects.toThrow("from 2025-11-30");
		await declare("2025-11-30", true);
		expect(
			(await archiveData(db, a, "")).opening?.controls.find(
				(c) => c.account === "1000",
			)?.asOf,
		).toBe("2025-11-30");

		await reopen(settled);
		expect((await previewSettlement(a, settlement, db)).lines).toHaveLength(6);
	});
}, 90000);

it("keeps the first reconciliation right after an opening is undone and applied again", async () => {
	await association(async (kit) => {
		const { db, a, act } = kit;
		const { register } = await books(kit);
		const opening = (sourceId: string): Options => ({
			...basis,
			strategy: "opening",
			cutover: "2024-12-31",
			sourceId,
			plan: {
				...sheet,
				mapping: {
					category: fixed("opening"),
					id: 0,
					date: 1,
					amount: 2,
					fund: fixed("OP"),
					debit: fixed("1000"),
					offset: fixed("3000"),
				},
			},
		});
		const wrong = await kit.apply(
			opening(await kit.stage("Account,Date,Balance\nB,2024-12-31,500.00\n")),
		);
		await act({ kind: "undo", id: wrong, reason: "Wrong balance" });
		const right = opening(
			await kit.stage("Account,Date,Balance\nB,2024-11-30,450.00\n"),
		);
		expect((await kit.rehearse(right)).warnings.join()).toContain(
			"older than the cutover",
		);
		const batch = await kit.apply(right, true);
		const statement = {
			bankId: register("1000"),
			startsOn: "2025-01-01",
			endsOn: "2025-01-31",
			opening: 45000,
			closing: 45000,
		};
		const first = await previewStatement(a, statement, db);
		expect(first.ready).toBe(true);
		expect(first.result.book).toEqual([]);
		const { reports } = await db.transaction((tx) =>
			buildReport(tx, a, { from: "2024-01-01", to: "2024-12-31" }),
		);
		expect(reports.funds).toMatchObject([
			{ detail: "Opening $450.00 · closing $450.00", amount: 0 },
		]);

		const gate = can(a, "accounting.correct");
		const id = randomUUID();
		await db.transaction((tx) =>
			completeStatement(tx, a, gate, {
				action: "reconcile",
				id,
				digest: first.digest,
				statement,
			}),
		);
		await expect(
			act({ kind: "undo", id: batch, reason: "Too late" }),
		).rejects.toThrow("Reopen that reconciliation first");
		await db.transaction((tx) =>
			reopenStatement(tx, a, gate, id, "Opening was wrong"),
		);
		await act({ kind: "undo", id: batch, reason: "Once more" });
		expect(await kit.imbalance()).toEqual([]);
	});
}, 60000);

it("asks who owes a charge that is older than the ownership, and shows it to whoever is billed", async () => {
	await association(async (kit) => {
		const { db } = kit;
		await kit.addRoster(members.replace("2021-01-02", "2024-06-01"), roster);
		const { owed } = await books(kit);
		const source = bills(
			await kit.stage(
				"Home,Year,Type,Charged,Due,Billed,Open\n18 Oak Drive,2024,Dues,2024-01-01,2024-01-31,200.00,200.00\n",
			),
		);
		const trial = await kit.rehearse(source);
		expect(trial.warnings.join()).toContain("Decide who owes each one");
		await expect(kit.apply(source)).rejects.toThrow("older than the ownership");
		const batch = await kit.apply(source, true);
		expect((await owed())["18 Oak Drive"]).toBe(20000);
		const [run] = await db
			.select()
			.from(schema.migrationRuns)
			.where(eq(schema.migrationRuns.id, batch));
		expect(run.totals.accepted?.join()).toContain("older than the ownership");
		const people = await db.select().from(schema.people);
		const seen = async (name: string) => {
			const id = people.find((p) => p.name === name)?.id ?? "";
			return db
				.select({ id: schema.invoices.id })
				.from(schema.invoices)
				.where(homeInvoice(await kit.resident(id)));
		};
		expect(await seen("Dana Elm")).toHaveLength(1);
		expect(await seen("Ada Birch")).toHaveLength(0);
	});
}, 60000);

it("ties payments to the ledger row they name, up to the amount of that row", async () => {
	await association(async (kit) => {
		await kit.addRoster(members, roster);
		const { owed, net } = await books(kit);
		// Money in and money out in their own columns, with an ID for each row.
		const sheet1 = moves(
			await kit.stage(
				"ID,Date,Category,In,Out\nL1,2025-01-20,Dues,300.00,\nL2,2025-01-25,Mowing,,45.00\nL3,2025-01-26,Dues,5.00,5.00\n",
			),
		);
		if (sheet1.plan.type !== "records") throw new Error();
		const { category, fund } = sheet1.plan.mapping;
		sheet1.plan.mapping = {
			category,
			fund,
			id: 0,
			date: 1,
			bank: fixed("1000"),
			contra: words(2, { dues: "4000", mowing: "5000" }),
			inflow: 3,
			outflow: 4,
		};
		expect((await kit.rehearse(sheet1)).blockers).toEqual([
			"Row 4: Give either money in or money out, in dollars and cents.",
		]);
		sheet1.plan.rows = [{ row: 4, skip: "Both sides" }];
		await kit.apply(sheet1);
		expect((await net("account_code"))["1000"]).toBe(25500);
		await kit.apply(
			bills(
				await kit.stage(
					"Home,Year,Type,Charged,Due,Billed,Open\n12 Oak Drive,2025,Dues,2025-01-01,2025-01-31,200.00,0.00\n14 Oak Drive,2025,Dues,2025-01-01,2025-01-31,200.00,100.00\n",
				),
			),
		);
		const paid = async (second: string) => {
			const options = receipts(
				await kit.stage(
					`Paid,Home,Amount,For,Payer,Row\n2025-06-01,12 Oak Drive,200.00,2025,,L1\n2025-06-01,14 Oak Drive,${second},2025,,L1\n`,
				),
			);
			if (options.plan.type !== "records") throw new Error();
			options.plan.mapping.deposit = 5;
			return options;
		};
		expect(
			(await kit.rehearse(await paid("150.00"))).blockers.join(),
		).toContain('The payments for ledger row "L1" exceed its $300.00');
		await kit.apply(await paid("100.00"));
		expect(await owed()).toMatchObject({
			"12 Oak Drive": 0,
			"14 Oak Drive": 10000,
		});
		expect((await net("account_code"))["1000"]).toBe(25500);
		expect(await kit.imbalance()).toEqual([]);
	});
}, 60000);

// Nobody decided these matches, so nobody has to undo them one by one. What a
// person decided still stops it.
it("takes back an import that the application matched to the bank, but not a person", async () => {
	await association(async (kit) => {
		const { db, a, apply, act } = kit;
		await kit.addRoster(members, roster);
		const { register, net } = await books(kit);
		const plan = moves(await kit.stage(ledger));
		const lines = await db
			.insert(schema.bankTransactions)
			.values(
				[
					{ occurredOn: "2024-01-16", cents: 60000 },
					{ occurredOn: "2024-02-02", cents: -15000 },
				].map((row) => ({
					...row,
					bankId: register("1000"),
					description: "ONLINE",
					pending: false,
				})),
			)
			.returning();
		const active = () =>
			db
				.select()
				.from(schema.bankMatches)
				.where(isNull(schema.bankMatches.releasedAt));
		const undo = (id: string) =>
			act({ kind: "undo", id, reason: "Loaded again" });
		const first = await apply(plan);
		expect(await matchWaiting(db)).toMatchObject({ matched: 2, recorded: 0 });
		await undo(first);
		expect(await active()).toEqual([]);
		expect(await net("account_code")).toEqual({});
		// The lines are as free as before, so the next import is matched again.
		const second = await apply(plan);
		expect(await matchWaiting(db)).toMatchObject({ matched: 2, recorded: 0 });
		const [match] = (await active()).filter(
			(row) => row.transactionId === lines[0].id,
		);
		const { transactionId, lineId } = match;
		await db.transaction(async (tx) => {
			await changeLine(tx, a, { action: "unmatch", transactionId });
			await changeLine(tx, a, {
				action: "match",
				transactionId,
				lineIds: [lineId],
			});
		});
		await expect(undo(second)).rejects.toThrow("matched to the bank");
		expect(await active()).toHaveLength(2);
	});
});
