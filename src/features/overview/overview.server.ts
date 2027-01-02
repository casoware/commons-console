import {
	and,
	asc,
	count,
	eq,
	gt,
	inArray,
	isNull,
	ne,
	or,
	sql,
} from "drizzle-orm";
import {
	bankTransactions,
	heldMail,
	mailboxes,
	mailQuarantine,
	matters,
	meetings,
	notifications,
	payables,
	publications,
	submissions,
	workItems,
} from "#/db/schema";
import {
	type Actor,
	can,
	inOffice,
	ownCan,
	verified,
} from "../access/access-sql.server";
import { reviewBankLine } from "../accounting/statement-book.server";
import { reviewer } from "../forms/visibility.server";
import { glance } from "../mail/inbox.server";
import { right } from "../mail/rights.server";
import { readable, staff, works } from "../meetings/meetings.server";
import { type Database, dayOf, today, zone } from "../properties/access.server";
import { requestCounts } from "../properties/requests.server";
import { approvalProblem } from "../vendors/approval";
import { standing } from "../vendors/approval.server";
import { rights } from "../vendors/rights.server";

type Tx = Parameters<Parameters<Database["transaction"]>[0]>[0];
const inReview = ["submitted", "answered"] as const;
// Tasks of the checklists and the next steps of matters, for an office of this
// person. Who may see the task or the matter decides, as on those screens.
const mine = (a: Actor) =>
	a.officeId
		? and(
				works(a),
				inOffice(a, workItems.officeId),
				ne(workItems.status, "complete"),
			)
		: sql<boolean>`false`;
// The bills in review that this person could decide, and how many they cannot.
async function decidable(tx: Tx, a: Actor) {
	const review = rights(a).review;
	const bills = await tx
		.select({
			id: payables.id,
			cents: payables.cents,
			payee: payables.payee,
			dueOn: payables.dueDate,
		})
		.from(payables)
		.where(and(review, eq(payables.state, "review")))
		.orderBy(asc(payables.dueDate), asc(payables.payee));
	if (!bills.length) return { open: bills, blocked: 0 };
	const own = await standing(tx, a, review);
	const facts = new Map(
		(await own.facts()).map(({ id, ...fact }) => [id, fact]),
	);
	const open = bills.filter(({ id, cents }) => {
		const fact = facts.get(id);
		return !fact || !approvalProblem({ cents, ...fact }, own.limits);
	});
	return { open, blocked: bills.length - open.length };
}
const snapshot = {
	accessMode: "read only",
	isolationLevel: "repeatable read",
} as const;

/**
 * What waits for this person, for the overview and the numbers in the menu. Each
 * count follows the rule of the screen it links to, so nobody is told about a
 * record they cannot open.
 */
export async function waiting(db: Database, a: Actor) {
	return db.transaction(async (tx) => {
		const [forms] = await tx
			.select({ n: count() })
			.from(submissions)
			.where(and(reviewer(a), inArray(submissions.status, [...inReview])));
		const [bank] = await tx
			.select({
				n: count(),
				// When the application last matched what is clear, at the association.
				at: sql<
					string | null
				>`(select ${dayOf(sql`ran_at`)} from bank_matching where active and ${can(a, "accounting.view")})::text`,
			})
			.from(bankTransactions)
			.where(and(can(a, "accounting.view"), reviewBankLine));
		const bills = await decidable(tx, a);
		const [tasks] = await tx
			.select({ n: count() })
			.from(workItems)
			.where(mine(a));
		const mail = await glance(tx, a, 0);
		const [meeting] = await tx
			.select({
				title: meetings.title,
				startsAt: meetings.startsAt,
				approved: sql<boolean>`${meetings.approvedAt} is not null`,
				zone: sql<string>`${zone}`,
			})
			.from(meetings)
			.where(
				and(
					or(readable(a), staff(a)),
					isNull(meetings.cancelledAt),
					gt(meetings.startsAt, sql`statement_timestamp()`),
				),
			)
			.orderBy(asc(meetings.startsAt))
			.limit(1);
		// An administrator holds this right as a person. The screen opens in the
		// personal account.
		const [held] = await tx
			.select({ n: count() })
			.from(heldMail)
			.where(and(ownCan(a, "access.manage"), eq(heldMail.state, "held")));
		const [aside] = await tx
			.select({ n: count() })
			.from(mailQuarantine)
			.innerJoin(mailboxes, eq(mailboxes.id, mailQuarantine.mailboxId))
			.where(
				and(
					right(a, "manage", mailboxes.id),
					inArray(mailQuarantine.state, ["waiting", "retry"]),
				),
			);
		const requests = await requestCounts(tx, a);
		return {
			requests: requests.open,
			ownRequests: requests.own,
			forms: forms.n,
			bank: bank.n,
			bankAt: bank.at,
			bills: bills.open.length,
			otherBills: bills.blocked,
			tasks: tasks.n,
			unassigned: mail.unassigned.count,
			mine: mail.mine.count,
			meeting: meeting ?? null,
			held: held.n,
			aside: aside.n,
		};
	}, snapshot);
}
/** Notices this person has not read. */
export const unread = (db: Database, a: Actor) =>
	db.$count(
		notifications,
		and(
			eq(notifications.recipientId, a.userId),
			isNull(notifications.readAt),
			verified(a),
		),
	);
/** The records behind those counts that have this person's name on them. */
export async function assignedWork(db: Database, a: Actor) {
	return db.transaction(async (tx) => {
		const mail = await glance(tx, a);
		const tasks = await tx
			.select({
				id: workItems.id,
				title: workItems.title,
				status: workItems.status,
				dueOn: workItems.dueOn,
				late: sql<boolean>`coalesce(${workItems.dueOn}<${today},false)`,
				matterId: workItems.matterId,
				matter: matters.title,
				meeting: meetings.title,
				year: workItems.year,
			})
			.from(workItems)
			.leftJoin(matters, eq(matters.id, workItems.matterId))
			.leftJoin(meetings, eq(meetings.id, workItems.meetingId))
			.where(mine(a))
			.orderBy(asc(workItems.dueOn), asc(workItems.title));
		const forms = await tx
			.select({
				id: submissions.id,
				title: publications.title,
				status: submissions.status,
				dueOn: submissions.dueOn,
				late: sql<boolean>`coalesce(${submissions.dueOn}<${today},false)`,
			})
			.from(submissions)
			.innerJoin(publications, eq(publications.id, submissions.revisionId))
			.where(
				and(
					reviewer(a),
					eq(submissions.handlerId, a.userId),
					inArray(submissions.status, [...inReview, "requested"]),
				),
			)
			.orderBy(asc(submissions.dueOn), asc(submissions.createdAt));
		const bills = (await decidable(tx, a)).open;
		return { mail, tasks, forms, bills };
	}, snapshot);
}
export type AssignedWork = Awaited<ReturnType<typeof assignedWork>>;
export type Waiting = Awaited<ReturnType<typeof waiting>>;
