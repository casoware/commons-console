import {
	and,
	asc,
	eq,
	inArray,
	isNotNull,
	isNull,
	ne,
	or,
	sql,
} from "drizzle-orm";
import {
	invoices,
	matters,
	meetings,
	offices,
	officeTerms,
	payables,
	publications,
	submissions,
	user,
	vendors,
	workItems,
} from "#/db/schema";
import { type Actor, can, inForce, ownCan } from "../access/access-sql.server";
import { formatAmount } from "../accounting/journal";
import { balances } from "../billing/context.server";
import { homeInvoice } from "../billing/read.server";
import { visible as submitted } from "../forms/visibility.server";
import { type Database, dayOf, zone } from "../properties/access.server";
import { recordedAddress } from "../properties/address";
import type { Field } from "../site/input";
import { rights } from "../vendors/rights.server";
import { readable, staff, works } from "./meetings.server";

export type DateKind = "meeting" | "task" | "due" | "bill" | "closing" | "term";
/** Something on a civil day of the association. */
export type DateRow = {
	key: string;
	// The record it opens. A sum of several has none.
	id: string | null;
	kind: DateKind;
	day: string;
	time?: string;
	title: string;
	note?: string;
	// An invoice of their own home, which the resident screen shows.
	own?: true;
};

/**
 * Meetings, tasks with their deadlines, due dates of invoices and bills, closings
 * of homes, and the ends of office terms between two days. Each list follows the rule of the
 * screen that shows its records, so nobody sees a date of a record they cannot
 * open there.
 */
export async function datesBetween(
	db: Database,
	a: Actor,
	{ from, to }: { from: string; to: string },
): Promise<DateRow[]> {
	return db.transaction(
		async (tx) => {
			const within = (day: ReturnType<typeof sql>) =>
				sql<boolean>`${day} between ${from}::date and ${to}::date`;
			const met = await tx
				.select({
					id: meetings.id,
					title: meetings.title,
					location: meetings.location,
					approved: sql<boolean>`${meetings.approvedAt} is not null`,
					day: dayOf(meetings.startsAt),
					time: sql<string>`to_char(${meetings.startsAt} at time zone ${zone},'FMHH12:MI AM')`,
				})
				.from(meetings)
				.where(
					and(
						or(readable(a), staff(a)),
						isNull(meetings.cancelledAt),
						within(sql`(${meetings.startsAt} at time zone ${zone})::date`),
					),
				)
				.orderBy(asc(meetings.startsAt));
			const tasks = await tx
				.select({
					id: workItems.id,
					title: workItems.title,
					day: sql<string>`${workItems.dueOn}::text`,
					about: sql<
						string | null
					>`coalesce(${matters.title},${meetings.title},${workItems.year}::text)`,
					matterId: workItems.matterId,
					office: offices.title,
				})
				.from(workItems)
				.leftJoin(matters, eq(matters.id, workItems.matterId))
				.leftJoin(meetings, eq(meetings.id, workItems.meetingId))
				.leftJoin(offices, eq(offices.id, workItems.officeId))
				.where(
					and(
						works(a),
						ne(workItems.status, "complete"),
						isNotNull(workItems.dueOn),
						within(sql`${workItems.dueOn}`),
					),
				)
				.orderBy(asc(workItems.dueOn), asc(workItems.title));
			// One line for each day for whoever keeps the books, and the invoices
			// of their own homes for everybody else.
			const books = can(a, "accounting.view");
			const billed = await balances(
				tx,
				sql<boolean>`${invoices.entryId} is not null and ${invoices.voidEntryId} is null and (${books} or ${homeInvoice(a)})
 and exists(select 1 from jsonb_array_elements(${invoices.installments}) part where (part->>'dueOn') between ${from} and ${to})`,
			);
			const [access] = (
				await tx.execute<{ books: boolean }>(sql`select ${books} as books`)
			).rows;
			const open = billed.flatMap((bill) =>
				bill.installments
					.filter(
						(part) =>
							part.remaining > 0 && part.dueOn >= from && part.dueOn <= to,
					)
					.map((part) => ({ ...part, number: bill.displayNumber })),
			);
			const dues: DateRow[] = access.books
				? [...new Set(open.map((part) => part.dueOn))].map((day) => {
						const parts = open.filter((part) => part.dueOn === day);
						return {
							key: `due ${day}`,
							id: null,
							kind: "due",
							day,
							title:
								parts.length === 1
									? "1 invoice due"
									: `${parts.length} invoices due`,
							note: `${formatAmount(parts.reduce((n, part) => n + part.remaining, 0))} open`,
						};
					})
				: open.map((part) => ({
						key: `due ${part.invoiceId} ${part.position}`,
						id: null,
						kind: "due",
						day: part.dueOn,
						title: `Invoice ${part.number} due`,
						note: `${formatAmount(part.remaining)} open`,
						own: true,
					}));
			const bills = await tx
				.select({
					id: payables.id,
					payee: sql<string>`coalesce(${vendors.displayName},${payables.payee})`,
					cents: payables.cents,
					day: sql<string>`${payables.dueDate}::text`,
				})
				.from(payables)
				.leftJoin(vendors, eq(vendors.id, payables.vendorId))
				.where(
					and(
						rights(a).bills,
						inArray(payables.state, ["review", "approved", "partial"]),
						within(sql`${payables.dueDate}`),
					),
				)
				.orderBy(asc(payables.dueDate));
			const terms = await tx
				.select({
					id: officeTerms.id,
					office: offices.title,
					name: user.name,
					day: dayOf(officeTerms.expectedEnd),
					at: sql<string>`${officeTerms.expectedEnd}::text`,
				})
				.from(officeTerms)
				.innerJoin(offices, eq(offices.id, officeTerms.officeId))
				.innerJoin(user, eq(user.id, officeTerms.userId))
				.where(
					and(
						or(ownCan(a, "access.manage"), eq(officeTerms.userId, a.userId)),
						sql`${officeTerms.id} in (select t.id from office_term t where ${inForce("t")})`,
						within(
							sql`(${officeTerms.expectedEnd} at time zone ${zone})::date`,
						),
					),
				)
				.orderBy(asc(offices.title), asc(user.name));
			// Terms of one election end together.
			const ends = [...new Set(terms.map((row) => row.at))].map((at) =>
				terms.filter((row) => row.at === at),
			);
			// The day that the people who sell or buy a home gave.
			const requests = await tx
				.select({
					id: submissions.id,
					answers: submissions.answers,
					fields: publications.fields,
				})
				.from(submissions)
				.innerJoin(publications, eq(publications.id, submissions.revisionId))
				.where(
					and(
						or(submitted(a), can(a, "forms.assign")),
						eq(publications.template, "closing"),
						ne(submissions.status, "denied"),
					),
				);
			const closings = requests.flatMap(({ id, answers, fields }) => {
				const answer = (which: (field: Field) => boolean) => {
					const field = fields.find(which);
					return answers.find((one) => one.field === field?.id);
				};
				const day = answer(
					(field) => field.type === "date" && /closing/i.test(field.label),
				)?.value;
				const home =
					answer((field) => field.type === "property") ??
					answer((field) => /address/i.test(field.label));
				return day && day >= from && day <= to
					? [
							{
								id,
								day,
								home: home?.propertyId
									? recordedAddress(home.value)
									: home?.value,
							},
						]
					: [];
			});
			const rows: DateRow[] = [
				...met.map((row) => ({
					key: row.id,
					id: row.id,
					kind: "meeting" as const,
					day: row.day,
					time: row.time,
					title: row.title,
					note:
						[row.location, !row.approved && "Not approved yet"]
							.filter(Boolean)
							.join(" · ") || undefined,
				})),
				...tasks.map((row) => ({
					key: row.id,
					id: row.matterId ?? row.id,
					kind: "task" as const,
					day: row.day,
					title: row.title,
					note:
						[row.about, row.office].filter(Boolean).join(" · ") || undefined,
				})),
				...dues,
				...bills.map((row) => ({
					key: row.id,
					id: row.id,
					kind: "bill" as const,
					day: row.day,
					title: `Pay ${row.payee}`,
					note: formatAmount(row.cents),
				})),
				...closings.map((row) => ({
					key: row.id,
					id: row.id,
					kind: "closing" as const,
					day: row.day,
					title: row.home ? `Closing of ${row.home}` : "Closing of a home",
				})),
				...ends.map((rows) => ({
					key: rows[0].id,
					id: null,
					kind: "term" as const,
					day: rows[0].day,
					title:
						rows.length === 1
							? `Term as ${rows[0].office} ends`
							: `${rows.length} office terms end`,
					note:
						rows.length === 1
							? rows[0].name
							: [...new Set(rows.map((row) => row.office))].join(", "),
				})),
			];
			return rows.sort((x, y) => x.day.localeCompare(y.day));
		},
		{ isolationLevel: "repeatable read", accessMode: "read only" },
	);
}
