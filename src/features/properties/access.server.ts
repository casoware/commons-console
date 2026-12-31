import { and, eq, isNull, type SQLWrapper, sql } from "drizzle-orm";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";
import { accessGrants as grants } from "#/db/schema";
import { type Actor, can } from "#/features/access/access-sql.server";
import { invitations, propertyRelationships as links } from "./schema";

export type Database = NodePgDatabase<typeof import("#/db/schema")>;
export const zone = sql`coalesce((select timezone from association where singleton),'America/New_York')`;
export const today = sql<string>`(statement_timestamp() at time zone ${zone})::date`;
export const currentLink = sql<boolean>`${links.startsOn}<=${today} and (${links.endsOn} is null or ${links.endsOn}>${today})`;
export const denied = "This record is unavailable or your access has changed.";
export class RegisterError extends Error {}
export function ensure(ok: unknown, message = denied): asserts ok {
	if (!ok) throw new RegisterError(message);
}

// A generic action grant alone cannot override a missing, expired or revoked approval.
function approved(
	actor: Actor,
	propertyId?: string | SQLWrapper,
	personId?: string | SQLWrapper,
) {
	if (actor.officeId) return sql<boolean>`false`;
	return sql<boolean>`exists (
 select 1 from home_invitation approval
 join property_relationship home on home.id=approval.relationship_id
 join property lot on lot.id=home.property_id
 join access_grant approved_grant on approved_grant.id=approval.grant_id
 where approval.user_id=${actor.userId} and approval.revoked_at is null and approval.approved_at is not null
 and approved_grant.revoked_at is null and approved_grant.user_id=approval.user_id
 and approved_grant.property_id=home.property_id::text and approved_grant.action='home.view'
 and approved_grant.starts_at<=statement_timestamp() and (approved_grant.ends_at is null or approved_grant.ends_at>statement_timestamp())
 and lot.status='active' and home.starts_on<=${today} and (home.ends_on is null or home.ends_on>${today})
 and ${propertyId ? sql`home.property_id=${propertyId}` : sql`true`}
 and ${personId ? sql`home.person_id=${personId}` : sql`true`}
 and ${can(actor, "home.view", { propertyId: sql`home.property_id` })})`;
}
export function canViewHome(actor: Actor, propertyId: string | SQLWrapper) {
	return approved(actor, propertyId);
}
export function ownsProfile(actor: Actor, personId: string | SQLWrapper) {
	return approved(actor, undefined, personId);
}
export function hasHome(actor: Actor) {
	return approved(actor);
}
export function endTime(day: string | SQLWrapper) {
	return sql<Date>`${day}::date::timestamp at time zone ${zone}`;
}
export async function endAccess(
	tx: Database,
	relationshipId: string,
	day: string,
) {
	const stop = endTime(day);
	await tx
		.update(grants)
		.set({
			revokedAt: sql`case when ${stop}<=statement_timestamp() then statement_timestamp() end`,
			endsAt: sql`case when ${stop}>${grants.startsAt} then ${stop} else ${grants.endsAt} end`,
		})
		.where(
			and(
				isNull(grants.revokedAt),
				eq(grants.action, "home.view"),
				sql`(${grants.endsAt} is null or ${grants.endsAt}>${stop}) and exists(select 1 from ${invitations} where ${invitations.grantId}=${grants.id} and ${invitations.relationshipId}=${relationshipId})`,
			),
		);
}
