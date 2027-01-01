import { and, eq, isNull, or, sql } from "drizzle-orm";
import { accessGrants as grants, mailboxes, offices, user } from "#/db/schema";
import {
	type Actor,
	active,
	can,
	enrolled,
	holds,
	holdsIn,
} from "#/features/access/access-sql.server";
import { PublicError } from "#/lib/public-error";
import type { publications } from "../site/schema";
import type { Database } from "../site/site.server";
import type { submissions } from "./schema";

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
	// An office that gives the right, so whoever holds it can open what arrives.
	const places = await db
		.selectDistinct({ id: offices.id, title: offices.title })
		.from(offices)
		.innerJoin(grants, eq(offices.id, grants.officeId))
		.where(
			and(
				allowed,
				active(grants),
				eq(grants.action, "forms.review"),
				sql`${grants.mailboxId} is null and ${grants.propertyId} is null`,
			),
		)
		.orderBy(offices.title);
	const [any] = await db
		.select({ ok: allowed })
		.from(sql`(values(1)) as check_access`);
	const boxes = await db
		.select({ id: mailboxes.id, title: mailboxes.title })
		.from(mailboxes)
		.where(
			and(
				allowed,
				isNull(mailboxes.retiredAt),
				can(actor, "mailbox.manage", { mailboxId: mailboxes.id }),
				can(actor, "mailbox.view", { mailboxId: mailboxes.id }),
			),
		)
		.orderBy(mailboxes.title);
	if (!any.ok) return [];
	return [
		{ id: "everyone", label: "Everyone who may review submissions" },
		...places.map((p) => ({
			id: `office:${p.id}`,
			label: `Office · ${p.title}`,
		})),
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
const parts = (route: string): Route => ({
	reviewerId: route.startsWith("person:") ? route.slice(7) : null,
	mailboxId: route.startsWith("mailbox:") ? route.slice(8) : null,
	routeOfficeId: route.startsWith("office:") ? route.slice(7) : null,
	routeEveryone: route === "everyone",
});
/** The same as one word, for a query on a form or a submission. */
export const routeOf = (
	t: typeof publications | typeof submissions,
) => sql<string>`case when ${t.routeEveryone} then 'everyone' else
 coalesce('person:'||${t.reviewerId},'mailbox:'||${t.mailboxId}::text,'office:'||${t.routeOfficeId}::text,'') end`;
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
	return parts(route);
}

export type Route = Pick<
	typeof submissions.$inferSelect,
	"reviewerId" | "mailboxId" | "routeOfficeId" | "routeEveryone"
>;
/**
 * Accounts that can open a submission with this route now, as `reviewer` decides
 * it for a session: in their own name or for an office they hold.
 */
export async function reviewers(
	db: Pick<Database, "select">,
	{ reviewerId, mailboxId, routeOfficeId, routeEveryone }: Route,
	only?: string,
) {
	const review = "forms.review";
	const own = holds(user.id, "person", review);
	const serving = holds(user.id, "office", review);
	const inbox = (as: "person" | "office") =>
		holds(user.id, as, "mailbox.view", { mailboxId: mailboxId ?? "" });
	const receives = reviewerId
		? and(eq(user.id, reviewerId), own)
		: mailboxId
			? or(and(own, inbox("person")), and(serving, inbox("office")))
			: routeOfficeId
				? holdsIn(user.id, review, sql`${routeOfficeId}::uuid`)
				: routeEveryone
					? or(own, serving)
					: null;
	if (!receives) return [];
	return db
		.select({ id: user.id, name: user.name, email: user.email })
		.from(user)
		.where(
			and(only ? eq(user.id, only) : undefined, enrolled(user.id), receives),
		)
		.orderBy(user.name, user.id);
}
/**
 * Who gets an email about a new submission: the people the form names, or with
 * a route to an office or to everyone, whoever that is at this moment.
 */
export async function recipients(
	db: Pick<Database, "select">,
	route: Route,
	chosen: string[],
	sender?: string | null,
) {
	if (!route.routeOfficeId && !route.routeEveryone) return chosen;
	return (await reviewers(db, route))
		.map((row) => row.id)
		.filter((id) => id !== sender);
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
