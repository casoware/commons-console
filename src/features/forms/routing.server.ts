import { and, eq, sql } from "drizzle-orm";
import { accessGrants as grants, mailboxes, user } from "#/db/schema";
import { type Actor, active, can } from "#/features/access/access.server";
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
		throw new Error("Destination unavailable");
	return {
		reviewerId: route.startsWith("person:") ? route.slice(7) : null,
		mailboxId: route.startsWith("mailbox:") ? route.slice(8) : null,
	};
}
