import { type SQLWrapper, sql } from "drizzle-orm";
import { accessGrants } from "#/db/schema";

export type JobActor = { userId: string; officeId?: string };
export type Actor = JobActor & { sessionId: string };
export type Scope =
	{ propertyId: string | SQLWrapper } | { mailboxId: string | SQLWrapper };

// A row of a term, grant or delegation counts at this moment. An expected end
// plays no part: access lasts until a person ends it, by revoking, by naming a
// successor, or by having chosen a right that stops by itself.
export const inForce = (alias: string) =>
	sql.raw(
		`(${alias}.revoked_at is null and ${alias}.starts_at<=statement_timestamp() and (${alias}.ends_at is null or ${alias}.ends_at>statement_timestamp()))`,
	);

// Accounts that hold an office or any authority beyond a home need a second
// factor. Everything `assigned` accepts from a role other than owner or
// resident has to be covered here.
export function elevated(userId: string | SQLWrapper) {
	return sql<boolean>`(exists(select 1 from access_grant held where held.user_id=${userId} and held.role not in ('owner','resident') and ${inForce("held")})
 or exists(select 1 from office_term seat where seat.user_id=${userId} and ${inForce("seat")})
 or exists(select 1 from delegation deputy join office_term source on source.id=deputy.term_id
 where deputy.user_id=${userId} and ${inForce("deputy")} and ${inForce("source")})
 or exists(select 1 from association nominee where nominee.administrator_id=${userId} and nominee.accepted_at is null))`;
}
// The account can use what it holds: it is open and has a verified address and,
// with authority beyond a home, an authenticator.
export function enrolled(userId: string | SQLWrapper) {
	return sql<boolean>`exists(select 1 from "user" holder where holder.id=${userId} and holder.closed_at is null and holder.email_verified
 and (holder.two_factor_enabled or not ${elevated(userId)}))`;
}

// Residents need a session. Everybody with more authority needs one that
// passed a second factor. Evaluated with each statement, so a new office or
// grant closes sessions that never showed one.
export function signedIn(actor: Actor) {
	return sql<boolean>`exists(select 1 from "session" s join "user" u on u.id=s.user_id
 where s.id=${actor.sessionId} and s.user_id=${actor.userId} and s.expires_at>statement_timestamp()
 and u.closed_at is null and u.email_verified and ((s.factor_verified and u.two_factor_enabled) or not ${elevated(actor.userId)}))`;
}
export function verified(actor: Actor) {
	return sql<boolean>`(${signedIn(actor)} and
 (select office_id from session_office where session_id=${actor.sessionId}) is not distinct from ${actor.officeId ?? null}::uuid)`;
}

export function active(
	t:
		| typeof accessGrants
		| typeof import("#/db/schema").officeTerms
		| typeof import("#/db/schema").delegations,
) {
	return sql<boolean>`(${t.revokedAt} is null and ${t.startsAt}<=statement_timestamp() and (${t.endsAt} is null or ${t.endsAt}>statement_timestamp()))`;
}

// A delegate exercises only the specified grant, during both the delegation
// and its source term. A successor cannot inherit another person's delegation.
export function assigned(actor: JobActor) {
	const g = accessGrants;
	const principal = actor.officeId
		? sql`${g.officeId}=${actor.officeId} and exists (
 select 1 from office_term t join office o on t.office_id=o.id
 where t.office_id=${g.officeId} and o.kind=${g.role}
 and ${inForce("t")}
 and (t.user_id=${actor.userId} or exists (
 select 1 from delegation d where d.term_id=t.id and d.grant_id=${g.id} and d.user_id=${actor.userId}
 and ${inForce("d")})))`
		: sql`${g.userId}=${actor.userId}`;
	return sql<boolean>`(${active(g)} and ${principal})`;
}

function permitted(actor: JobActor, action: string, scope?: Scope) {
	const g = accessGrants;
	const where =
		scope && "mailboxId" in scope
			? sql`${g.mailboxId}=${scope.mailboxId}::text and ${g.propertyId} is null`
			: scope
				? sql`${g.mailboxId} is null and (${g.propertyId} is null or ${g.propertyId}=${scope.propertyId}::text)`
				: sql`${g.mailboxId} is null and ${g.propertyId} is null`;
	return sql<boolean>`exists (select 1 from ${g} where ${g.action}=${action} and ${where} and ${assigned(actor)})`;
}

export function can(actor: Actor, action: string, scope?: Scope) {
	return sql<boolean>`(${verified(actor)} and ${permitted(actor, action, scope)})`;
}

// Queue handlers re-evaluate the stored actor and office at execution time.
// Do not use this in HTTP handlers. They also need the exact verified session.
export function canQueued(actor: JobActor, action: string, scope?: Scope) {
	return sql<boolean>`(${enrolled(actor.userId)} and ${permitted(actor, action, scope)})`;
}

export function publicSiteEnabled() {
	const g = accessGrants;
	return sql<boolean>`exists(select 1 from ${g} where ${active(g)} and ${g.role}='visitor' and ${g.action}='site.view' and ${g.propertyId} is null and ${g.mailboxId} is null)`;
}
