// What people ask the board about their homes: access to a home they were
// invited to, and a change of their contact details. Jobs use this file, so it
// must not reach the web server runtime.
import { and, eq, isNull, type SQLWrapper, sql } from "drizzle-orm";
import { z } from "zod";
import { user } from "#/db/schema";
import { defineJob } from "#/integrations/jobs/types";
import { type Actor, can, enrolled, holds } from "../access/access-sql.server";
import { type Notify, notify } from "../access/review.server";
import { wants } from "../notifications/choices.server";
import { type Database, globalManager, pendingCheck } from "./access.server";
import { shortAddress } from "./address";
import { type Capacity, capacities } from "./capacity";
import {
	contactCorrections as corrections,
	invitations as invites,
	propertyRelationships as links,
	people,
	properties,
} from "./schema";

type Tx = Parameters<Parameters<Database["transaction"]>[0]>[0];

export const claimWaits = sql<boolean>`(${invites.claimedAt} is not null and ${pendingCheck})`;
export const correctionWaits = isNull(corrections.reviewedAt);
/** Who may decide. Nobody decides about their own, and that is checked too. */
export const mayApprove = (a: Actor, propertyId: SQLWrapper) =>
	and(
		can(a, "properties.view", { propertyId }),
		can(a, "properties.approve", { propertyId }),
	);

/**
 * How many requests this person can decide, and how many of their own wait for
 * somebody else. The same rules fill the page.
 */
export async function requestCounts(
	db: Pick<Database, "select">,
	a: Actor,
): Promise<{ open: number; own: number }> {
	const split = (asker: SQLWrapper) => ({
		open: sql<number>`(count(*) filter (where ${asker}<>${a.userId}))::int`,
		own: sql<number>`(count(*) filter (where ${asker}=${a.userId}))::int`,
	});
	const [claims] = await db
		.select(split(invites.userId))
		.from(invites)
		.innerJoin(user, eq(user.id, invites.userId))
		.innerJoin(links, eq(links.id, invites.relationshipId))
		.innerJoin(people, eq(people.id, links.personId))
		.innerJoin(properties, eq(properties.id, links.propertyId))
		.where(and(claimWaits, mayApprove(a, links.propertyId)));
	const [changes] = await db
		.select(split(corrections.createdBy))
		.from(corrections)
		.where(and(correctionWaits, globalManager(a)));
	return {
		open: claims.open + changes.open,
		own: claims.own + changes.own,
	};
}

/**
 * Take this before recording a request. The digest then sees every request up to
 * its own moment, and the next one starts there.
 */
export const lockRequests = (tx: Pick<Database, "execute">) =>
	tx.execute(sql`select pg_advisory_xact_lock(435975, 3)`);

const address = async () =>
	(await import("#/env")).env.APP_BASE_URL.replace(/\/$/, "");
const clean = (text: string) => text.replace(/[<>\p{Cc}]+/gu, " ").trim();
const listed = 20;

/**
 * Tells everybody who may decide what was asked since their last notice, at most
 * once an hour for each of them. Call `lockRequests` first. The job sends what
 * had to wait for the hour. The notice says which home and in what capacity,
 * never who asked.
 */
export async function askApprovers(tx: Tx, send: Notify = notify) {
	const may = (action: string, propertyId?: SQLWrapper) => {
		const scope = propertyId && { propertyId };
		const by = (as: "person" | "office") =>
			sql`(${holds(sql`u.id`, as, "properties.view", scope)} and ${holds(sql`u.id`, as, action, scope)})`;
		return sql`(${by("person")} or ${by("office")})`;
	};
	const { rows } = await tx.execute<{
		id: string;
		email: boolean;
		until: string;
		street: string | null;
		role: Capacity | null;
	}>(sql`with waiting as (
 select ${invites.userId} as asker,${invites.claimedAt} as asked,${links.propertyId} as property_id,${links.role} as role,${properties.streetAddress} as street
 from ${invites} join ${user} on ${user.id}=${invites.userId} join ${links} on ${links.id}=${invites.relationshipId}
 join ${people} on ${people.id}=${links.personId} join ${properties} on ${properties.id}=${links.propertyId} where ${claimWaits}
 union all select ${corrections.createdBy},${corrections.createdAt},null,null,null from ${corrections} where ${correctionWaits})
 select u.id,${wants(sql`u.id`, "homes.request", "email")} as email,statement_timestamp()::text as until,w.street,w.role
 from waiting w join "user" u on u.id<>w.asker and ${enrolled(sql`u.id`)} and ${wants(sql`u.id`, "homes.request", "app")}
 left join lateral (select max(n.created_at) as sent,max((n.metadata->>'until')::timestamptz) as until
 from notification n where n.recipient_id=u.id and n.type='homes.request') last on true
 where (case when w.property_id is null then ${may("properties.correct")} else ${may("properties.approve", sql`w.property_id`)} end)
 and w.asked>coalesce(last.until,'-infinity') and coalesce(last.sent<=statement_timestamp()-interval '1 hour',true)
 order by u.id,w.asked`);
	const base = rows.length ? await address() : "";
	const told = new Set(rows.map((row) => row.id));
	for (const recipientId of told) {
		const asked = rows.filter((row) => row.id === recipientId);
		const lines = asked.map(({ street, role }) =>
			street && role
				? `${clean(shortAddress(street))} (${capacities[role].toLowerCase()})`
				: "Change of contact details",
		);
		const more = lines.length - listed;
		await send(
			tx,
			{
				recipientId,
				type: "homes.request",
				title:
					lines.length === 1
						? "A request about a home waits for approval"
						: `${lines.length} requests about homes wait for approval`,
				body: [
					[
						...lines.slice(0, listed),
						...(more > 0 ? [`And ${more} more`] : []),
					].join("\n"),
					`Open it: ${base}/app/approvals`,
				].join("\n\n"),
				metadata: { until: asked[0].until },
			},
			asked[0].email ? ["email"] : [],
		);
	}
	return told.size;
}

type Decision = {
	userId: string;
	approved: boolean;
	reason?: string;
	// The home as this person knows it, and what they are to it. Without one it is
	// about their contact details.
	home?: { name: string; role: Capacity };
};
/** Tells the person who asked, in the transaction of the decision. */
export async function tellAsker(
	tx: Tx,
	{ userId, approved, reason, home }: Decision,
	send: Notify = notify,
) {
	const [row] = await tx
		.select({ email: wants(sql`"user"."id"`, "homes.decision", "email") })
		.from(user)
		.where(eq(user.id, userId));
	const outcome = approved ? "approved" : "not approved";
	await send(
		tx,
		{
			recipientId: userId,
			type: "homes.decision",
			title: home
				? `Your request for a home was ${outcome}`
				: `Your change of contact details was ${outcome}`,
			body: [
				[
					home
						? `${clean(home.name)} (${capacities[home.role].toLowerCase()}): ${outcome}.`
						: approved
							? "The association now has the details you sent."
							: "The association keeps the details it had.",
					reason && `Reason: ${clean(reason)}`,
				]
					.filter(Boolean)
					.join("\n"),
				home && approved && "You find it under My homes as Homeowner.",
				!approved && "Write to the association if you have a question.",
				`Open it: ${await address()}/app/resident`,
			]
				.filter(Boolean)
				.join("\n\n"),
		},
		row?.email ? ["email"] : [],
	);
}

// What was asked within an hour of the last notice waits for this.
export const homeRequests = defineJob({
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
			await db.transaction(async (tx) => {
				await lockRequests(tx);
				await askApprovers(tx);
			});
			return {};
		} catch {
			throw new Error("Notices of requests unavailable");
		}
	},
});
