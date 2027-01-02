import {
	and,
	eq,
	inArray,
	isNotNull,
	isNull,
	ne,
	type SQL,
	type SQLWrapper,
	sql,
} from "drizzle-orm";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";
import { accessGrants as grants, user } from "#/db/schema";
import { type Actor, can, enrolled } from "#/features/access/access-sql.server";
import { sameRight, standardRights } from "#/features/access/standard";
import { PublicError } from "#/lib/public-error";
import { homeNames } from "./address";
import {
	invitations,
	propertyRelationships as links,
	people,
	properties,
} from "./schema";

export type Database = NodePgDatabase<typeof import("#/db/schema")>;
export const zone = sql`coalesce((select timezone from association where singleton),'America/New_York')`;
export const today = sql<string>`(statement_timestamp() at time zone ${zone})::date`;
/** The name of the zone, for code that writes days and times itself. */
export const zoneOf = async (tx: Pick<Database, "execute">) =>
	(await tx.execute<{ zone: string }>(sql`select ${zone} as zone`)).rows[0]
		.zone;
/** The day of an instant where the association is. In UTC the evening is tomorrow. */
export const dayOf = (at: SQLWrapper) =>
	sql<string>`(${at} at time zone ${zone})::date::text`;
export const currentLink = sql<boolean>`coalesce(${links.startsOn}<=${today} and (${links.endsOn} is null or ${links.endsOn}>${today}),false)`;
export const denied = "This record is unavailable or your access has changed.";
export const formerPerson =
	"Only a current owner or occupant is invited. This person has no current home here.";
export class RegisterError extends PublicError {}
export function ensure(ok: unknown, message = denied): asserts ok {
	if (!ok) throw new RegisterError(message);
}

export const globalManager = (actor: Actor) =>
	and(can(actor, "properties.view"), can(actor, "properties.correct"));
// An invitation that can still be claimed, or approved once it was. Joined with
// its account, relationship, person and home.
export const pendingCheck = sql<boolean>`${invitations.revokedAt} is null and ${invitations.approvedAt} is null and ${invitations.expiresOn}>${today}
 and ${enrolled(user.id)} and lower(${user.email})=${invitations.email} and lower(${people.email})=${invitations.email}
 and ${currentLink} and ${properties.status}='active'`;

/**
 * Adds a home to the register, and takes one out of use. The homes of an
 * association are fixed, so this is not daily work: it belongs to whoever set up
 * the installation. Nobody else holds this right unless they are given it.
 */
export const mayRegister = (a: Actor) =>
	sql<boolean>`(${can(a, "properties.view")} and ${can(a, "access.manage")})`;
export const registerRefused =
	"Only the superuser adds homes or takes them out of use.";

/** Lives in or owns a home of the association today. Everybody else is history. */
export const currentPerson = (personId: SQLWrapper) =>
	sql<boolean>`exists(select 1 from property_relationship now join property home on home.id=now.property_id and home.status='active'
 where now.person_id=${personId} and now.starts_on<=${today} and (now.ends_on is null or now.ends_on>${today}))`;
/**
 * This account was made for an owner or occupant, and none of the people it
 * belongs to is one now. Nothing ends by itself, so somebody looks at it.
 */
export const formerHolder = (userId: SQLWrapper) =>
	sql<boolean>`(exists(select 1 from home_invitation i where i.user_id=${userId})
 and not exists(select 1 from home_invitation i join property_relationship tie on tie.id=i.relationship_id where i.user_id=${userId} and ${currentPerson(sql`tie.person_id`)}))`;

// What a person is told about their homes: each one that they were ever invited
// to, by its address. Two parcels can share an address, and then a number tells
// them apart, the same one everywhere.
export async function invitedHomes(
	db: Pick<Database, "selectDistinct">,
	userId: string,
) {
	return homeNames(
		await db
			.selectDistinct({
				id: properties.id,
				street: properties.streetAddress,
				lot: properties.lotId,
			})
			.from(invitations)
			.innerJoin(links, eq(links.id, invitations.relationshipId))
			.innerJoin(properties, eq(properties.id, links.propertyId))
			.where(eq(invitations.userId, userId)),
	);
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
// Paper mail goes to the address a person gave. Without one it goes to their
// home: the one it is about, if any, or else the one where they live. An owner
// known to live elsewhere gets no such guess. The queries read person by name,
// because Drizzle drops table names from single-table selections.
type Homes = { about?: string | SQLWrapper | null; seen?: (home: SQL) => SQL };
export function homeAddress({ about = null, seen }: Homes = {}) {
	return sql<
		string | null
	>`case when nullif(btrim(person.mailing_address),'') is null then (
 select coalesce(nullif(btrim(house.mailing_address),''),house.street_address)
 from property_relationship held join property house on house.id=held.property_id
 where held.person_id=person.id and house.status='active' and held.residence<>'absentee'
 and held.starts_on<=${today} and (held.ends_on is null or held.ends_on>${today})
 and ${seen ? seen(sql`house.id`) : sql`true`}
 order by coalesce(house.id=${about}::uuid,false) desc,
 (held.residence='resident' or held.role in ('tenant','occupant')) desc,held.starts_on,house.id limit 1) end`;
}
export const postalAddress = (homes?: Homes) =>
	sql<
		string | null
	>`coalesce(nullif(btrim(person.mailing_address),''),${homeAddress(homes)})`;
export function endTime(day: string | SQLWrapper) {
	return sql<Date>`${day}::date::timestamp at time zone ${zone}`;
}
// Ends every resident right that came with one approval. A right that another
// current approval for the same person and home carries lasts as long as that one.
export async function endRights(
	tx: Database,
	invitationId: string,
	stop: SQL<Date>,
) {
	const [ended] = await tx
		.select({
			userId: invitations.userId,
			grantId: invitations.grantId,
			propertyId: links.propertyId,
		})
		.from(invitations)
		.innerJoin(links, eq(links.id, invitations.relationshipId))
		.where(eq(invitations.id, invitationId));
	if (!ended?.grantId) return;
	const others = await tx
		.select({
			grantId: invitations.grantId,
			role: links.role,
			residence: links.residence,
			endsOn: links.endsOn,
		})
		.from(invitations)
		.innerJoin(links, eq(links.id, invitations.relationshipId))
		.innerJoin(grants, eq(grants.id, invitations.grantId))
		.where(
			and(
				eq(invitations.userId, ended.userId),
				eq(links.propertyId, ended.propertyId),
				ne(invitations.id, invitationId),
				isNull(invitations.revokedAt),
				isNull(grants.revokedAt),
			),
		);
	const held = await tx
		.select({ id: grants.id, role: grants.role, action: grants.action })
		.from(grants)
		.where(
			and(
				eq(grants.userId, ended.userId),
				eq(grants.propertyId, ended.propertyId),
				inArray(grants.role, ["owner", "resident"]),
				isNull(grants.revokedAt),
			),
		)
		.for("update");
	for (const grant of held) {
		if (others.some((other) => other.grantId === grant.id)) continue;
		const covering =
			grant.id === ended.grantId
				? []
				: others.filter((other) =>
						standardRights(other).some((right) => sameRight(right, grant)),
					);
		if (covering.some((other) => !other.endsOn)) continue;
		const last = covering.map((other) => other.endsOn ?? "").sort();
		const until = last.length
			? sql<Date>`greatest(${stop},${endTime(last[last.length - 1])})`
			: stop;
		await tx
			.update(grants)
			.set({
				revokedAt: sql`case when ${until}<=greatest(statement_timestamp(),${grants.startsAt}) then statement_timestamp() end`,
				endsAt: sql`case when ${until}>${grants.startsAt} then ${until} else ${grants.endsAt} end`,
			})
			.where(
				and(
					eq(grants.id, grant.id),
					sql`(${grants.endsAt} is null or ${grants.endsAt}>${until})`,
				),
			);
	}
}
export async function endAccess(
	tx: Database,
	relationshipId: string,
	day: string,
) {
	const approvals = await tx
		.select({ id: invitations.id })
		.from(invitations)
		.where(
			and(
				eq(invitations.relationshipId, relationshipId),
				isNotNull(invitations.grantId),
				isNull(invitations.revokedAt),
			),
		);
	for (const { id } of approvals) await endRights(tx, id, endTime(day));
}
