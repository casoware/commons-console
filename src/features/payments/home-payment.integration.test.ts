// One online payment for everything a home owes. These tests exist because the
// payment moves money on several invoices at once: each has to get exactly what
// the person agreed to, and give back exactly that.
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, expect, it } from "vitest";
import * as s from "#/db/schema";
import { authorize, balances, lockBilling } from "../billing/context.server";
import { type Maple, mapleHollow, uneven } from "../billing/testing";
import { associations } from "../migration/testing";
import { policyActor } from "./authorization.server";
import { checkout } from "./checkout.server";
import type { Attempt, Result } from "./direct.server";
import { merchantId } from "./direct.server";
import { removeLateCharge } from "./late.server";
import type { Checkout } from "./model";
import { reconcilePayment } from "./settle.server";

const association = associations();
const keys = {
	STRIPE_MODE: "test",
	STRIPE_SECRET_KEY: "sk_test_fixture",
	STRIPE_ACCOUNT_ID: "acct_fixture",
	STRIPE_WEBHOOK_SECRET: "whsec_fixture",
};
const before = { ...process.env };
beforeAll(() => void Object.assign(process.env, keys));
afterAll(() => {
	for (const key of Object.keys(keys))
		if (before[key] === undefined) delete process.env[key];
		else process.env[key] = before[key];
});

/** The processor: a checkout page, and what it reports afterwards. */
const session = async (row: Attempt) => ({
	id: `cs_${row.id}`,
	url: `https://checkout.stripe.com/c/${row.id}`,
});
async function prepared(town: Maple) {
	const { db, a } = town;
	const merchant = merchantId();
	if (!merchant) throw new Error("No merchant");
	await db.insert(s.merchantSettings).values({
		actorId: a.userId,
		merchant,
		revision: 1,
		settings: {
			card: true,
			us_bank_account: true,
			autopay: null,
			bankRecovery: null,
			cardRecovery: null,
		},
	});
	const pay = (
		actor: Maple["a"],
		parts: Checkout["parts"],
		gross = parts.reduce((sum, part) => sum + part.cents, 0),
	) =>
		checkout(
			actor,
			{ parts, method: "us_bank_account", gross, revision: 1 },
			session,
			db,
		);
	const attempt = async () => {
		const [row] = await db.select().from(s.attempts);
		return row;
	};
	/** Settles what the processor reports by now. */
	const settle = async (amounts: [string, number][]) => {
		const row = await attempt();
		const snapshot: Result = {
			state: "confirmed",
			intent: `pi_${row.id}`,
			charge: `ch_${row.id}`,
			parts: amounts.map(([id, amount]) => ({
				id,
				source: id,
				type: amount > 0 ? "payment" : "refund",
				amount,
				fee: 0,
				net: amount,
			})),
		};
		return db.transaction((tx) =>
			reconcilePayment(tx, row, snapshot, undefined, async (tx) => {
				const actor = {
					via: "schedule" as const,
					userId: a.userId,
					officeId: undefined,
				};
				const allowed = authorize(actor, "post");
				const { today } = await lockBilling(tx, allowed);
				return { actor, allowed, today };
			}),
		);
	};
	const open = async (...ids: string[]) => {
		const rows = await town.write((tx) =>
			balances(tx, authorize(a, "view"), ids),
		);
		return ids.map((id) => rows.find((row) => row.id === id)?.remaining);
	};
	return { pay, attempt, settle, open };
}

// Money: a payment that is split wrong would leave a late charge open that the
// person paid, or close an invoice that they did not pay.
it("pays everything a home owes at once, and takes back exactly that", () =>
	association(async (kit) => {
		const town = await mapleHollow(kit);
		const { db } = town;
		const home = await town.home();
		const neighbor = await town.home();
		const dues = await town.bill(home, 20000, "2025-01-02", [
			"2025-02-01",
			"2025-08-01",
		]);
		const gate = await town.bill(home, 2500, "2025-01-03", ["2025-02-20"]);
		const other = await town.bill(neighbor, 7000, "2025-01-03", ["2025-02-20"]);
		await town.rule();
		await town.at("2025-02-15");
		expect(await town.late()).toMatchObject({ charged: 1, failed: 0 });
		const [{ chargeId: late }] = await db.select().from(s.collectionEvents);
		if (!late) throw new Error("No charge");
		const resident = await kit.resident(home.person);
		await town.signedIn();
		const { pay, attempt, settle, open } = await prepared(town);

		// Not the invoice of a neighbor, nor more than is open.
		await expect(
			pay(resident, [
				{ invoiceId: dues, cents: 10000 },
				{ invoiceId: other, cents: 7000 },
			]),
		).rejects.toThrow("one home");
		await expect(
			pay(resident, [{ invoiceId: late, cents: 1001 }]),
		).rejects.toThrow("changed");

		// Two tabs at once: the second finds the amount reserved.
		const all = [
			{ invoiceId: late, cents: 1000 },
			{ invoiceId: dues, cents: 10000 },
			{ invoiceId: gate, cents: 2500 },
		];
		const tabs = await Promise.allSettled([
			pay(resident, all),
			pay(resident, all),
		]);
		expect(tabs.map((tab) => tab.status).sort()).toEqual([
			"fulfilled",
			"rejected",
		]);
		expect((await attempt()).amount).toBe(13500);
		// The later installment stays payable beside it. What is reserved does not.
		await expect(
			pay(resident, [{ invoiceId: gate, cents: 100 }]),
		).rejects.toThrow("changed");

		await settle([["charge", 13500]]);
		expect(await open(dues, late, gate, other)).toEqual([10000, 0, 0, 7000]);
		expect(await town.ledger(home.id)).toBe(10000);
		// One payment is one receipt.
		const receipts = await db.select().from(s.receipts);
		expect(receipts.map((row) => [row.amount, row.creditDelta])).toEqual([
			[13500, 0],
		]);

		// A refund of a part opens what the policy pays last, and nothing else.
		await settle([
			["charge", 13500],
			["refund", -3000],
		]);
		expect(await open(dues, late, gate, other)).toEqual([
			10000, 500, 2500, 7000,
		]);
		expect(await town.ledger(home.id)).toBe(13000);
		// All of it: as if nobody had paid.
		expect(
			(
				await settle([
					["charge", 13500],
					["refund", -3000],
					["rest", -10500],
				])
			).saved.state,
		).toBe("returned");
		expect(await open(dues, late, gate, other)).toEqual([
			20000, 1000, 2500, 7000,
		]);
		expect(await town.ledger(home.id)).toBe(23500);
		expect((await uneven(town)).rows).toEqual([]);
		await town.clean();
	}));

// Money: the late charge is voided after it was paid, so a later refund cannot
// put that part back on it. It has to stay credit and not vanish.
it("keeps as credit what was paid on a charge that was taken back", () =>
	association(async (kit) => {
		const town = await mapleHollow(kit);
		const { db } = town;
		const home = await town.home();
		const dues = await town.bill(home, 10000, "2025-01-02", ["2025-02-01"]);
		await town.rule();
		await town.at("2025-02-15");
		await town.late();
		const [{ chargeId: late }] = await db.select().from(s.collectionEvents);
		if (!late) throw new Error("No charge");
		const resident = await kit.resident(home.person);
		await town.signedIn();
		const { pay, settle, open } = await prepared(town);
		await pay(resident, [
			{ invoiceId: dues, cents: 10000 },
			{ invoiceId: late, cents: 1000 },
		]);
		await settle([["charge", 11000]]);
		const [rule] = await db.select().from(s.collectionRules);
		await town.write((tx) =>
			removeLateCharge(
				tx,
				policyActor(rule),
				late,
				"Board",
				"2025-02-15",
				1000,
			),
		);
		expect(await open(dues)).toEqual([0]);
		expect(await town.ledger(home.id)).toBe(-1000);
		await settle([
			["charge", 11000],
			["refund", -400],
		]);
		// 10,600 is left: the dues in full, and 600 of the credit.
		expect(await open(dues)).toEqual([0]);
		expect(await town.ledger(home.id)).toBe(-600);
		const [receipt] = await db
			.select()
			.from(s.receipts)
			.where(eq(s.receipts.reference, "Stripe refund"));
		expect(receipt).toMatchObject({ amount: 10600, creditDelta: 600 });
		expect((await uneven(town)).rows).toEqual([]);
		await town.clean();
	}));
