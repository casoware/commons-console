// Invites several people at once, for whoever helps with accounts. It reads the
// roster by the one rule that decides who is invited at all: a current owner or
// occupant. Everybody else is neither listed nor accepted.
import { and, asc, eq, inArray, type SQL, sql } from "drizzle-orm";
import type { Actor } from "#/features/access/access-sql.server";
import { helpsAnybody } from "#/features/access/levels.server";
import {
	appendAuditEvents,
	createAuditActor,
	createAuditSubject,
} from "#/integrations/audit-log/audit.server";
import { refusalText } from "#/lib/fault.server";
import { withheld } from "../outbound/gate.server";
import {
	currentLink,
	type Database,
	ensure,
	formerPerson,
	invitedHomes,
	today,
	zone,
} from "./access.server";
import { homeNames, sortHomes } from "./address";
import { capacities } from "./capacity";
import {
	type InviteState,
	invitePeople,
	type Obstacle,
	obstacles,
} from "./invite";
import { openFor, openInvitation, sendInvitation } from "./residents.server";
import {
	invitations as invites,
	propertyRelationships as links,
	people,
	properties,
} from "./schema";

const order = ["owner", "representative", "tenant", "occupant", "vacancy"];
const permitted = (a: Actor) => helpsAnybody(a, "invite");

async function candidates(
	db: Pick<Database, "select">,
	permit: SQL,
	only?: string[],
) {
	const rows = await db
		.select({
			id: people.id,
			name: people.name,
			kind: people.kind,
			email: people.email,
			relationshipId: links.id,
			propertyId: properties.id,
			role: links.role,
			street: properties.streetAddress,
			lot: properties.lotId,
			// An invitation or access that already is there for this very home.
			open: sql<
				"access" | "invited" | null
			>`(select case when ${invites.grantId} is not null then 'access' else 'invited' end from ${invites}
 left join access_grant on access_grant.id=${invites.grantId}
 where ${invites.relationshipId}=${links.id} and ${invites.revokedAt} is null and ${openFor(people.email)}
 order by ${invites.grantId} is not null desc limit 1)`,
			invitedOn: sql<
				string | null
			>`(select to_char(max(i.created_at) at time zone ${zone},'YYYY-MM-DD') from home_invitation i where i.relationship_id=${links.id})`,
			account: sql<
				"open" | "closed" | null
			>`(select case when u.closed_at is null then 'open' else 'closed' end from "user" u
 where lower(coalesce(u.closed_address,u.email))=lower(${people.email}) order by u.closed_at is null desc limit 1)`,
			shared: sql<boolean>`exists(select 1 from person twin where twin.id<>${people.id} and lower(twin.email)=lower(${people.email})
 and exists(select 1 from property_relationship held join property house on house.id=held.property_id and house.status='active'
 where held.person_id=twin.id and held.starts_on<=${today} and (held.ends_on is null or held.ends_on>${today})))`,
			mailbox: sql<boolean>`(exists(select 1 from shared_address s where s.address=lower(${people.email}))
 or exists(select 1 from mailbox b where lower(b.address)=lower(${people.email}) or lower(${people.email})=any(select lower(x) from unnest(b.aliases) x)))`,
			held: sql<boolean>`coalesce(${withheld(people.email)},false)`,
		})
		.from(people)
		.innerJoin(links, eq(links.personId, people.id))
		.innerJoin(properties, eq(properties.id, links.propertyId))
		.where(
			and(
				permit,
				currentLink,
				eq(properties.status, "active"),
				only ? inArray(people.id, only) : undefined,
			),
		)
		.orderBy(asc(people.name), asc(people.id), asc(properties.streetAddress));
	const names = homeNames(
		rows.map((row) => ({
			id: row.propertyId,
			street: row.street,
			lot: row.lot,
		})),
		{ lots: false },
	);
	return [...new Set(rows.map((row) => row.id))].map((id) => {
		const own = rows.filter((row) => row.id === id);
		const [first] = own;
		// One invitation for a home, also when they own it and are listed as living
		// there.
		const homes = [...new Set(own.map((row) => row.propertyId))].map((home) => {
			const ties = own
				.filter((row) => row.propertyId === home)
				.sort((one, two) => order.indexOf(one.role) - order.indexOf(two.role));
			return { tie: ties[0], open: ties.map((row) => row.open) };
		});
		const open = homes.flatMap((home) => home.open);
		const missing = homes.filter((home) => !home.open.some(Boolean));
		const obstacle: Obstacle | null = !first.email
			? "address"
			: first.kind !== "individual"
				? "entity"
				: first.shared
					? "shared"
					: first.mailbox
						? "mailbox"
						: first.account === "closed"
							? "closed"
							: null;
		const state: InviteState =
			missing.length && !obstacle
				? "ready"
				: open.includes("access")
					? "access"
					: open.includes("invited")
						? "invited"
						: "blocked";
		return {
			id,
			name: first.name,
			email: first.email,
			homes: homes.map(({ tie }) => ({
				name: names.get(tie.propertyId) ?? "",
				role: capacities[tie.role],
			})),
			state,
			obstacle: state === "blocked" ? obstacle : null,
			invitedOn:
				own
					.flatMap((row) => row.invitedOn ?? [])
					.sort()
					.at(-1) ?? null,
			held: first.held,
			missing: missing.map(({ tie }) => ({
				relationshipId: tie.relationshipId,
				propertyId: tie.propertyId,
			})),
		};
	});
}

export async function listInvitable(db: Database, a: Actor) {
	const [viewer] = await db
		.select({
			allowed: permitted(a),
			today: sql<string>`to_char(${today},'YYYY-MM-DD')`,
			until: sql<string>`to_char(${today}+30,'YYYY-MM-DD')`,
		})
		.from(sql`(values(1)) as viewer`);
	if (!viewer.allowed) return null;
	const rows = await candidates(db, permitted(a));
	return {
		today: viewer.today,
		until: viewer.until,
		people: rows.map(({ missing, ...row }) => row),
	};
}
export type Invitable = NonNullable<
	Awaited<ReturnType<typeof listInvitable>>
>["people"][number];

/**
 * One invitation and one message for each of these people, for all their homes.
 * Everybody is checked again and recorded apart, so one refusal stops nobody
 * else.
 */
export async function invitePersons(
	db: Database,
	a: Actor,
	raw: unknown,
	send = sendInvitation,
) {
	const { ids, expiresOn } = invitePeople.parse(raw);
	const [viewer] = await db
		.select({
			allowed: permitted(a),
			ahead: sql<boolean>`${expiresOn}::date>${today}`,
		})
		.from(sql`(values(1)) as viewer`);
	ensure(viewer.allowed);
	ensure(viewer.ahead, "Choose a future expiration date.");
	const done = { sent: 0, held: 0, unconfirmed: 0 };
	const refused: { name: string; reason: string }[] = [];
	for (const personId of new Set(ids)) {
		let name = "A record that is not available";
		try {
			const message = await db.transaction(async (tx) => {
				// The same order as an invitation at the home: the person first.
				const [person] = await tx
					.select({ id: people.id, name: people.name })
					.from(people)
					.where(and(permitted(a), eq(people.id, personId)))
					.for("update");
				ensure(person);
				name = person.name;
				const [now] = await candidates(tx, permitted(a), [personId]);
				ensure(now, formerPerson);
				ensure(
					now.state !== "access" && now.state !== "invited",
					"Already invited, or has access.",
				);
				ensure(
					now.state === "ready" && now.email,
					`${obstacles[now.obstacle ?? "address"]}.`,
				);
				let account: { userId: string; verified: boolean } | undefined;
				const made: { id: string; propertyId: string }[] = [];
				for (const { relationshipId, propertyId } of now.missing) {
					const created = await openInvitation(tx, {
						permit: permitted(a),
						relationshipId,
						name: now.name,
						email: now.email,
						expiresOn,
						shared: false,
						createdBy: a.userId,
					});
					account = created;
					made.push({ id: created.id, propertyId });
				}
				ensure(account);
				await appendAuditEvents(
					tx,
					made.map(({ id, propertyId }) => ({
						action: "household.invite",
						actor: createAuditActor("user", a.userId),
						subject: createAuditSubject("invitation", id),
						metadata: { officeId: a.officeId ?? null, propertyId },
					})),
				);
				const names = await invitedHomes(tx, account.userId);
				return {
					held: now.held,
					mail: {
						email: now.email.toLowerCase(),
						setup: !account.verified,
						homes: sortHomes(
							[...new Set(made.map((row) => row.propertyId))].map((home) => ({
								name: names.get(home) ?? "",
								expiresOn,
							})),
							(home) => home.name,
						),
					},
				};
			});
			try {
				await send(message.mail);
				done[message.held ? "held" : "sent"]++;
			} catch {
				done.unconfirmed++;
			}
		} catch (error) {
			refused.push({
				name,
				reason: refusalText(error, "Could not invite. Refresh and try again."),
			});
		}
	}
	return { ...done, refused };
}
