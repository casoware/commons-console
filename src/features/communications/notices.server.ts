import { createHash } from "node:crypto";
import {
	and,
	desc,
	eq,
	isNotNull,
	isNull,
	or,
	type SQLWrapper,
	sql,
} from "drizzle-orm";
import { association, mailboxes as boxes, mailTransports } from "#/db/schema";
import {
	type Actor,
	can,
	canQueued,
	type JobActor,
	publicSiteEnabled,
	under,
} from "#/features/access/access-sql.server";
import { readable, validateBody } from "#/features/meetings/meetings.server";
import { meetings } from "#/features/meetings/schema";
import {
	canViewHome,
	currentLink,
	type Database,
	ensure,
	homeAddress,
	postalAddress,
} from "#/features/properties/access.server";
import {
	currentChoice,
	latestChoice,
	recordAnswer,
} from "#/features/properties/communication.server";
import {
	contactChoices as choices,
	invitations,
	propertyRelationships as links,
	properties as lots,
	people,
} from "#/features/properties/schema";
import { withheld } from "../outbound/gate.server";
import { referenceOf } from "../references/references.server";
import { edit } from "./input";
import {
	noticeDeliveries as d,
	notices as n,
	newsOptOuts,
	noticeRules as rules,
} from "./schema";
export const currentMeeting = sql<boolean>`(${n.meetingId} is null or exists(select 1 from ${meetings} where ${meetings.id}=${n.meetingId} and ${meetings.revision}=${n.meetingRevision} and ${meetings.approvedAt} is not null and ${meetings.cancelledAt} is null and (${meetings.audience}='public' or ${n.audience}='meeting')))`;
export const live = sql<boolean>`(${n.approvedAt} is not null and ${n.withdrawnAt} is null and ${n.startsAt}<=now() and ${n.expiresAt}>now() and ${currentMeeting} and
 (${n.ruleId} is null or exists(select 1 from ${rules} where ${rules.id}=${n.ruleId} and ${rules.retiredAt} is null)))`;
export const matches = sql<boolean>`(${currentLink} and ${lots.status}='active' and (${n.section} is null or ${lots.section}=${n.section}) and
 (${n.audience} in ('homes','public') or (${n.audience}='owners' and ${links.role}='owner') or (${n.audience}='residents' and (${links.residence}='resident' or ${links.role} in ('tenant','occupant')))))`;
export const channel = (label: string) =>
	sql<boolean>`exists(select 1 from ${association} where ${association.singleton} and ${label}=any(${association.noticeChannels}))`;
const meetingReader = (a: Actor) =>
	sql<boolean>`exists(select 1 from ${meetings} where ${meetings.id}=${n.meetingId} and ${meetings.revision}=${n.meetingRevision} and ${readable(a)})`;
const authorized = (a: Actor) =>
	sql<boolean>`(${n.audience}<>'meeting' or ${meetingReader(a)})`;
export async function feed(db: Database, a: Actor | null) {
	const scope = a
		? sql`(${n.audience}<>'public' and exists(select 1 from ${links} join ${lots} on ${lots.id}=${links.propertyId} join ${invitations} on ${invitations.relationshipId}=${links.id}
 where ${matches} and ${invitations.userId}=${a.userId} and ${invitations.approvedAt} is not null and ${invitations.revokedAt} is null and ${canViewHome(a, links.propertyId)}))`
		: undefined;
	return db
		.select({
			id: n.id,
			reference: referenceOf(n.id),
			title: n.title,
			body: n.body,
			kind: n.kind,
			pinned: n.pinned,
			urgent: n.urgent,
			startsAt: n.startsAt,
			expiresAt: n.expiresAt,
		})
		.from(n)
		.where(
			and(
				live,
				or(
					and(eq(n.audience, "public"), publicSiteEnabled()),
					a
						? and(
								eq(n.audience, "meeting"),
								channel("Portal"),
								meetingReader(a),
							)
						: undefined,
					scope ? and(scope, channel("Portal")) : undefined,
				),
			),
		)
		.orderBy(desc(n.pinned), desc(n.urgent), desc(n.startsAt));
}
const publish = (a: Actor) => can(a, "announcements.publish");
const send = (a: Actor) => can(a, "announcements.send");
const staff = (a: Actor) =>
	or(can(a, "announcements.manage"), publish(a), send(a));
/** Announcements that somebody who prepares or sends them has on their desk. */
export const onDesk = (a: Actor) => and(staff(a), authorized(a));
// Somebody will see the answers: the mailbox syncs, whoever set that up.
export const synced = sql<boolean>`(${boxes.autoSync} and coalesce(${boxes.lastSync}>now()-interval '15 minutes',false) and ${boxes.syncState} in ('ready','syncing') and exists(select 1 from ${mailTransports} where ${mailTransports.mailboxId}=${boxes.id}))`;
export function monitored(a: Actor | JobActor, box: string | SQLWrapper) {
	const allowed =
		"sessionId" in a
			? (action: string) => can(a, action, { mailboxId: box })
			: (action: string) => canQueued(a, action, { mailboxId: box });
	return and(
		eq(boxes.id, sql`${box}`),
		synced,
		allowed("mailbox.view"),
		allowed("mailbox.send"),
	);
}
export async function desk(db: Database, a: Actor) {
	const policies = await db
		.select()
		.from(rules)
		.where(or(staff(a), can(a, "announcements.policy")))
		.orderBy(desc(rules.createdAt));
	const drafts = await db
		.select()
		.from(n)
		.where(onDesk(a))
		.orderBy(desc(n.createdAt));
	const mailboxes = await db
		.select({ id: boxes.id, title: boxes.title })
		.from(boxes)
		.where(
			and(
				staff(a),
				isNull(boxes.retiredAt),
				can(a, "mailbox.view", { mailboxId: boxes.id }),
			),
		);
	const events = await db
		.select({
			id: meetings.id,
			title: meetings.title,
			startsAt: meetings.startsAt,
		})
		.from(meetings)
		.where(
			and(
				staff(a),
				readable(a),
				sql`${meetings.approvedAt} is not null and ${meetings.cancelledAt} is null`,
			),
		);
	const personal = can(a, "properties.view");
	const deliveries = await db
		.select({
			id: d.id,
			noticeId: d.noticeId,
			status: d.status,
			reason: d.reason,
			attempts: d.attempts,
			updatedAt: d.updatedAt,
			name: sql<string | null>`case when ${personal} then ${people.name} end`,
			address: sql<
				string | null
			>`case when ${personal} and ${d.status}='postal' and ${d.revision}=${people.revision} and ${live} and ${target} then ${postalAddress()} end`,
			atHome: sql<boolean>`${personal} and ${homeAddress()} is not null`,
		})
		.from(d)
		.innerJoin(people, eq(d.personId, people.id))
		.innerJoin(n, eq(n.id, d.noticeId))
		.where(send(a))
		.orderBy(desc(d.updatedAt));
	// Whom a draft reaches by email, by the choice of each person, how many of
	// them are held while mail is limited, and how many get no email.
	const byEmail = sql`(coalesce(${people.email},'')<>'' and coalesce(case when ${n.kind}='news' then ${choices.optionalNews} else ${choices.emailNotice} and not ${choices.postal} end,false))`;
	const reach = await db
		.select({
			id: n.id,
			email: sql<number>`(count(*) filter(where ${byEmail}))::int`,
			held: sql<number>`(count(*) filter(where ${byEmail} and ${withheld(people.email)}))::int`,
			rest: sql<number>`(count(*) filter(where not ${byEmail}))::int`,
		})
		.from(n)
		.innerJoin(people, target)
		.leftJoin(choices, currentChoice)
		.where(
			and(
				publish(a),
				authorized(a),
				isNull(n.approvedAt),
				isNotNull(n.mailboxId),
			),
		)
		.groupBy(n.id);
	return { policies, drafts, mailboxes, events, deliveries, reach };
}
export const target = sql<boolean>`exists(select 1 from ${links} join ${lots} on ${lots.id}=${links.propertyId} where ${links.personId}=${people.id} and ${matches})`;
export async function update(db: Database, a: Actor, input: unknown) {
	const x = edit.parse(input),
		createdBy = a.userId;
	return db.transaction(async (tx) => {
		if (x.action === "rule" || x.action === "retire") {
			const [row] = await tx
				.select({ ok: can(a, "announcements.policy") })
				.from(sql`(values(1)) as check_access`);
			ensure(row.ok);
			if (x.action === "retire") {
				await tx
					.update(rules)
					.set({ retiredAt: new Date(), retiredBy: createdBy })
					.where(and(eq(rules.id, x.id), isNull(rules.retiredAt)));
				return;
			}
			ensure(x.action === "rule");
			ensure(x.kind === "official" || !x.postal);
			const { action, ...fields } = x;
			await tx.insert(rules).values({ ...fields, createdBy });
			return;
		}
		if (x.action === "draft") {
			const [row] = await tx
				.select({ ok: can(a, "announcements.manage") })
				.from(sql`(values(1)) as check_access`);
			ensure(row.ok && !(x.section && x.audience === "public"));
			validateBody(x.body);
			if (x.mailboxId) {
				const [box] = await tx
					.select({ id: boxes.id })
					.from(boxes)
					.where(
						and(
							eq(boxes.id, x.mailboxId),
							can(a, "mailbox.view", { mailboxId: x.mailboxId }),
						),
					);
				ensure(box);
			}
			let meetingRevision: number | null = null;
			if (x.audience === "meeting")
				ensure(x.meetingId && !x.mailboxId && !x.section);
			if (x.meetingId) {
				const [event] = await tx
					.select({ revision: meetings.revision })
					.from(meetings)
					.where(
						and(
							eq(meetings.id, x.meetingId),
							readable(a),
							x.audience === "meeting"
								? undefined
								: eq(meetings.audience, "public"),
							sql`${meetings.approvedAt} is not null and ${meetings.cancelledAt} is null`,
						),
					);
				ensure(event);
				meetingRevision = event.revision;
			}
			const { action, ...fields } = x;
			await tx.insert(n).values({
				...fields,
				section: x.section || null,
				meetingId: x.meetingId || null,
				mailboxId: x.mailboxId || null,
				meetingRevision,
				createdBy,
			});
			return;
		}
		if (x.action === "mailed" || x.action === "retry") {
			const mailed = x.action === "mailed";
			const [saved] = await tx
				.update(d)
				.set({
					status: mailed ? "mailed" : "queued",
					updatedAt: new Date(),
					mailedBy: mailed ? createdBy : null,
					retryBy: mailed ? undefined : createdBy,
					reason: mailed ? "Posted" : "Review requested",
				})
				.where(
					and(
						eq(d.id, x.id),
						mailed
							? eq(d.status, "postal")
							: sql`${d.status} in ('failed','held')`,
						send(a),
						mailed ? can(a, "properties.view") : undefined,
						sql`exists(select 1 from ${n} join ${people} on ${people.id}=${d.personId} where ${n.id}=${d.noticeId} and ${live} and ${target} and ${people.revision}=${d.revision})`,
					),
				)
				.returning();
			ensure(saved);
			return;
		}
		const [notice] = await tx
			.select()
			.from(n)
			.where(
				and(eq(n.id, x.id), isNull(n.withdrawnAt), publish(a), authorized(a)),
			)
			.for("update");
		ensure(notice);
		if (x.action === "withdraw") {
			await tx
				.update(n)
				.set({ withdrawnAt: new Date(), withdrawnBy: createdBy })
				.where(eq(n.id, x.id));
			return;
		}
		ensure(!notice.approvedAt);
		const [rule] = await tx
			.select()
			.from(rules)
			.where(and(eq(rules.kind, notice.kind), isNull(rules.retiredAt)));
		const direct = !!notice.mailboxId;
		ensure(rule || (!direct && notice.kind === "news"));
		if (direct && notice.mailboxId) {
			const [sender] = await tx
				.select({ id: boxes.id })
				.from(boxes)
				.where(and(send(a), monitored(a, notice.mailboxId)));
			ensure(sender && rule && (rule.email || rule.postal));
		}
		const [saved] = await tx
			.update(n)
			.set({
				approvedAt: new Date(),
				approvedBy: createdBy,
				officeId: under(a, "announcements.publish").officeId ?? null,
				ruleId: direct || notice.kind === "official" ? rule.id : null,
			})
			.where(and(eq(n.id, x.id), currentMeeting, sql`${n.expiresAt}>now()`))
			.returning();
		ensure(saved);
	});
}
export function digest(token: string) {
	return createHash("sha256").update(token).digest("hex");
}
export async function unsubscribe(db: Database, token: string) {
	return db.transaction(async (tx) => {
		const [row] = await tx
			.select({
				deliveryId: d.id,
				personId: people.id,
				revision: people.revision,
			})
			.from(d)
			.innerJoin(people, eq(d.personId, people.id))
			.innerJoin(n, eq(n.id, d.noticeId))
			.where(
				and(
					eq(d.unsubscribeDigest, digest(token)),
					eq(n.kind, "news"),
					eq(people.revision, d.revision),
				),
			)
			.for("update", { of: people });
		if (!row) return false;
		const { deliveryId, personId, revision } = row;
		await tx
			.insert(newsOptOuts)
			.values({ deliveryId, personId })
			.onConflictDoNothing();
		// There is one choice, so this ends all of it. Nobody is signed in here:
		// the record names who made the last one.
		const current = await latestChoice(tx, personId);
		if (current && current.electronic !== false)
			await recordAnswer(
				tx,
				{ id: personId, revision, email: null },
				false,
				current.createdBy,
			);
		return true;
	});
}
