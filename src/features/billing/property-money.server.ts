// What one home owes, has paid and was sent, for its page.
import { and, desc, eq, ne, sql } from "drizzle-orm";
import { db } from "#/db";
import {
	archiveRecords as archive,
	association,
	propertyRelationships as links,
} from "#/db/schema";
import { type Actor, can } from "../access/access-sql.server";
import { paidByDay, shownCharges } from "../payments/late.server";
import { openOn, plusDays } from "../payments/model";
import { today } from "../properties/access.server";
import { monthEnd } from "../reports/periods";
import { isPayment, total } from "./model";
import { openInvoices } from "./open-invoices.server";
import { homePayers, importedPayments } from "./read.server";
import { cycleItems, cycles } from "./schema";

const months = 24;

export async function propertyMoney(
	actor: Actor,
	propertyId: string,
	database: Pick<typeof db, "transaction"> = db,
) {
	const view = can(actor, "accounting.view");
	return database.transaction(
		async (tx) => {
			const [access] = await tx
				.select({
					today: sql<string>`${today}::text`,
					post: can(actor, "accounting.post"),
					correct: can(actor, "accounting.correct"),
					approve: can(actor, "accounting.approve"),
					send: can(actor, "accounting.send"),
					export: can(actor, "accounting.export"),
				})
				.from(association)
				.where(view);
			if (!access) return null;
			const all = await openInvoices(tx, view, access.today);
			const here = (row: { propertyId: string | null }) =>
				row.propertyId === propertyId;
			const standing = all.standing.filter(here);
			const open = all.open.filter(here);
			const held = all.held.filter(here).reverse();
			const mine = new Set(standing.map((row) => row.id));
			const paidOn = await paidByDay(tx, view);
			const parts = all.list
				.filter((row) => mine.has(row.id))
				.flatMap((row) =>
					row.parts.map((part) => ({
						...part,
						paid: paidOn(row.id, part.position),
						on: part.late ? part.dueOn : row.issued,
					})),
				);
			// What was open at the end of each month, and now.
			const ends = [access.today];
			for (let n = 1; n < months; n++)
				ends.unshift(plusDays(`${ends[0].slice(0, 7)}-01`, -1));
			const first = parts.map((part) => part.on).sort()[0];
			return {
				access,
				open: open.sort((a, b) => a.issued.localeCompare(b.issued)),
				paid: standing
					.filter((row) => !row.remaining)
					.sort((a, b) => b.issueDate.localeCompare(a.issueDate))
					.map((row) => ({
						id: row.id,
						number: row.displayNumber,
						what: row.items.map((item) => item.description).join(", "),
						date: row.issueDate,
						payer: row.snapshot.recipient.name,
						total: row.billedCents,
						charges: row.charges,
					})),
				lateCharges: await shownCharges(tx, view, standing),
				owed: total(open.map((row) => row.remaining)),
				pastDue: total(
					parts.map((part) => (part.age > 0 ? part.remaining : 0)),
				),
				credit: total(held.map((row) => row.credit)),
				history: ends
					.filter((day) => first && monthEnd(day) >= first)
					.map((day) => ({
						day,
						cents: total(
							parts.map((part) => (part.on <= day ? openOn(part, day) : 0)),
						),
					})),
				payments: held.filter((row) => row.own && isPayment(row.kind)),
				// Credit given, used or paid back.
				credits: held.filter((row) => row.own && !isPayment(row.kind)),
				imported: await importedPayments(
					tx,
					and(view, eq(archive.propertyId, propertyId)),
				),
				payers: await homePayers(
					tx,
					sql<boolean>`${view} and ${can(actor, "accounting.correct")} and ${links.propertyId}=${propertyId}`,
				),
				// What the billing cycles sent or still have to send.
				statements: await tx
					.select({
						id: cycles.id,
						kind: cycles.kind,
						day: cycles.day,
						state: cycleItems.state,
						sentOn: cycleItems.sentOn,
						due: sql<number>`(${cycleItems.data}->>'due')::bigint`.mapWith(
							Number,
						),
					})
					.from(cycleItems)
					.innerJoin(cycles, eq(cycles.id, cycleItems.cycleId))
					.where(
						and(
							view,
							eq(cycleItems.propertyId, propertyId),
							ne(cycleItems.state, "replaced"),
						),
					)
					.orderBy(desc(cycles.day), cycles.kind),
			};
		},
		{ isolationLevel: "repeatable read", accessMode: "read only" },
	);
}
