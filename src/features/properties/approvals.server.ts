import { and, asc, eq, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import type { z } from "zod";
import { user } from "#/db/schema";
import { type Actor, can } from "#/features/access/access.server";
import { type Notify, notify } from "#/features/access/review.server";
import { displayDay } from "#/features/ownership/model";
import {
	currentLink,
	type Database,
	globalManager,
	today,
} from "./access.server";
import { homeNames } from "./address";
import { type Capacity, capacities } from "./capacity";
import type { requestDecision, requestKinds } from "./input";
import { claimWaits, correctionWaits, mayApprove } from "./requests.server";
import { updateHousehold } from "./residents.server";
import {
	contactCorrections as corrections,
	invitations as invites,
	propertyRelationships as links,
	people,
	properties,
} from "./schema";

export type HomeRequest = {
	kind: (typeof requestKinds)[number];
	id: string;
	asker: string;
	// By address. Empty for somebody without a home at present.
	home: string;
	asks: string;
	// What the records say about it, and what would change.
	facts: string[];
	askedAt: Date;
	// The invitation ends on this day, and the request with it.
	endsOn: string | null;
	// Somebody else has to decide it.
	own: boolean;
	// What the decision is recorded about: the home, or the person.
	about: string;
};

/**
 * Everything that waits for a decision of the board about people and homes, for
 * somebody who may make it. `requestCounts` counts the same records.
 */
export const readRequests = (db: Database, a: Actor) =>
	db.transaction(
		async (tx): Promise<HomeRequest[]> => {
			// Whoever decides about a home sees it in the register, lot ID included.
			const homes = homeNames(
				await tx
					.select({
						id: properties.id,
						street: properties.streetAddress,
						lot: properties.lotId,
					})
					.from(properties)
					.where(can(a, "properties.view", { propertyId: properties.id })),
				{ lots: true },
			);
			const inviter = alias(user, "inviter"),
				owner = alias(people, "represented");
			const claims = await tx
				.select({
					id: invites.id,
					askerId: invites.userId,
					asker: user.name,
					person: people.name,
					role: links.role,
					represents: owner.name,
					propertyId: links.propertyId,
					startsOn: links.startsOn,
					askedAt: invites.claimedAt,
					createdAt: invites.createdAt,
					endsOn: invites.expiresOn,
					inviter: inviter.name,
					invitedOn: sql<string>`to_char(${invites.createdAt},'YYYY-MM-DD')`,
					coOwners: sql<
						string[]
					>`coalesce((select array_agg(distinct p.name order by p.name) from property_relationship r join person p on p.id=r.person_id
 where r.property_id=${links.propertyId} and r.role='owner' and r.person_id<>${links.personId}
 and r.starts_on<=${today} and (r.ends_on is null or r.ends_on>${today})),'{}'::text[])`,
					files: sql<number>`(select count(*)::int from property_record e where e.relationship_id=${links.id} and e.kind='evidence')`,
				})
				.from(invites)
				.innerJoin(user, eq(user.id, invites.userId))
				.innerJoin(inviter, eq(inviter.id, invites.createdBy))
				.innerJoin(links, eq(links.id, invites.relationshipId))
				.innerJoin(people, eq(people.id, links.personId))
				.leftJoin(owner, eq(owner.id, links.representsId))
				.innerJoin(properties, eq(properties.id, links.propertyId))
				.where(and(claimWaits, mayApprove(a, links.propertyId)))
				.orderBy(asc(invites.claimedAt), asc(invites.id));
			const changes = await tx
				.select({
					id: corrections.id,
					personId: corrections.personId,
					askerId: corrections.createdBy,
					asker: user.name,
					person: people.name,
					askedAt: corrections.createdAt,
					stale: sql<boolean>`${corrections.revision}<>${people.revision}`,
					next: {
						email: corrections.email,
						phone: corrections.phone,
						mailingAddress: corrections.mailingAddress,
					},
					now: {
						email: people.email,
						phone: people.phone,
						mailingAddress: people.mailingAddress,
					},
					homes: sql<
						{ id: string; role: Capacity }[]
					>`coalesce((select jsonb_agg(jsonb_build_object('id',${links.propertyId},'role',${links.role}) order by ${links.startsOn}) from ${links} where ${links.personId}=${corrections.personId} and ${currentLink}),'[]'::jsonb)`,
				})
				.from(corrections)
				.innerJoin(user, eq(user.id, corrections.createdBy))
				.innerJoin(people, eq(people.id, corrections.personId))
				.where(and(correctionWaits, globalManager(a)))
				.orderBy(asc(corrections.createdAt), asc(corrections.id));
			const known = (asker: string, person: string) =>
				asker === person ? "" : ` The account is named ${asker}.`;
			return [
				...claims.map((row): HomeRequest => {
					const role = capacities[row.role];
					return {
						kind: "home",
						id: row.id,
						asker: row.asker,
						home: homes.get(row.propertyId) ?? "",
						asks: `Access as ${role.toLowerCase()}`,
						facts: [
							`The roster lists ${row.person} as ${role.toLowerCase()}${row.represents ? ` of ${row.represents}` : ""} since ${displayDay(row.startsOn)}, with the email address of this account.${known(row.asker, row.person)}`,
							row.coOwners.length
								? `${row.role === "owner" ? "Other owners" : "Owners"}: ${row.coOwners.join(", ")}.`
								: "",
							`Invited by ${row.inviter} on ${displayDay(row.invitedOn)}.`,
							row.files
								? `${row.files} ${row.files === 1 ? "document" : "documents"} on file as evidence.`
								: "No document on file as evidence.",
						].filter(Boolean),
						askedAt: row.askedAt ?? row.createdAt,
						endsOn: row.endsOn,
						own: row.askerId === a.userId,
						about: row.propertyId,
					};
				}),
				...changes.map(
					({ next, now, ...row }): HomeRequest => ({
						kind: "contact",
						id: row.id,
						asker: row.asker,
						home: row.homes
							.map(({ id, role }) => `${homes.get(id)} · ${capacities[role]}`)
							.join("; "),
						asks: "Change of contact details",
						facts: [
							`For ${row.person} on the roster.${known(row.asker, row.person)}`,
							...(
								[
									["Email", "email"],
									["Phone", "phone"],
									["Mailing address", "mailingAddress"],
								] as const
							).flatMap(([label, key]) =>
								(next[key] ?? "") === (now[key] ?? "")
									? []
									: `${label}: ${now[key] || "none"} → ${next[key] || "none"}`,
							),
							...(row.stale
								? [
										"The details changed since. Refuse this, and ask the person to send it again.",
									]
								: []),
						],
						askedAt: row.askedAt,
						endsOn: null,
						own: row.askerId === a.userId,
						about: row.personId,
					}),
				),
			];
		},
		{ accessMode: "read only", isolationLevel: "repeatable read" },
	);

/**
 * One decision about several requests. Each is made on its own, with its audit
 * event and its notice, so one that fails leaves the others alone.
 */
export async function decideRequests(
	db: Database,
	a: Actor,
	{ requests, decision, reason }: z.output<typeof requestDecision>,
	tell: Notify = notify,
) {
	const waiting = await readRequests(db, a);
	const failed: { home: string; message: string }[] = [];
	let done = 0;
	for (const { kind, id } of requests) {
		const row = waiting.find((r) => r.kind === kind && r.id === id);
		const result = row
			? await updateHousehold(
					db,
					a,
					kind === "home"
						? {
								action: "decide",
								decision,
								propertyId: row.about,
								invitationId: id,
								reason,
							}
						: {
								action: "review",
								decision: decision === "approve" ? "accept" : "reject",
								personId: row.about,
								correctionId: id,
								reason,
							},
					undefined,
					tell,
				)
			: { ok: false, message: "This request no longer waits." };
		if (result.ok) done++;
		else
			failed.push({
				home: row ? `${row.asker}, ${row.home || row.asks}` : "",
				message: result.message,
			});
	}
	return { done, failed };
}
