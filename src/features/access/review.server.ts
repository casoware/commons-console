import { and, asc, eq, type SQL, sql } from "drizzle-orm";
import { z } from "zod";
import {
	accessGrants as grants,
	propertyRelationships as links,
	offices,
	people,
	properties,
	officeTerms as terms,
	user,
} from "#/db/schema";
import { defineJob } from "#/integrations/jobs/types";
import type { NotificationInput } from "#/integrations/notifications/notifications.server";
import type { NoticeKey } from "../notifications/catalog";
import { wants } from "../notifications/choices.server";
import { type Database, today, zone } from "../properties/access.server";
import {
	type Actor,
	can,
	enrolled,
	inForce,
	ownCan,
} from "./access-sql.server";

// Nothing here ends access. It finds what somebody has to decide about.
export const termDue = sql<boolean>`(${terms.revokedAt} is null and ${terms.endsAt} is null and coalesce(${terms.expectedEnd}<=statement_timestamp(),false))`;
// Only a board term has an expected end of its own. On every other right it is
// the end the right had before rights stopped ending by themselves, and nobody
// knows whether it was meant as temporary. Somebody decides that at once.
export const grantDue = sql<boolean>`(${grants.revokedAt} is null and ${grants.endsAt} is null
 and coalesce(${grants.role}<>'board' or ${grants.expectedEnd}<=statement_timestamp(),false) and ${grants.expectedEnd} is not null)`;
export const linkDue = sql<boolean>`(${links.endsOn} is null and coalesce(${links.expectedEnd}<=${today},false))`;

/**
 * What waits for a decision of this person, for the overview. Somebody who acts
 * for an office also sees what they decide in their personal account.
 */
export async function dueDecisions(db: Database, a: Actor) {
	const manage = ownCan(a, "access.manage");
	const seats = await db
		.select({
			id: terms.id,
			office: offices.title,
			name: user.name,
			expectedEnd: terms.expectedEnd,
			zone: sql<string>`${zone}`,
		})
		.from(terms)
		.innerJoin(offices, eq(offices.id, terms.officeId))
		.innerJoin(user, eq(user.id, terms.userId))
		.where(and(manage, termDue))
		.orderBy(asc(terms.expectedEnd), asc(offices.title));
	const rights = await db
		.select({
			holder: sql<string>`coalesce(${offices.title},${user.name},'Website visitors')`,
			count: sql<number>`count(*)::int`,
		})
		.from(grants)
		.leftJoin(offices, eq(offices.id, grants.officeId))
		.leftJoin(user, eq(user.id, grants.userId))
		.where(and(manage, grantDue))
		.groupBy(grants.officeId, grants.userId, offices.title, user.name)
		.orderBy(sql`1`);
	const property = { propertyId: links.propertyId };
	const decides = (may: typeof can) =>
		sql<boolean>`(${may(a, "properties.view", property)} and ${may(a, "properties.correct", property)})`;
	const homes = await db
		.select({
			id: links.id,
			propertyId: links.propertyId,
			street: properties.streetAddress,
			name: people.name,
			role: links.role,
			expectedEnd: links.expectedEnd,
			here: decides(can),
		})
		.from(links)
		.innerJoin(properties, eq(properties.id, links.propertyId))
		.innerJoin(people, eq(people.id, links.personId))
		.where(and(linkDue, decides(ownCan)))
		.orderBy(asc(links.expectedEnd), asc(properties.streetAddress));
	// Only a person can hold the right to manage access.
	return { seats, rights, homes, here: !a.officeId };
}
export type DueDecisions = Awaited<ReturnType<typeof dueDecisions>>;

type Tx = Parameters<Parameters<Database["transaction"]>[0]>[0];
export type Notify = (
	tx: Tx,
	input: NotificationInput,
	channels: "email"[],
) => Promise<unknown>;
// People in office may not sign in for weeks, so it also goes out by email,
// unless they turned that off.
export const notify: Notify = async (tx, input, channels) => {
	const { createNotificationInTransaction } = await import(
		"#/integrations/notifications/transaction.server"
	);
	return createNotificationInTransaction(tx, input, channels);
};

// Everyone who can act on it, by a right of their own or of an office they hold.
export const holders = (action: string) => sql`(
 select g.user_id as id from access_grant g where g.action=${action} and g.user_id is not null
 and g.property_id is null and g.mailbox_id is null and ${inForce("g")}
 union select t.user_id from access_grant g join office o on o.id=g.office_id and o.kind=g.role
 join office_term t on t.office_id=o.id and ${inForce("t")}
 where g.action=${action} and g.property_id is null and g.mailbox_id is null and ${inForce("g")})`;

// Says that a decision is due when it falls due, and again each month until
// somebody made it. Names and dates stay in the application.
export async function remindReviews(
	db: Database,
	send: Notify = notify,
	address?: string,
) {
	const base =
		address ?? (await import("#/env")).env.APP_BASE_URL.replace(/\/$/, "");
	return db.transaction(async (tx) => {
		// Two runs at once would ask twice.
		await tx.execute(sql`select pg_advisory_xact_lock(435975, 2)`);
		const readers = async (action: string, notice: NoticeKey) =>
			(
				await tx.execute<{ id: string; email: boolean }>(
					sql`select h.id, ${wants(sql`h.id`, notice, "email")} as email from ${holders(action)} h
 where ${enrolled(sql`h.id`)} and ${wants(sql`h.id`, notice, "app")} order by 1`,
				)
			).rows;
		const waiting = (due: SQL, last: SQL) =>
			sql`${due} and (${last} is null or ${last}<=statement_timestamp()-interval '30 days')`;
		let sent = 0;
		const ask = async (
			to: { id: string; email: boolean }[],
			input: Omit<NotificationInput, "recipientId">,
		) => {
			for (const { id, email } of to)
				await send(tx, { ...input, recipientId: id }, email ? ["email"] : []);
			sent += to.length;
		};
		const administrators = await readers("access.manage", "access.review");
		if (administrators.length) {
			const now = { remindedAt: sql`statement_timestamp()` };
			const seats = await tx
				.update(terms)
				.set(now)
				.where(waiting(termDue, sql`${terms.remindedAt}`))
				.returning({ id: terms.id });
			if (seats.length)
				await ask(administrators, {
					type: "access.term",
					title: "A term of office is past its expected end",
					body: [
						`Nobody lost access. ${seats.length === 1 ? "One term waits" : `${seats.length} terms wait`} for a decision: extend it, appoint the person again or a successor, or end it.`,
						`Open Offices and access: ${base}/app/access`,
					].join("\n\n"),
				});
			const rights = await tx
				.update(grants)
				.set(now)
				.where(waiting(grantDue, sql`${grants.remindedAt}`))
				.returning({ id: grants.id });
			if (rights.length)
				await ask(administrators, {
					type: "access.review",
					title: "Rights wait for a decision",
					body: [
						`Nobody lost access. ${rights.length === 1 ? "One right" : `${rights.length} rights`} had an end date that no longer applies by itself, or ${rights.length === 1 ? "belongs" : "belong"} to a board term past its expected end. Decide whether to keep or end ${rights.length === 1 ? "it" : "them"}.`,
						`Open Offices and access: ${base}/app/access`,
					].join("\n\n"),
				});
		}
		const clerks = await readers("properties.correct", "properties.review");
		if (clerks.length) {
			const homes = await tx
				.update(links)
				.set({ remindedAt: sql`statement_timestamp()` })
				.where(waiting(linkDue, sql`${links.remindedAt}`))
				.returning({ id: links.id });
			if (homes.length)
				await ask(clerks, {
					type: "properties.review",
					title: "A tenancy or other relationship is past its expected end",
					body: [
						`Nobody lost access. ${homes.length === 1 ? "One relationship" : `${homes.length} relationships`} to a home ${homes.length === 1 ? "was" : "were"} expected to end by now. Record the end if it ended, or set a new expected end.`,
						`Open the overview: ${base}/app`,
					].join("\n\n"),
				});
		}
		return sent;
	});
}

export const accessReview = defineJob({
	payload: z.strictObject({}),
	queue: {
		expireInSeconds: 90,
		deleteAfterSeconds: 86400,
		retryDelay: 30,
		retryLimit: 1,
	},
	async handler() {
		try {
			const { db } = await import("#/db");
			await remindReviews(db);
			return {};
		} catch {
			throw new Error("Access reminders unavailable");
		}
	},
});
