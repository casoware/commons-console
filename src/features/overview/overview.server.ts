import { and, asc, count, eq, gt, inArray, isNull, or, sql } from "drizzle-orm";
import {
	bankTransactions,
	heldMail,
	mailboxes,
	mailQuarantine,
	meetings,
	payables,
	submissions,
} from "#/db/schema";
import { type Actor, can, ownCan } from "../access/access-sql.server";
import { openBankLine } from "../accounting/statement-book.server";
import { reviewer } from "../forms/visibility.server";
import { right } from "../mail/rights.server";
import { readable, staff } from "../meetings/meetings.server";
import { type Database, zone } from "../properties/access.server";
import { approvalProblem } from "../vendors/approval";
import { standing } from "../vendors/approval.server";
import { rights } from "../vendors/rights.server";

/**
 * What waits for this person, for the overview. Each count follows the rule of
 * the screen it links to, so nobody is told about a record they cannot open.
 */
export async function waiting(db: Database, a: Actor) {
	return db.transaction(
		async (tx) => {
			const [forms] = await tx
				.select({ n: count() })
				.from(submissions)
				.where(
					and(
						reviewer(a),
						inArray(submissions.status, ["submitted", "answered"]),
					),
				);
			const [bank] = await tx
				.select({ n: count() })
				.from(bankTransactions)
				.where(and(can(a, "accounting.view"), openBankLine));
			const review = rights(a).review;
			const bills = await tx
				.select({ id: payables.id, cents: payables.cents })
				.from(payables)
				.where(and(review, eq(payables.state, "review")));
			let blocked = 0;
			if (bills.length) {
				const own = await standing(tx, a, review);
				const cents = new Map(bills.map((bill) => [bill.id, bill.cents]));
				for (const { id, ...fact } of await own.facts())
					if (
						approvalProblem({ cents: cents.get(id) ?? 0, ...fact }, own.limits)
					)
						blocked++;
			}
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
			return {
				forms: forms.n,
				bank: bank.n,
				bills: bills.length - blocked,
				otherBills: blocked,
				meeting: meeting ?? null,
				held: held.n,
				aside: aside.n,
			};
		},
		{ accessMode: "read only", isolationLevel: "repeatable read" },
	);
}
export type Waiting = Awaited<ReturnType<typeof waiting>>;
