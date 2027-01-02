import { randomUUID as uid } from "node:crypto";
import { sql } from "drizzle-orm";
import { expect, it } from "vitest";
import * as s from "#/db/schema";
import { postEntry } from "../accounting/journal.server";
import { createDraft, issueInvoice } from "../billing/invoices.server";
import { allocateReceipt } from "../billing/settlement.server";
import { datesBetween } from "../meetings/dates.server";
import { associations } from "../migration/testing";
import { plusDays } from "../payments/model";
import { recentActivity } from "./activity.server";
import { cashByFund, money } from "./money.server";

const association = associations();

it("ties cash by fund to the ledger and what is owed to the receivable account, and tells only who may see the books", () =>
	association(async ({ db, a, operator, chart }) => {
		const books = await chart();
		const {
			rows: [{ day }],
		} = await db.execute<{ day: string }>(
			sql`select (now() at time zone 'America/New_York')::date::text as day`,
		);
		await db.insert(s.fiscalPeriods).values({
			startsOn: "2026-01-01",
			endsOn: "2099-12-31",
			yearEnd: "2099-12-31",
		});
		const [reserve] = await db
			.insert(s.funds)
			.values({ code: "RE", kind: "reserve", name: "Reserve" })
			.returning();
		await db.insert(s.bankAccounts).values({
			accountId: books.id("1000"),
			kind: "checking",
			actorId: a.userId,
		});
		const person = uid(),
			home = uid();
		await db.insert(s.people).values({
			id: person,
			name: "Owner",
			kind: "individual",
			createdBy: a.userId,
		});
		await db.insert(s.properties).values({
			id: home,
			lotId: "1",
			streetAddress: "1 Maple Hollow",
			status: "active",
			createdBy: a.userId,
		});
		const post = (fundId: string, accountingDate: string, cents: number) =>
			db.transaction((tx) =>
				postEntry(tx, a, {
					kind: "manual",
					currency: "USD",
					accountingDate,
					sourceType: "manual",
					sourceId: uid(),
					reference: "Opening",
					lines: [
						{
							fundId,
							accountId: books.id(cents > 0 ? "1000" : "3000"),
							side: "debit",
							cents: Math.abs(cents),
						},
						{
							fundId,
							accountId: books.id(cents > 0 ? "3000" : "1000"),
							side: "credit",
							cents: Math.abs(cents),
						},
					],
				}),
			);
		await post(books.fund.id, "2025-02-10", 50000);
		await post(reserve.id, "2025-03-31", 20000);
		await post(reserve.id, "2025-04-01", -5000);
		const bill = async (cents: number, dueOn: string) => {
			const id = uid();
			await db.transaction(async (tx) => {
				await createDraft(tx, a, id, {
					payerId: person,
					propertyId: home,
					fundId: books.fund.id,
					issueDate: day,
					dueDates: [dueOn],
					items: [
						{
							kind: "other",
							description: "Dues",
							quantity: 1000,
							unitCents: cents,
							accountId: books.id("4000"),
						},
					],
				});
				await issueInvoice(tx, a, id);
			});
			return id;
		};
		const first = await bill(16000, day);
		await bill(9000, plusDays(day, 20));
		await db.transaction((tx) =>
			allocateReceipt(tx, a, {
				kind: "check",
				id: uid(),
				payerId: person,
				propertyId: home,
				invoiceIds: [first],
				fundId: books.fund.id,
				amount: 6000,
				receivedOn: day,
				reference: "1001",
			}),
		);

		// What is given up lowers what is owed, and nobody paid it.
		await db.transaction((tx) =>
			allocateReceipt(tx, a, {
				kind: "writeoff",
				id: uid(),
				payerId: person,
				propertyId: home,
				invoiceIds: [first],
				fundId: books.fund.id,
				amount: 1000,
				receivedOn: day,
				reference: "Agreed",
				accountId: books.id("4000"),
			}),
		);

		const reader = await operator(["accounting.view"]);
		const found = await money(db, reader);
		const ledger = async (where: ReturnType<typeof sql>) =>
			Number(
				(
					await db.execute<{ cents: string }>(
						sql`select coalesce(sum(case when side='debit' then cents else -cents end),0)::text as cents from journal_line l where ${where}`,
					)
				).rows[0].cents,
			);
		const now = found?.cash.points.at(-1);
		expect(now).toEqual({ at: day, funds: { OP: 50000, RE: 15000 } });
		for (const code of ["OP", "RE"])
			expect(now?.funds[code]).toBe(
				await ledger(
					sql`l.fund_code=${code} and l.account_id in (select account_id from bank_account)`,
				),
			);
		// The month ends of another period, and its last day.
		expect(
			(await cashByFund(db, reader, { from: "2025-02-01", to: "2025-04-15" }))
				?.points,
		).toEqual([
			{ at: "2025-02-28", funds: { OP: 50000, RE: 0 } },
			{ at: "2025-03-31", funds: { OP: 50000, RE: 20000 } },
			{ at: "2025-04-15", funds: { OP: 50000, RE: 15000 } },
		]);
		expect(found?.owed).toEqual({ cents: 18000, pastDue: 0, invoices: 2 });
		expect(found?.owed.cents).toBe(
			await ledger(sql`l.account_id=${books.id("1100")}`),
		);
		expect(found?.year).toMatchObject({
			billed: 25000,
			collected: 6000,
			waived: 1000,
			notDue: 18000,
			pastDue: 0,
		});
		const month = { from: day, to: plusDays(day, 30) };
		expect(
			(await datesBetween(db, reader, month)).map(({ title, note }) => [
				title,
				note,
			]),
		).toEqual([
			["1 invoice due", "$90.00 open"],
			["1 invoice due", "$90.00 open"],
		]);
		expect(
			(await recentActivity(db, reader)).map(({ title, note }) => [
				title,
				note,
			]),
		).toEqual([["1 payment recorded", "$60.00"]]);

		const other = await operator(["meetings.manage", "documents.view"]);
		expect(await money(db, other)).toBeNull();
		expect(
			await cashByFund(db, other, { from: "2025-01-01", to: day }),
		).toBeNull();
		expect(await datesBetween(db, other, month)).toEqual([]);
		expect(await recentActivity(db, other)).toEqual([]);
	}));
