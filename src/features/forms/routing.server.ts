import { and, eq, isNotNull, type SQLWrapper, sql } from "drizzle-orm";
import {
	delegations,
	accessGrants as grants,
	mailboxes,
	officeTerms as terms,
	user,
} from "#/db/schema";
import {
	type Actor,
	active,
	can,
	canQueued,
	type JobActor,
} from "#/features/access/access-sql.server";
import { PublicError } from "#/lib/public-error";
import type { Database } from "../site/site.server";

export async function destinations(
	db: Database,
	actor: Actor,
	permission: "forms.manage" | "forms.assign",
) {
	const allowed = can(actor, permission);
	const people = await db
		.selectDistinct({ id: user.id, name: user.name, email: user.email })
		.from(user)
		.innerJoin(grants, eq(user.id, grants.userId))
		.where(
			and(
				allowed,
				active(grants),
				eq(user.emailVerified, true),
				eq(user.twoFactorEnabled, true),
				eq(grants.action, "forms.review"),
				sql`${grants.mailboxId} is null and ${grants.propertyId} is null`,
			),
		)
		.orderBy(user.name);
	const boxes = await db
		.select({ id: mailboxes.id, title: mailboxes.title })
		.from(mailboxes)
		.where(
			and(
				allowed,
				can(actor, "mailbox.manage", { mailboxId: mailboxes.id }),
				can(actor, "mailbox.view", { mailboxId: mailboxes.id }),
			),
		)
		.orderBy(mailboxes.title);
	return [
		...people.map((p) => ({
			id: `person:${p.id}`,
			label: `${p.name} · ${p.email}`,
		})),
		...boxes.map((b) => ({
			id: `mailbox:${b.id}`,
			label: `Inbox · ${b.title}`,
		})),
	];
}
export async function resolveRoute(
	db: Database,
	actor: Actor,
	route: string,
	permission: "forms.manage" | "forms.assign",
) {
	if (
		route &&
		!(await destinations(db, actor, permission)).some((d) => d.id === route)
	)
		throw new PublicError("Destination unavailable");
	return {
		reviewerId: route.startsWith("person:") ? route.slice(7) : null,
		mailboxId: route.startsWith("mailbox:") ? route.slice(8) : null,
	};
}

type Route = { reviewerId: string | null; mailboxId: string | null };
/**
 * Accounts that can open a submission with this route now, as `reviewer` decides
 * it for a session: in their own name or for an office they hold.
 */
export async function reviewers(
	db: Pick<Database, "select" | "selectDistinct">,
	{ reviewerId, mailboxId }: Route,
	only?: string,
) {
	if (!reviewerId && !mailboxId) return [];
	const person = (id: SQLWrapper) => (only ? sql`${id}=${only}` : undefined);
	const acting: JobActor[] = mailboxId
		? [
				...(await db
					.selectDistinct({ userId: terms.userId, officeId: terms.officeId })
					.from(terms)
					.where(and(active(terms), person(terms.userId)))),
				...(await db
					.selectDistinct({
						userId: delegations.userId,
						officeId: terms.officeId,
					})
					.from(delegations)
					.innerJoin(terms, eq(terms.id, delegations.termId))
					.where(
						and(active(delegations), active(terms), person(delegations.userId)),
					)),
			]
		: [];
	const own = await db
		.selectDistinct({ userId: sql<string>`${grants.userId}` })
		.from(grants)
		.where(
			and(
				active(grants),
				eq(grants.action, "forms.review"),
				isNotNull(grants.userId),
				person(grants.userId),
			),
		);
	const found = [];
	for (const each of [...own, ...acting] as JobActor[]) {
		const inbox = mailboxId
			? canQueued(each, "mailbox.view", { mailboxId })
			: sql`false`;
		found.push(
			...(await db
				.select({ id: user.id, name: user.name, email: user.email })
				.from(user)
				.where(
					and(
						eq(user.id, each.userId),
						canQueued(each, "forms.review"),
						reviewerId === each.userId && !each.officeId ? undefined : inbox,
					),
				)),
		);
	}
	return [...new Map(found.map((row) => [row.id, row])).values()].sort((a, b) =>
		a.name.localeCompare(b.name),
	);
}
/** Whom a form with this route can tell, for somebody who may edit forms. */
export async function notifiable(db: Database, actor: Actor, route: string) {
	return reviewers(db, await resolveRoute(db, actor, route, "forms.manage"));
}
export async function resolveReviewers(
	db: Database,
	actor: Actor,
	route: string,
	chosen: string[],
) {
	const known = await notifiable(db, actor, route);
	if (chosen.some((id) => !known.some((row) => row.id === id)))
		throw new PublicError("Reviewer unavailable");
	return [...new Set(chosen)];
}
