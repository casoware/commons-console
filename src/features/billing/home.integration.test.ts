import { expect, it } from "vitest";
import * as s from "#/db/schema";
import { associations } from "../migration/testing";
import { policyActor } from "../payments/authorization.server";
import { removeLateCharge } from "../payments/late.server";
import { ownLabel, type PaymentInput } from "./model";
import { residentBilling } from "./read.server";
import { allocateReceipt } from "./settlement.server";
import { mapleHollow } from "./testing";

const association = associations();
// Money: a write-off that shows as a payment tells people that the association
// got money from them that it never got.
it("shows residents as payments only the money that came in", () =>
	association(async (kit) => {
		const town = await mapleHollow(kit);
		const { db, a, account } = town;
		const home = await town.home();
		const dues = await town.bill(home, 20000, "2025-01-02", ["2025-02-01"]);
		await town.rule();
		await town.at("2025-02-15");
		await town.late();
		const [{ chargeId: late }] = await db.select().from(s.collectionEvents);
		if (!late) throw new Error("No charge");
		const enter = (
			kind: PaymentInput["kind"],
			amount: number,
			invoiceIds: string[],
			accountId?: string,
		) =>
			town.write((tx) =>
				allocateReceipt(tx, a, {
					id: crypto.randomUUID(),
					kind,
					payerId: home.person,
					propertyId: home.id,
					fundId: town.fund.id,
					invoiceIds,
					amount,
					receivedOn: "2025-02-15",
					reference: kind,
					accountId,
				}),
			);
		await enter("check", 1000, [late]);
		await enter("cash", 5000, [dues]);
		await enter("external", 2000, [dues]);
		await enter("writeoff", 3000, [dues], account("4000"));
		await enter("credit", 700, [dues], account("4000"));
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
		await enter("apply", 400, [dues]);
		const resident = await kit.resident(home.person);
		await town.signedIn();
		const seen = await residentBilling(resident, db);
		const told = (rows: typeof seen.payments) =>
			rows.map((row) => `${ownLabel(row.kind)} ${row.amount}`).sort();
		expect(told(seen.payments)).toEqual([
			"Cash 5000",
			"Check 1000",
			"External payment 2000",
		]);
		expect(told(seen.credits)).toEqual([
			"Credit 700",
			"Credit from a removed late charge 1000",
			"Credit used for an invoice 400",
			"Write-off 3000",
		]);
		await town.clean();
	}));
