import { and, desc, eq, gt, isNotNull, isNull, or, sql } from "drizzle-orm";
import {
	documentVersions,
	matterEntries,
	matters,
	meetings,
	payablePayments,
	payables,
	receipts,
} from "#/db/schema";
import { type Actor, can } from "../access/access-sql.server";
import { formatAmount } from "../accounting/journal";
import { ownReceipt } from "../billing/read.server";
import { libraryVersion } from "../documents/publications.server";
import { readable as matterReadable } from "../matters/access.server";
import { entryKinds } from "../matters/input";
import { readable, staff } from "../meetings/meetings.server";
import { type Database, dayOf } from "../properties/access.server";
import { rights } from "../vendors/rights.server";
import { cameIn } from "./money.server";

export type ActivityKind =
	"payment" | "bill" | "document" | "matter" | "meeting";
export type Activity = {
	key: string;
	// The record it opens. Several of one day open their screen.
	id: string | null;
	kind: ActivityKind;
	at: Date;
	title: string;
	note?: string;
};

/**
 * What happened in the last month among the records this person can open. What
 * comes in numbers, such as payments, bills and documents, is one line for each day.
 */
export async function recentActivity(
	db: Database,
	a: Actor,
	limit = 8,
): Promise<Activity[]> {
	const since = sql`statement_timestamp()-interval '30 days'`;
	return db.transaction(
		async (tx) => {
			const paid = await tx
				.select({
					day: dayOf(receipts.createdAt),
					at: sql<Date>`max(${receipts.createdAt})`.mapWith(receipts.createdAt),
					n: sql<number>`count(*)::int`,
					cents: sql<string>`sum(${receipts.amount})::text`,
					id: sql<string>`min(${receipts.id}::text)`,
				})
				.from(receipts)
				.where(
					and(
						can(a, "accounting.view"),
						isNull(receipts.reversalId),
						cameIn,
						ownReceipt,
						gt(receipts.createdAt, since),
					),
				)
				.groupBy(sql`1`)
				.orderBy(sql`1 desc`)
				.limit(limit);
			const bills = await tx
				.select({
					day: dayOf(payablePayments.createdAt),
					at: sql<Date>`max(${payablePayments.createdAt})`.mapWith(
						payablePayments.createdAt,
					),
					n: sql<number>`count(*)::int`,
					cents: sql<string>`sum(${payablePayments.cents})::text`,
					id: sql<string>`min(${payables.id}::text)`,
					payee: sql<string>`min(${payables.payee})`,
				})
				.from(payablePayments)
				.innerJoin(payables, eq(payables.id, payablePayments.payableId))
				.where(
					and(
						rights(a).bills,
						isNull(payablePayments.voidEntryId),
						gt(payablePayments.createdAt, since),
					),
				)
				.groupBy(sql`1`)
				.orderBy(sql`1 desc`)
				.limit(limit);
			const files = await tx
				.select({
					day: dayOf(documentVersions.createdAt),
					at: sql<Date>`max(${documentVersions.createdAt})`.mapWith(
						documentVersions.createdAt,
					),
					n: sql<number>`count(distinct ${documentVersions.documentId})::int`,
					name: sql<string>`(array_agg(${documentVersions.name} order by ${documentVersions.createdAt} desc))[1]`,
				})
				.from(documentVersions)
				.where(and(libraryVersion(a), gt(documentVersions.createdAt, since)))
				.groupBy(sql`1`)
				.orderBy(sql`1 desc`)
				.limit(limit);
			const log = await tx
				.select({
					key: matterEntries.id,
					id: matters.id,
					title: matters.title,
					kind: matterEntries.kind,
					at: matterEntries.createdAt,
				})
				.from(matterEntries)
				.innerJoin(matters, eq(matters.id, matterEntries.matterId))
				.where(
					and(
						matterReadable(a, matters.id),
						gt(matterEntries.createdAt, since),
					),
				)
				.orderBy(desc(matterEntries.createdAt))
				.limit(limit);
			const met = await tx
				.select({
					id: meetings.id,
					title: meetings.title,
					approvedAt: meetings.approvedAt,
					minutesAt: meetings.minutesApprovedAt,
				})
				.from(meetings)
				.where(
					and(
						or(readable(a), staff(a)),
						isNull(meetings.cancelledAt),
						isNotNull(meetings.approvedAt),
						or(
							gt(meetings.approvedAt, since),
							gt(meetings.minutesApprovedAt, since),
						),
					),
				);
			const rows: Activity[] = [
				...paid.map((row) => ({
					key: `payment ${row.day}`,
					id: row.n === 1 ? row.id : null,
					kind: "payment" as const,
					at: row.at,
					title:
						row.n === 1 ? "1 payment recorded" : `${row.n} payments recorded`,
					note: formatAmount(Number(row.cents)),
				})),
				...bills.map((row) => ({
					key: `bill ${row.day}`,
					id: row.n === 1 ? row.id : null,
					kind: "bill" as const,
					at: row.at,
					title: row.n === 1 ? `Paid ${row.payee}` : `${row.n} bills paid`,
					note: formatAmount(Number(row.cents)),
				})),
				...files.map((row) => ({
					key: `document ${row.day}`,
					id: null,
					kind: "document" as const,
					at: row.at,
					title:
						row.n === 1
							? `${row.name} added`
							: `${row.name} and ${row.n - 1} more added`,
				})),
				...log.map((row) => ({
					key: row.key,
					id: row.id,
					kind: "matter" as const,
					at: row.at,
					title: row.title,
					note: entryKinds[row.kind],
				})),
				...met.flatMap((row) =>
					[
						{ at: row.minutesAt, note: "Minutes released" },
						{ at: row.approvedAt, note: "Meeting approved" },
					].flatMap(({ at, note }) =>
						at
							? [
									{
										key: `${row.id} ${note}`,
										id: row.id,
										kind: "meeting" as const,
										at,
										title: row.title,
										note,
									},
								]
							: [],
					),
				),
			];
			return rows
				.sort((x, y) => y.at.getTime() - x.at.getTime())
				.slice(0, limit);
		},
		{ isolationLevel: "repeatable read", accessMode: "read only" },
	);
}
