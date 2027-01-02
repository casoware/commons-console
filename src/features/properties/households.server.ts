import { and, asc, desc, eq, isNull, or, sql } from "drizzle-orm";
import { accessGrants as grants, user } from "#/db/schema";
import { type Actor, can, verified } from "#/features/access/access.server";
import { PublicError } from "#/lib/public-error";
import {
	canViewHome,
	currentLink,
	type Database,
	globalManager,
	hasHome,
	homeAddress,
	invitedHomes,
	ownsProfile,
	pendingCheck,
	today,
} from "./access.server";
import { namedHomes } from "./address";
import { capacities } from "./capacity";
import {
	contactChoices as choices,
	deliveryContacts as contacts,
	contactCorrections as corrections,
	invitations as invites,
	contactIssues as issues,
	propertyRelationships as links,
	people,
	properties,
} from "./schema";

async function profiles(db: Database, actor: Actor, staff: boolean) {
	const authorized = staff
		? globalManager(actor)
		: ownsProfile(actor, people.id);
	const preferences = await db
		.select({
			id: choices.id,
			personId: choices.personId,
			revision: choices.revision,
			electronic: choices.electronic,
			postal: choices.postal,
			emailNotice: choices.emailNotice,
			optionalNews: choices.optionalNews,
			shareName: choices.shareName,
			shareEmail: choices.shareEmail,
			sharePhone: choices.sharePhone,
			shareAddress: choices.shareAddress,
			contactBy: choices.contactBy,
			confirmedOn: choices.confirmedOn,
			createdAt: choices.createdAt,
		})
		.from(choices)
		.innerJoin(people, eq(people.id, choices.personId))
		.where(authorized)
		.orderBy(desc(choices.id));
	const requests = await db
		.select({
			id: corrections.id,
			personId: corrections.personId,
			revision: corrections.revision,
			email: corrections.email,
			phone: corrections.phone,
			mailingAddress: corrections.mailingAddress,
			accepted: corrections.accepted,
			createdAt: corrections.createdAt,
			// Nobody decides about their own.
			own: sql<boolean>`${corrections.createdBy}=${actor.userId}`,
		})
		.from(corrections)
		.innerJoin(people, eq(people.id, corrections.personId))
		.where(
			and(
				authorized,
				staff
					? isNull(corrections.reviewedAt)
					: eq(corrections.createdBy, actor.userId),
			),
		)
		.orderBy(desc(corrections.createdAt));
	return { preferences, requests };
}

export async function delivery(
	db: Database,
	actor: Actor,
	propertyId?: string,
) {
	const assignments = await db
		.select({
			relationshipId: contacts.relationshipId,
			primary: contacts.primary,
		})
		.from(contacts)
		.innerJoin(links, eq(contacts.relationshipId, links.id))
		.where(
			and(
				currentLink,
				can(actor, "properties.view", { propertyId: links.propertyId }),
			),
		);
	const problems = await db
		.select({
			id: issues.id,
			personId: issues.personId,
			channel: issues.channel,
			address: issues.address,
			occurredOn: issues.occurredOn,
			resolvedAt: issues.resolvedAt,
		})
		.from(issues)
		.where(globalManager(actor))
		.orderBy(desc(issues.occurredOn));
	const invitations = await db
		.select({
			id: invites.id,
			relationshipId: invites.relationshipId,
			propertyId: links.propertyId,
			expiresOn: invites.expiresOn,
			own: sql<boolean>`${invites.userId}=${actor.userId}`,
			status: sql<
				"revoked" | "expired" | "approved" | "claimed" | "invited"
			>`case
  when ${invites.revokedAt} is not null or ${grants.revokedAt} is not null then 'revoked'
  when not (${currentLink}) or ${properties.status}<>'active' or ${grants.endsAt}<=statement_timestamp() then 'expired'
  when ${invites.approvedAt} is not null then 'approved'
  when ${invites.expiresOn}<=${today} or lower(${people.email}) is distinct from ${invites.email} then 'expired'
  when ${invites.claimedAt} is not null then 'claimed' else 'invited' end`,
			email: sql<
				string | null
			>`case when ${can(actor, "properties.approve", { propertyId: links.propertyId })} then ${invites.email} end`,
		})
		.from(invites)
		.innerJoin(links, eq(links.id, invites.relationshipId))
		.innerJoin(people, eq(people.id, links.personId))
		.innerJoin(properties, eq(properties.id, links.propertyId))
		.leftJoin(grants, eq(grants.id, invites.grantId))
		.where(
			and(
				can(actor, "properties.view", { propertyId: links.propertyId }),
				or(
					globalManager(actor),
					propertyId ? eq(links.propertyId, propertyId) : undefined,
				),
			),
		)
		.orderBy(desc(invites.createdAt));
	return {
		assignments,
		invitations,
		problems,
		...(await profiles(db, actor, true)),
	};
}

// Project the same minimal data for every directory consumer, before searching or rendering.
export async function directory(db: Database, actor: Actor) {
	return db
		.select({
			name: people.name,
			email: sql<
				string | null
			>`case when ${choices.shareEmail} then ${people.email} end`,
			phone: sql<
				string | null
			>`case when ${choices.sharePhone} then ${people.phone} end`,
			mailingAddress: sql<
				string | null
			>`case when ${choices.shareAddress} then ${people.mailingAddress} end`,
		})
		.from(people)
		.innerJoin(choices, eq(people.id, choices.personId))
		.where(
			and(
				hasHome(actor),
				eq(choices.shareName, true),
				eq(people.revision, choices.revision),
				sql`${choices.id}=(select max(c.id) from contact_choice c where c.person_id=${people.id})`,
				sql`exists (select 1 from ${links} join ${properties} on ${properties.id}=${links.propertyId}
 where ${links.personId}=${people.id} and ${currentLink} and ${properties.status}='active')`,
			),
		)
		.orderBy(asc(people.name), asc(people.id));
}

export async function resident(db: Database, actor: Actor) {
	if (actor.officeId) throw new PublicError("Choose Homeowner at the top");
	const invited = await db
		.select({
			id: invites.id,
			propertyId: links.propertyId,
			role: links.role,
			expiresOn: invites.expiresOn,
			claimedAt: invites.claimedAt,
		})
		.from(invites)
		.innerJoin(user, eq(invites.userId, user.id))
		.innerJoin(links, eq(links.id, invites.relationshipId))
		.innerJoin(people, eq(people.id, links.personId))
		.innerJoin(properties, eq(properties.id, links.propertyId))
		.where(and(eq(invites.userId, actor.userId), verified(actor), pendingCheck))
		.orderBy(asc(invites.createdAt));
	const names = await invitedHomes(db, actor.userId);
	const homes = await db
		.select({
			id: properties.id,
			lot: properties.lotId,
			street: properties.streetAddress,
		})
		.from(properties)
		.where(canViewHome(actor, properties.id));
	const [profile] = await db
		.select({
			id: people.id,
			name: people.name,
			email: people.email,
			phone: people.phone,
			mailingAddress: people.mailingAddress,
			homeAddress: homeAddress({ seen: (home) => canViewHome(actor, home) }),
			revision: people.revision,
		})
		.from(people)
		.where(ownsProfile(actor, people.id));
	const [calendar] = await db
		.select({ date: sql<string>`to_char(${today},'YYYY-MM-DD')` })
		.from(sql`(values(1)) as scope`)
		.where(verified(actor));
	return {
		invitations: invited.map(({ propertyId, role, ...invite }) => ({
			...invite,
			home: names.get(propertyId) ?? "",
			capacity: capacities[role],
		})),
		homes: namedHomes(homes).map(({ id, name }) => ({
			id,
			name: names.get(id) ?? name,
		})),
		profile,
		today: calendar.date,
		...(await profiles(db, actor, false)),
		directory: await directory(db, actor),
	};
}
