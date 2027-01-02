// What owners owe, by home: the figures of the receivables page and the list
// behind them. All of it is read at one moment and from the same lines, so that
// no figure disagrees with the list or with the ledger.
import { and, desc, eq, isNotNull, isNull, sql } from "drizzle-orm";
import { db } from "#/db";
import { archiveRecords, association, properties } from "#/db/schema";
import { needsRight } from "#/features/access/rights";
import { type Actor, can } from "../access/access-sql.server";
import { fiscalYear } from "../accounting/fiscal";
import { shownCharges } from "../payments/late.server";
import { bucket, buckets, dayDistance, plusDays } from "../payments/model";
import { today } from "../properties/access.server";
import { homeNames } from "../properties/address";
import { type Range, stretches } from "../reports/periods";
import { billedOn, collectedOf } from "./collected.server";
import { roster, type Tx } from "./context.server";
import { isPayment, kindLabel, requireBilling, total } from "./model";
import { openInvoices } from "./open-invoices.server";

/** Days ahead in which an installment counts as due soon. */
const soon = 30;

/** The balances of the accounts that automatic posting uses for owners. */
async function ledger(tx: Tx, view: ReturnType<typeof sql<boolean>>) {
	const { rows } = await tx.execute<{ purpose: string; cents: string }>(sql`
 select m.purpose,coalesce(sum(case when l.side='debit' then l.cents else -l.cents end),0)::text as cents
 from (select distinct purpose,account_id from posting_mapping where purpose in ('receivables','unapplied','undeposited')) m
 join journal_line l on l.account_id=m.account_id where ${view} group by 1`);
	const of = (purpose: string) =>
		Number(rows.find((row) => row.purpose === purpose)?.cents ?? 0);
	return {
		owed: of("receivables"),
		credit: 0 - of("unapplied"),
		undeposited: of("undeposited"),
	};
}

export async function receivables(
	actor: Actor,
	asked: Partial<Range> = {},
	database: Pick<typeof db, "transaction"> = db,
) {
	const view = can(actor, "accounting.view");
	return database.transaction(
		async (tx) => {
			const [access] = await tx
				.select({
					today: sql<string>`${today}::text`,
					month: association.fiscalEndMonth,
					day: association.fiscalEndDay,
					post: can(actor, "accounting.post"),
					correct: can(actor, "accounting.correct"),
					approve: can(actor, "accounting.approve"),
					send: can(actor, "accounting.send"),
					export: can(actor, "accounting.export"),
					homes: can(actor, "properties.view"),
				})
				.from(association)
				.where(view);
			requireBilling(access, needsRight("accounting.view"));
			const fiscal = { month: access.month, day: access.day };
			const { standing, drafts, held, open } = await openInvoices(
				tx,
				view,
				access.today,
			);
			// Payments from before the association moved here.
			const earlier = await tx
				.selectDistinctOn([archiveRecords.propertyId], {
					propertyId: archiveRecords.propertyId,
					on: archiveRecords.day,
					cents: archiveRecords.cents,
				})
				.from(archiveRecords)
				.where(
					and(
						view,
						eq(archiveRecords.category, "payment"),
						isNotNull(archiveRecords.propertyId),
						isNotNull(archiveRecords.cents),
						isNull(archiveRecords.undoneAt),
					),
				)
				.orderBy(archiveRecords.propertyId, desc(archiveRecords.day));
			const places = homeNames(
				await tx
					.select({
						id: properties.id,
						lot: properties.lotId,
						street: properties.streetAddress,
					})
					.from(properties)
					.where(view),
				{ lots: true },
			);
			// Who gets the bills now. Others know a home by who was billed.
			const owners = new Map(
				(
					await roster(
						tx,
						sql<boolean>`${view} and (${can(actor, "accounting.post")} or ${can(actor, "accounting.correct")})`,
					)
				).map((row) => [row.propertyId, row.recipient?.name]),
			);

			// Somebody without a home here has an account of their own.
			const keyOf = (row: { propertyId: string | null; payerId: string }) =>
				row.propertyId ?? row.payerId;
			const accounts = new Map<string, { home: boolean; name: string }>();
			for (const row of standing)
				if (!accounts.has(keyOf(row)))
					accounts.set(keyOf(row), {
						home: !!row.propertyId,
						name: row.snapshot.recipient.name,
					});
			for (const row of [...held].reverse())
				if (!accounts.has(keyOf(row)))
					accounts.set(keyOf(row), { home: !!row.propertyId, name: row.payer });

			const homes = [...accounts].map(([key, { home, name }]) => {
				const mine = open
					.filter((row) => keyOf(row) === key)
					.sort((a, b) => a.issued.localeCompare(b.issued));
				const parts = mine.flatMap((row) =>
					row.parts.filter((part) => part.remaining > 0),
				);
				const sum = (rows: typeof parts) =>
					total(rows.map((part) => part.remaining));
				const ahead = parts
					.filter((part) => part.age <= 0)
					.sort((a, b) => a.dueOn.localeCompare(b.dueOn));
				const received = held.filter(
					(row) => keyOf(row) === key && isPayment(row.kind),
				);
				const newest = received.at(-1);
				const before = earlier.find((row) => row.propertyId === key);
				const last = before && before.on > (newest?.on ?? "") ? before : newest;
				return {
					id: key,
					isHome: home,
					home: (home && places.get(key)) || name,
					owner: (home && owners.get(key)) || name,
					owes: sum(parts),
					pastDue: sum(parts.filter((part) => part.age > 0)),
					late: total([
						...parts.map((part) => (part.late ? part.remaining : 0)),
						// Late charges that came over as invoices of their own.
						...mine.map((row) => (row.onlyLate ? row.remaining : 0)),
					]),
					age: Math.max(0, ...parts.map((part) => part.age)),
					buckets: Object.fromEntries(
						buckets.map((name) => [
							name,
							sum(parts.filter((part) => bucket(part.age) === name)),
						]),
					) as Record<(typeof buckets)[number], number>,
					next: ahead[0]
						? {
								on: ahead[0].dueOn,
								soon: ahead[0].dueOn <= plusDays(access.today, soon),
							}
						: null,
					credit: total(
						held.filter((row) => keyOf(row) === key).map((row) => row.credit),
					),
					last: last ? { on: last.on, cents: last.cents ?? 0 } : null,
					invoices: mine,
				};
			});

			const waiting = held.filter((row) => row.waiting);
			const billed = await billedOn(tx, view, standing);
			// Early in a year nothing is billed yet. Then the last one says more.
			const year = fiscalYear(access.today, fiscal);
			const within = (range: Range) =>
				standing.filter(
					(row) => row.issueDate >= range.from && row.issueDate <= range.to,
				).length;
			const now = { from: year.startsOn, to: year.endsOn };
			const before = fiscalYear(plusDays(year.startsOn, -1), fiscal);
			const period =
				asked.from && asked.to && asked.from <= asked.to
					? { from: asked.from, to: asked.to }
					: within(now)
						? now
						: { from: before.startsOn, to: before.endsOn };
			const inside = (day: string, range: Range) =>
				day >= range.from && day <= range.to;
			// The months that are still to come stay out of the chart.
			const end = [
				access.today,
				...billed.map((row) => row.on).filter((day) => inside(day, period)),
			].sort();
			const shown = {
				from: period.from,
				to: [period.to, end.at(-1) ?? period.to].sort()[0],
			};
			const months = stretches(shown).map((range) => ({
				...range,
				billed: total(
					billed.filter((row) => inside(row.on, range)).map((row) => row.cents),
				),
				received: total(
					held
						.filter((row) => isPayment(row.kind) && inside(row.on, range))
						.map((row) => row.cents),
				),
			}));
			const sum = (of: (home: (typeof homes)[number]) => number) =>
				total(homes.map(of));
			const totals = {
				owed: sum((home) => home.owes),
				credit: sum((home) => home.credit),
				undeposited: total(waiting.map((row) => row.cents)),
			};
			return {
				access,
				fiscal,
				// The first day there is something to show for.
				first:
					[
						...standing.map((row) => row.issueDate),
						...held.map((row) => row.on),
					].sort()[0] ?? access.today,
				totals,
				// What the control accounts say about the same.
				ledger: await ledger(tx, view),
				pastDue: sum((home) => home.pastDue),
				late: sum((home) => home.late),
				aging: buckets.map((name) => ({
					name,
					cents: sum((home) => home.buckets[name]),
					homes: homes.filter((home) => home.buckets[name] > 0).length,
				})),
				waiting: {
					count: waiting.length,
					days: waiting[0] ? dayDistance(waiting[0].on, access.today) : 0,
					rows: waiting.slice(0, 3).map((row) => ({
						id: row.id,
						who: row.payer,
						home: row.propertyId ? (places.get(row.propertyId) ?? null) : null,
						label: kindLabel(row.kind),
						reference: row.reference,
						days: dayDistance(row.on, access.today),
						cents: row.cents,
					})),
				},
				drafts,
				period: {
					...period,
					asked: !!asked.from,
					...collectedOf(billed, period, access.today),
				},
				months,
				homes,
				lateCharges: await shownCharges(
					tx,
					view,
					standing.filter((row) => row.remaining > 0),
				),
			};
		},
		{ isolationLevel: "repeatable read", accessMode: "read only" },
	);
}
export type Receivables = Awaited<ReturnType<typeof receivables>>;
export type HomeRow = Receivables["homes"][number];
