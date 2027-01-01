import { type SQLWrapper, sql } from "drizzle-orm";
import { accessGrants } from "#/db/schema";

export type JobActor = { userId: string; officeId?: string };
// One right that an office gives the person at the start of the request.
export type Seat = {
	officeId: string;
	action: string;
	propertyId: string | null;
	mailboxId: string | null;
};
// `seats` is there when the person acts for every office they hold. Access then
// follows all of these offices, in SQL as always. `officeId` names one of them,
// for the record. Call `under` before a change so that it is the office that
// gives the right. Without `seats`, `officeId` is the only office that counts.
// `lapsed` marks a session that chose every office when none is left. It acts
// for the personal account until the person holds an office again.
export type Actor = JobActor & {
	sessionId: string;
	seats?: readonly Seat[];
	lapsed?: true;
};
export type Scope =
	{ propertyId: string | SQLWrapper } | { mailboxId: string | SQLWrapper };

// A row of a term, grant or delegation counts at this moment. An expected end
// plays no part: access lasts until a person ends it, by revoking, by naming a
// successor, or by having chosen a right that stops by itself.
export const inForce = (alias: string) =>
	sql.raw(
		`(${alias}.revoked_at is null and ${alias}.starts_at<=statement_timestamp() and (${alias}.ends_at is null or ${alias}.ends_at>statement_timestamp()))`,
	);

// The offices a person serves at this moment: by a term, or by standing in for
// one right of somebody else's term. A term that a person ended is not among
// them.
const officesOf = (userId: string | SQLWrapper) =>
	sql`select t.office_id from office_term t where ${inForce("t")}
 and (t.user_id=${userId} or exists(select 1 from delegation d join access_grant g on g.id=d.grant_id
 where d.user_id=${userId} and d.term_id=t.id and g.office_id=t.office_id and ${inForce("d")} and ${inForce("g")}))`;
export const serves = (
	userId: string | SQLWrapper,
	officeId: string | SQLWrapper,
) => sql<boolean>`${officeId} in (${officesOf(userId)})`;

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
// The session still acts as it did at the start of the request. A row without an
// office stands for every office the person holds.
export function verified(actor: Actor) {
	const row = sql`select 1 from session_office chosen where chosen.session_id=${actor.sessionId}`;
	const context = actor.seats
		? sql`exists(${row} and chosen.office_id is null)`
		: actor.officeId
			? sql`exists(${row} and chosen.office_id=${actor.officeId}::uuid)`
			: actor.lapsed
				? sql`(exists(${row} and chosen.office_id is null) and not exists(${officesOf(actor.userId)}))`
				: sql`not exists(${row})`;
	return sql<boolean>`(${signedIn(actor)} and ${context})`;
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
// `every` looks at all offices of the person instead of the one they act for.
type Holder = { userId: string | SQLWrapper; officeId?: string };
function principal(actor: Holder, every: boolean) {
	const g = accessGrants;
	if (!actor.officeId) return sql`${g.userId}=${actor.userId}`;
	return sql`${every ? sql`${g.officeId} is not null` : sql`${g.officeId}=${actor.officeId}`} and exists (
 select 1 from office_term t join office o on t.office_id=o.id
 where t.office_id=${g.officeId} and o.kind=${g.role}
 and ${inForce("t")}
 and (t.user_id=${actor.userId} or exists (
 select 1 from delegation d where d.term_id=t.id and d.grant_id=${g.id} and d.user_id=${actor.userId}
 and ${inForce("d")})))`;
}
const all = (actor: Holder | Actor) => "seats" in actor && !!actor.seats;
export function assigned(actor: Holder | Actor, every = all(actor)) {
	return sql<boolean>`(${active(accessGrants)} and ${principal(actor, every)})`;
}

// The offices whose records somebody reaches with these rights: those they serve
// by a term, and those that gave them one of the rights to stand in for.
function officesWith(actor: Holder | Actor, actions: readonly string[]) {
	const g = accessGrants;
	return sql`select t.office_id from office_term t where t.user_id=${actor.userId} and ${inForce("t")}
 union all select ${g.officeId} from ${g} where ${g.action} in (${sql.join(
		actions.map((action) => sql`${action}`),
		sql`,`,
 )}) and ${g.propertyId} is null and ${g.mailboxId} is null and ${assigned(actor, true)}`;
}

function permitted(
	actor: Holder | Actor,
	action: string,
	scope?: Scope,
	every = all(actor),
) {
	const g = accessGrants;
	const where =
		scope && "mailboxId" in scope
			? sql`${g.mailboxId}=${scope.mailboxId}::text and ${g.propertyId} is null`
			: scope
				? sql`${g.mailboxId} is null and (${g.propertyId} is null or ${g.propertyId}=${scope.propertyId}::text)`
				: sql`${g.mailboxId} is null and ${g.propertyId} is null`;
	return sql<boolean>`exists (select 1 from ${g} where ${g.action}=${action} and ${where} and ${assigned(actor, every)})`;
}

// For lists of accounts rather than for a request. The account in this column
// holds the right at this moment, in its own name or through any office.
export const holds = (
	userId: SQLWrapper,
	as: "person" | "office",
	action: string,
	scope?: Scope,
) =>
	permitted(
		as === "office" ? { userId, officeId: "any" } : { userId },
		action,
		scope,
		true,
	);
// The same for the records of one office, as `within` decides it for a request.
export const holdsIn = (
	userId: SQLWrapper,
	action: string,
	officeId: string | SQLWrapper,
) =>
	sql<boolean>`(${holds(userId, "office", action)} and ${officeId} in (${officesWith({ userId, officeId: "any" }, [action])}))`;

export function can(actor: Actor, action: string, scope?: Scope) {
	return sql<boolean>`(${verified(actor)} and ${permitted(actor, action, scope)})`;
}

// The same, or a right this person holds in their own name while they act for an
// office. It only tells them what waits in their personal account. Use `can` for
// every record and every change: those belong to one context.
export function ownCan(actor: Actor, action: string, scope?: Scope) {
	return actor.officeId
		? sql<boolean>`(${can(actor, action, scope)} or (${verified(actor)} and ${permitted({ userId: actor.userId }, action, scope)}))`
		: can(actor, action, scope);
}

// Queue handlers re-evaluate the stored actor and office at execution time.
// Do not use this in HTTP handlers. They also need the exact verified session.
// What a person queued for an office stops when they leave that office. Until
// then any of their offices may give the right, as when they queued it.
export function canQueued(actor: JobActor, action: string, scope?: Scope) {
	const { userId, officeId } = actor;
	return sql<boolean>`(${enrolled(userId)} and ${officeId ? sql`${serves(userId, sql`${officeId}::uuid`)} and ` : sql``}${permitted({ userId, officeId }, action, scope, true)})`;
}

// The office in this column is one the actor acts for: the chosen office, or
// any office they hold. Empty for a personal account.
export function inOffice(actor: Actor, column: SQLWrapper) {
	if (!actor.officeId) return sql<boolean>`${column} is null`;
	return actor.seats
		? serves(actor.userId, column)
		: sql<boolean>`${column}=${actor.officeId}::uuid`;
}
// For somebody who holds one of these rights, by `can`: the office in this
// column is one they act for. Standing in for one right of an office reaches its
// records with that right alone.
export function within(
	actor: Actor,
	actions: string | readonly string[],
	column: SQLWrapper,
) {
	if (!actor.officeId) return sql<boolean>`false`;
	if (!actor.seats) return sql<boolean>`${column}=${actor.officeId}::uuid`;
	return sql<boolean>`${column} in (${officesWith(actor, [actions].flat())})`;
}
export const reaches = (actor: Actor, action: string, column: SQLWrapper) =>
	sql<boolean>`(${can(actor, action)} and ${within(actor, action, column)})`;

/**
 * The same actor, recorded under the office that gives this right. Access does
 * not change. `named` is the office the record itself names, such as the one a
 * matter or a task is for, and wins when it gives the right. Otherwise it is
 * the most specific: a right for this very home or mailbox before a general
 * one, then the office that holds the fewest rights.
 */
export function under<A extends Actor | JobActor>(
	actor: A,
	action: string | readonly string[],
	scope?: { propertyId?: string | null; mailboxId?: string | null },
	named?: string | null,
): A {
	const seats = "seats" in actor ? actor.seats : undefined;
	if (!seats) return actor;
	const size = new Map<string, number>();
	for (const { officeId } of seats)
		size.set(officeId, (size.get(officeId) ?? 0) + 1);
	const order = (seat: Seat) =>
		[
			seat.officeId === named ? 0 : 1,
			seat.propertyId || seat.mailboxId ? 0 : 1,
			String(size.get(seat.officeId)).padStart(6, "0"),
			seat.officeId,
		].join(" ");
	const [first] = seats
		.filter(
			(seat) =>
				(typeof action === "string"
					? seat.action === action
					: action.includes(seat.action)) &&
				(!seat.mailboxId || seat.mailboxId === scope?.mailboxId) &&
				(!seat.propertyId || seat.propertyId === scope?.propertyId),
		)
		.map((seat) => ({ id: seat.officeId, order: order(seat) }))
		.sort((a, b) => (a.order < b.order ? -1 : a.order > b.order ? 1 : 0));
	return first ? { ...actor, officeId: first.id } : actor;
}

export function publicSiteEnabled() {
	const g = accessGrants;
	return sql<boolean>`exists(select 1 from ${g} where ${active(g)} and ${g.role}='visitor' and ${g.action}='site.view' and ${g.propertyId} is null and ${g.mailboxId} is null)`;
}
