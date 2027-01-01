import { and, asc, eq, inArray, type SQL, sql } from "drizzle-orm";
import { accessGrants as grants } from "#/db/schema";
import {
	currentLink,
	type Database,
	endTime,
} from "#/features/properties/access.server";
import {
	invitations as invites,
	propertyRelationships as links,
	properties,
} from "#/features/properties/schema";
import { active } from "./access-sql.server";
import { type StandardRight, sameRight, standardRights } from "./standard";

// An approval counts only while its home grant, relationship and lot are current.
const approved = sql<boolean>`(${invites.approvedAt} is not null and ${invites.revokedAt} is null
 and ${grants.userId}=${invites.userId} and ${grants.propertyId}=${links.propertyId}::text and ${grants.action}='home.view'
 and ${active(grants)} and ${currentLink} and ${properties.status}='active')`;

type Missing = StandardRight & {
	invitationId: string;
	userId: string;
	propertyId: string;
	endsOn: string | null;
};
export async function missingRights(
	db: Database,
	permit: SQL<unknown>,
	invitationId?: string,
) {
	const approvals = await db
		.select({
			id: invites.id,
			userId: invites.userId,
			propertyId: links.propertyId,
			role: links.role,
			residence: links.residence,
			endsOn: links.endsOn,
		})
		.from(invites)
		.innerJoin(grants, eq(grants.id, invites.grantId))
		.innerJoin(links, eq(links.id, invites.relationshipId))
		.innerJoin(properties, eq(properties.id, links.propertyId))
		.where(
			and(
				permit,
				approved,
				invitationId ? eq(invites.id, invitationId) : undefined,
			),
		)
		.orderBy(asc(invites.id));
	const held = approvals.length
		? await db
				.select({
					invitationId: invites.id,
					role: grants.role,
					action: grants.action,
					covers: sql<boolean>`(${grants.revokedAt} is null and ${grants.startsAt}<=statement_timestamp()
 and (${grants.endsAt} is null or coalesce(${grants.endsAt}>=${endTime(links.endsOn)},false)))`,
					removed: sql<boolean>`coalesce(${grants.revokedAt}>${invites.approvedAt},false)`,
				})
				.from(invites)
				.innerJoin(links, eq(links.id, invites.relationshipId))
				.innerJoin(
					grants,
					sql`${grants.userId}=${invites.userId} and ${grants.propertyId}=${links.propertyId}::text and ${grants.mailboxId} is null`,
				)
				.where(
					and(
						permit,
						inArray(
							invites.id,
							approvals.map((row) => row.id),
						),
					),
				)
		: [];
	const missing = new Map<string, Missing>();
	const removed = new Set<string>();
	for (const { id, userId, propertyId, endsOn, ...link } of approvals) {
		const own = held.filter((grant) => grant.invitationId === id);
		for (const right of standardRights(link)) {
			const matching = own.filter((grant) => sameRight(grant, right));
			if (matching.some((grant) => grant.covers)) continue;
			const key = [userId, propertyId, right.role, right.action].join(" ");
			// Somebody took this right away after the approval. Do not restore it.
			if (matching.some((grant) => grant.removed)) {
				removed.add(key);
				continue;
			}
			// Two relationships to one home share a right until the later one ends.
			const other = missing.get(key);
			if (other && (!other.endsOn || (endsOn && endsOn <= other.endsOn)))
				continue;
			missing.set(key, {
				...right,
				invitationId: id,
				userId,
				propertyId,
				endsOn,
			});
		}
	}
	for (const key of removed) missing.delete(key);
	return { approvals, missing: [...missing.values()], removed: removed.size };
}

export async function grantRights(tx: Database, missing: Missing[]) {
	if (!missing.length) return;
	await tx.insert(grants).values(
		missing.map(({ userId, propertyId, role, action, endsOn }) => ({
			userId,
			propertyId,
			role,
			action,
			endsAt: endsOn ? endTime(endsOn) : null,
		})),
	);
}
