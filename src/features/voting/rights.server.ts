import { and, or, sql } from "drizzle-orm";
import { accessGrants as g } from "#/db/schema";
import {
	type Actor,
	assigned,
	can,
	verified,
} from "../access/access-sql.server";
import { meetings } from "../meetings/schema";
import { canViewHome, currentLink, today } from "../properties/access.server";
import {
	invitations,
	propertyRelationships as links,
} from "../properties/schema";
import {
	votingDelegates as delegates,
	votingAuthorities as principals,
	proxies,
	votingSeats as seats,
	votes as v,
} from "./schema";

export const right = (a: Actor, action: string) => can(a, `voting.${action}`);
export const registration = (a: Actor) =>
	or(right(a, "register"), right(a, "approve"));
export const staff = (a: Actor) =>
	or(
		registration(a),
		right(a, "manage"),
		right(a, "count"),
		right(a, "certify"),
		right(a, "observe"),
	);
// The contest still matches the date, type and audience it was called for.
// Other meeting edits need a fresh calendar approval but never stop a vote.
export const standing = sql<boolean>`exists(select 1 from ${meetings} where ${meetings.id}=${v.meetingId} and ${meetings.termsRevision}<=${v.meetingRevision} and ${meetings.cancelledAt} is null)`;
export const currentMeeting = sql<boolean>`(${standing} and exists(select 1 from ${meetings} where ${meetings.id}=${v.meetingId} and ${meetings.approvedAt} is not null))`;
const started = sql`(${v.status}='open' and (${v.rules}->>'opens')::timestamptz<=statement_timestamp() and ${standing})`;
export const upcoming = sql<boolean>`((${v.rules}->>'closes')::timestamptz>statement_timestamp())`;
export const inWindow = sql<boolean>`(${started} and ${upcoming})`;
// A registrar can still enter ballots received on time until the contest is locked.
export const recordable = sql<boolean>`${started}`;
export const proxyRight = (a: Actor) =>
	sql<boolean>`(${verified(a)} and exists(select 1 from ${g} where ${assigned(a)} and ${g.action}='voting.proxy' and ${g.propertyId} is not null and ${canViewHome(a, sql`${g.propertyId}::uuid`)}))`;
// The frozen register names relationships, not accounts. Any account currently
// approved for a registered relationship exercises that property's entitlement.
export const owner = (
	a: Actor,
) => sql<boolean>`((${seats.boardUser}=${a.userId} and ${principals.userId}=${a.userId} and ${right(a, "board")}) or
 (${seats.propertyId} is not null and ${can(a, "voting.cast", { propertyId: seats.propertyId })}
 and ${!a.officeId}
 and exists(select 1 from ${invitations} join ${links} on ${links.id}=${invitations.relationshipId}
 join property lot on lot.id=${links.propertyId} and lot.status='active'
 join access_grant home on home.id=${invitations.grantId} and home.user_id=${a.userId} and home.property_id=lot.id::text and home.action='home.view' and home.revoked_at is null and home.starts_at<=statement_timestamp() and (home.ends_at is null or home.ends_at>statement_timestamp())
 where ${links.id}=${principals.relationshipId} and ${links.personId}=${principals.personId} and ${links.propertyId}=${seats.propertyId} and ${currentLink}
 and ${invitations.userId}=${a.userId} and ${invitations.approvedAt} is not null and ${invitations.revokedAt} is null)))`;
export const designated = sql<boolean>`(${seats.designated} is null or ${seats.designated}=${principals.id})`;
export const ownsSeat = (a: Actor) =>
	sql<boolean>`exists(select 1 from ${principals} where ${principals.seatId}=${seats.id} and ${owner(a)} and ${designated})`;
// A revoked approval or ended relationship cannot survive as proxy authority.
// A paper proxy rests on the signed document, so its grantor needs no account.
export const principalCurrent = sql<boolean>`exists(select 1 from voting_authority original join voting_seat interest on interest.id=original.seat_id
 join property_relationship title on title.id=original.relationship_id and title.person_id=original.person_id and title.property_id=interest.property_id
 join property lot on lot.id=interest.property_id and lot.status='active'
 where interest.id=${proxies.seatId} and original.id=${proxies.grantorId} and (interest.designated is null or interest.designated=original.id)
 and title.starts_on<=${today} and (title.ends_on is null or title.ends_on>${today})
 and (${proxies.holderName} is not null or exists(select 1 from home_invitation approval
 join access_grant home on home.id=approval.grant_id and home.user_id=approval.user_id and home.action='home.view' and home.property_id=lot.id::text
 join access_grant vote on vote.user_id=approval.user_id and vote.action='voting.cast' and vote.property_id=lot.id::text
 where approval.relationship_id=original.relationship_id and approval.user_id=${proxies.createdBy} and approval.approved_at is not null and approval.revoked_at is null
 and home.revoked_at is null and home.starts_at<=statement_timestamp() and (home.ends_at is null or home.ends_at>statement_timestamp())
 and vote.revoked_at is null and vote.starts_at<=statement_timestamp() and (vote.ends_at is null or vote.ends_at>statement_timestamp()))))`;
export const proxyFor = (a: Actor) =>
	sql<boolean>`(${proxyRight(a)} and exists(select 1 from ${proxies} join ${delegates} on ${delegates.id}=${proxies.delegateId} where ${proxies.seatId}=${seats.id} and ${proxies.revokedAt} is null and ${delegates.userId}=${a.userId} and exists(select 1 from voting_authority original join property_relationship title on title.id=original.relationship_id
 where original.seat_id=${seats.id} and original.id=${proxies.grantorId} and (${seats.designated} is null or ${seats.designated}=original.id)
 and title.starts_on<=${today} and (title.ends_on is null or title.ends_on>${today})
 and (${proxies.holderName} is not null or exists(select 1 from home_invitation approval where approval.relationship_id=title.id and approval.user_id=${proxies.createdBy} and approval.approved_at is not null and approval.revoked_at is null)))))`;
export const mySeat = (a: Actor) => or(ownsSeat(a), proxyFor(a));
export const voter = (a: Actor) =>
	and(
		sql`${v.status} in ('open','locked','certified')`,
		sql`exists(select 1 from ${seats} where ${seats.contestId}=${v.id} and ${seats.state}<>'excluded' and ${mySeat(a)})`,
	);
export const visible = (a: Actor) => or(staff(a), voter(a));
