import { expect, it } from "vitest";
import * as s from "#/db/schema";
import { associations } from "../migration/testing";
import { policyActor } from "../payments/authorization.server";
import { changeCollections } from "../payments/collections.server";
import { removeLateCharge } from "../payments/late.server";
import type { PaymentInput } from "./model";
import { propertyMoney } from "./property-money.server";
import { receivables } from "./receivables.server";
import { allocateReceipt } from "./settlement.server";
import { mapleHollow } from "./testing";

const association = associations();
// Money and access: a board that reads these figures decides on them. They are
// the control account of the ledger, and the list behind them adds up to them.
it("ties what owners owe to the ledger, the homes and the ages, and refuses whoever may not see the books", () =>
	association(async (kit) => {
		const town = await mapleHollow(kit);
		const { db, pool, a, account } = town;
		const [first, second, third, fourth] = [
			await town.home(),
			await town.home(),
			await town.home(),
			await town.home(),
		];
		await town.rule();
		const old = await town.bill(first, 20000, "2025-01-02", ["2025-02-01"]);
		const half = await town.bill(second, 30000, "2025-01-10", [
			"2025-02-10",
			"2025-06-10",
		]);
		const settled = await town.bill(third, 10000, "2025-03-01", ["2025-03-20"]);
		const disputed = await town.bill(fourth, 5000, "2025-01-15", [
			"2025-03-01",
		]);
		await changeCollections(
			a,
			{ action: "hold", id: disputed, kind: "dispute", reason: "Wrong lot" },
			db,
		);
		await town.at("2025-02-25");
		await town.late();
		await town.at("2025-03-25");
		const enter = (
			to: { id: string; person: string },
			kind: PaymentInput["kind"],
			amount: number,
			invoiceIds: string[],
			receivedOn: string,
		) =>
			town.write((tx) =>
				allocateReceipt(tx, a, {
					id: crypto.randomUUID(),
					kind,
					payerId: to.person,
					propertyId: to.id,
					fundId: town.fund.id,
					invoiceIds,
					amount,
					receivedOn,
					reference: kind,
					accountId: kind === "writeoff" ? account("4000") : undefined,
				}),
			);
		await enter(first, "check", 4000, [old], "2025-03-05");
		await enter(second, "writeoff", 1500, [half], "2025-03-06");
		// More than the invoice: the rest is credit.
		await enter(third, "check", 12500, [settled], "2025-03-20");
		const charges = await db.select().from(s.invoiceCharges);
		const gone = charges.find((one) => one.invoiceId === half);
		const [rule] = await db.select().from(s.collectionRules);
		if (!gone) throw new Error("No late charge to remove.");
		await town.write((tx) =>
			removeLateCharge(
				tx,
				policyActor(rule),
				gone.id,
				"Board",
				"2025-03-25",
				0,
			),
		);

		const reader = await kit.operator(["accounting.view"]);
		await town.signedIn();
		const found = await receivables(reader, {}, db);
		const control = async (code: string) =>
			(
				await pool.query<{ cents: number }>(
					"select coalesce(sum(case side when 'debit' then cents else -cents end),0)::int as cents from journal_line where account_id=$1",
					[account(code)],
				)
			).rows[0].cents;
		const sum = (values: number[]) => values.reduce((n, one) => n + one, 0);

		expect(found.totals.owed).toBe(17000 + 28500 + 5000);
		expect(found.totals.owed).toBe(await control("1100"));
		expect(found.totals.credit).toBe(-(await control("2100")));
		expect(found.ledger).toEqual(found.totals);
		expect(sum(found.homes.map((home) => home.owes))).toBe(found.totals.owed);
		expect(
			sum(
				found.homes.flatMap((home) =>
					home.invoices.map((row) => row.remaining),
				),
			),
		).toBe(found.totals.owed);
		expect(sum(found.aging.map((age) => age.cents))).toBe(found.totals.owed);
		expect(
			found.aging
				.filter((age) => age.cents)
				.map(({ name, cents }) => [name, cents]),
		).toEqual([
			["Current", 15000],
			["1–29", 6000],
			["30–59", 29500],
		]);
		expect(found.pastDue).toBe(found.totals.owed - 15000);
		expect(found.late).toBe(1000);
		expect(found.waiting).toMatchObject({ count: 2, days: 20 });
		// The months add up to what was billed in the period.
		expect(sum(found.months.map((month) => month.billed))).toBe(
			found.period.billed,
		);
		expect(found.period).toMatchObject({ billed: 66000, waived: 1500 });
		const owner = (id: string) => found.homes.find((home) => home.id === id);
		expect(owner(third.id)).toMatchObject({ owes: 0, credit: 2500 });
		expect(owner(fourth.id)?.invoices).toMatchObject([
			{ excluded: "dispute", remindable: false, hold: { reason: "Wrong lot" } },
		]);

		// The page of a home says the same as its row.
		const own = await propertyMoney(reader, second.id, db);
		expect(own?.owed).toBe(owner(second.id)?.owes);
		expect(own?.history.at(-1)?.cents).toBe(own?.owed);

		const other = await kit.operator(["properties.view", "accounting.post"]);
		await town.signedIn();
		await expect(receivables(other, {}, db)).rejects.toThrow(/needs the right/);
		const resident = await kit.resident(first.person);
		await town.signedIn();
		await expect(receivables(resident, {}, db)).rejects.toThrow(
			/needs the right/,
		);
		await town.clean();
	}));
