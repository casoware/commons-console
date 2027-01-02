import {
	and,
	asc,
	desc,
	eq,
	inArray,
	isNotNull,
	isNull,
	ne,
	or,
	type SQL,
	type SQLWrapper,
	sql,
} from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import type { db } from "#/db";
import {
	auditEvents,
	accessGrants as grants,
	invitations,
	propertyRelationships as links,
	mailboxes,
	mailPeople,
	noticeChoices,
	noticeDefaults,
	notifications,
	offices,
	personalSettings,
	user,
} from "#/db/schema";
import {
	appendAuditEvent,
	createAuditActor,
	createAuditSubject,
} from "#/integrations/audit-log/audit.server";
import type { NotificationInput } from "#/integrations/notifications/notifications.server";
import { PublicError } from "#/lib/public-error";
import type { Actor, Seat } from "../access/access-sql.server";
import {
	assigned,
	can,
	elevated,
	inForce,
	serves,
	under,
	verified,
} from "../access/access-sql.server";
import { contextsOf, startsAs } from "../access/contexts.server";
import { helps, helpsAnybody, levelNow } from "../access/levels.server";
import { answersMail, mayHold } from "../mail/people.server";
import { right } from "../mail/rights.server";
import type { Words } from "../mail/signature";
import {
	builtIn,
	type Choice,
	type NoticeKey,
	noticeKeys,
	notices,
	possible,
	same,
	turned,
} from "../notifications/catalog";
import { wants } from "../notifications/choices.server";
import { invitedHomes } from "../properties/access.server";
import { readName } from "../site/name.server";
import {
	type As,
	type Changed,
	conditions,
	type InboxStart,
	type Many,
	type many,
	type Need,
	type NoticeChange,
	needs,
	type ParsedChange,
	type Setting,
	type Subject,
} from "./model";

type Database = typeof db;
export type Tx = Parameters<Parameters<Database["transaction"]>[0]>[0];
type Reader = Pick<Database, "select" | "selectDistinct">;
const unavailable =
	"These settings are not available. The person may have left, or your access has changed.";
function ensure(ok: unknown, message = unavailable): asserts ok {
	if (!ok) throw new PublicError(message);
}

const person = sql`"user"."id"`;
/**
 * Whose settings somebody may see and change, as a condition on the account.
 * `allowed` is the part that does not depend on the account, for the queries
 * that follow.
 *
 * - The person: all of their own.
 * - A superuser, by a right of their own: all of anybody else with an open
 *   account. An Administrator: the same, but nothing of a superuser.
 * - Whoever manages a mailbox: the signature, and the notices of this mailbox,
 *   of the people who hold a right on it.
 */
function reach(a: Actor, { userId, mailboxId }: Subject) {
	const open = isNull(user.closedAt);
	const as: As =
		!userId || userId === a.userId
			? "self"
			: mailboxId
				? "mailbox"
				: "administrator";
	const allowed = mailboxId
		? right(a, "manage", mailboxId)
		: userId
			? helpsAnybody(a, "settings")
			: verified(a);
	return {
		as,
		allowed,
		where: and(
			allowed,
			open,
			mailboxId ? mayHold(person, mailboxId) : undefined,
			// An administrator uses the own account screen for the own account.
			userId && !mailboxId
				? and(ne(user.id, a.userId), helps(a, "settings", person))
				: undefined,
		),
	};
}

type Row = typeof noticeChoices.$inferSelect;
const choicesOf = (reader: Reader, allowed: SQL, ids: string[]) =>
	reader
		.select()
		.from(noticeChoices)
		.where(and(allowed, inArray(noticeChoices.userId, ids)));
const generally = (rows: Row[], notice: NoticeKey): Choice =>
	rows.find((r) => r.notice === notice && !r.mailboxId) ?? builtIn(notice);
const inMailbox = (rows: Row[], notice: NoticeKey, mailboxId: string): Choice =>
	rows.find((r) => r.notice === notice && r.mailboxId === mailboxId) ??
	generally(rows, notice);
const plain = ({ app, email }: Choice): Choice => ({ app, email });

/** How messages of these people end, for each mailbox they hold a right on. */
async function signing(
	reader: Reader,
	allowed: SQL,
	ids: string[],
	only?: string,
) {
	const boxes = await reader
		.select({
			userId: user.id,
			name: user.name,
			id: mailboxes.id,
			title: mailboxes.title,
			template: mailboxes.signature,
		})
		.from(user)
		.innerJoin(mailboxes, mayHold(person, sql`"mailbox"."id"`))
		.where(
			and(
				allowed,
				inArray(user.id, ids),
				isNull(mailboxes.retiredAt),
				only ? eq(mailboxes.id, only) : undefined,
			),
		)
		.orderBy(asc(mailboxes.title));
	if (!boxes.length) return [];
	const seats = await reader
		.select({
			userId: user.id,
			title: offices.title,
			officeId: offices.id,
			action: grants.action,
			propertyId: grants.propertyId,
			mailboxId: grants.mailboxId,
		})
		.from(user)
		.innerJoin(grants, assigned({ userId: person, officeId: "any" }, true))
		.innerJoin(offices, eq(offices.id, grants.officeId))
		.where(and(allowed, inArray(user.id, ids)));
	const association = await readName(reader);
	return boxes.map(({ userId, name, ...box }) => {
		const own = seats.filter((seat) => seat.userId === userId);
		const office = officeFor(userId, own, box.id);
		const words: Words = {
			name,
			office: own.find((seat) => seat.officeId === office)?.title ?? "",
			mailbox: box.title,
			association,
		};
		return { userId, ...box, words };
	});
}
// The office that a reply of this person is recorded for, and signed with.
function officeFor(userId: string, seats: Seat[], mailboxId: string) {
	for (const action of ["mailbox.reply", "mailbox.send"]) {
		const { officeId } = under(
			{ userId, sessionId: "", officeId: "", seats },
			action,
			{ mailboxId },
		);
		if (officeId) return officeId;
	}
	return null;
}

// Whether a notice has anything to tell this person now.
const holdsAny = (action: string) =>
	sql`exists(select 1 from access_grant g where g.action=${action} and ${inForce("g")} and (g.user_id=${person}
 or g.office_id in (select t.office_id from office_term t where t.user_id=${person} and ${inForce("t")})))`;
const concerns: Record<NoticeKey, SQL> = {
	"mail.new": holdsAny("mailbox.reply"),
	"mail.assigned": holdsAny("mailbox.reply"),
	"mail.followed": holdsAny("mailbox.view"),
	"forms.review": holdsAny("forms.review"),
	"matters.added": elevated(person),
	"access.review": holdsAny("access.manage"),
	"properties.review": holdsAny("properties.correct"),
	"homes.request": sql`(${holdsAny("properties.approve")} or ${holdsAny("properties.correct")})`,
	"homes.decision": sql`exists(select 1 from home_invitation i where i.user_id=${person})`,
	"accounting.bank-feed": holdsAny("accounting.correct"),
	"billing.print": holdsAny("accounting.send"),
	"mailing.print": holdsAny("announcements.send"),
	"meeting.reminder": holdsAny("meetings.view"),
	"vendor.reminder": holdsAny("vendors.view"),
	"account.managed": sql`true`,
};

const meets: Record<Need, SQL<boolean>> = { answers: answersMail(person) };
/** Refuses a setting that this person does not have. */
async function checkNeeds(tx: Reader, userId: string, keys: Setting[]) {
	for (const key of keys) {
		const need = conditions[key];
		if (!need) continue;
		const [row] = await tx
			.select({ ok: meets[need] })
			.from(user)
			.where(eq(user.id, userId));
		ensure(row?.ok, needs[need]);
	}
}

export async function readSettings(
	database: Database,
	a: Actor,
	who: Pick<Subject, "userId">,
) {
	const { as, where, allowed } = reach(a, { userId: who.userId });
	const userId = who.userId ?? a.userId;
	const [row] = await database
		.select({
			id: user.id,
			name: user.name,
			email: user.email,
			signedIn: user.emailVerified,
			signature: sql<string>`coalesce(${mailPeople.signature},'')`,
			actingAs: startsAs(person),
			contexts: contextsOf(person),
			level: levelNow(person),
			mailboxId: personalSettings.inboxMailboxId,
			folder: personalSettings.inboxFolder,
			answers: meets.answers,
			concerns: sql<Record<NoticeKey, boolean>>`jsonb_build_object(${sql.join(
				noticeKeys.flatMap((key) => [sql`${key}::text`, concerns[key]]),
				sql`,`,
			)})`,
		})
		.from(user)
		.leftJoin(mailPeople, eq(mailPeople.userId, user.id))
		.leftJoin(personalSettings, eq(personalSettings.userId, user.id))
		.where(and(eq(user.id, userId), where));
	if (!row) return null;
	const seats = await database
		.select({ id: offices.id, title: offices.title })
		.from(offices)
		.where(and(allowed, serves(userId, offices.id)))
		.orderBy(asc(offices.title));
	const boxes = await signing(database, allowed, [userId]);
	const rows = await choicesOf(database, allowed, [userId]);
	return {
		id: row.id,
		self: as === "self",
		name: row.name,
		email: row.email,
		signedIn: row.signedIn,
		signature: row.signature,
		meets: { answers: row.answers } satisfies Record<Need, boolean>,
		words: {
			name: row.name,
			office: seats[0]?.title ?? "",
			mailbox: "",
			association: await readName(database),
		} satisfies Words,
		mailboxes: boxes.map(({ userId: _, ...box }) => ({
			...box,
			// Empty while this mailbox follows what the person chose for all.
			own: Object.fromEntries(
				rows
					.filter((r) => r.mailboxId === box.id)
					.map((r) => [r.notice, plain(r)]),
			) as Partial<Record<NoticeKey, Choice>>,
		})),
		notices: noticeKeys.map((notice) => ({
			notice,
			...plain(generally(rows, notice)),
			concerns: row.concerns[notice],
		})),
		offices: seats,
		// What they can start as, and what they start as now.
		contexts: row.contexts,
		level: row.level,
		actingAs: row.actingAs,
		inbox: {
			mailboxId: boxes.find((b) => b.id === row.mailboxId)?.id ?? null,
			folder: row.folder ?? "open",
		} satisfies InboxStart,
		history: await history(database, a, allowed, userId),
	};
}
export type PersonalSettings = NonNullable<
	Awaited<ReturnType<typeof readSettings>>
>;

// What the history of an account shows, with the words for it. Everything else
// in the audit record stays there.
const events: Record<string, string> = {
	"access.level": "",
	"access.remind": "Invitation sent again",
	"account.help.invite": "Invitation sent again",
	"account.help.link": "A sign-in message asked for",
	"account.help.reset": "A message to choose a new password asked for",
	"account.settings": "",
	"account.change.password": "Password",
	"account.change.password_removed": "Password removed",
	"account.change.address": "Email address",
	"account.change.social": "Google or Facebook linked",
	"account.change.social_removed": "Google or Facebook removed",
	"account.change.authenticator": "Authenticator app",
	"account.change.authenticator_removed": "Authenticator app removed",
	"account.change.recovery_codes": "Recovery codes",
	"account.sessions.revoke": "Signed out everywhere",
	"account.address.request": "New email address asked for",
	"account.address.cancel": "New email address withdrawn",
	"account.close": "Account closed",
	"account.reopen": "Account opened again",
};
// Requests for a home are about an invitation. The history names the home.
const homeEvents: Record<string, (home: string) => string> = {
	"household.invite": (home) => `Invited to ${home}`,
	"household.claim": (home) => `Access to ${home} asked for`,
	"household.approve": (home) => `Access to ${home} approved`,
	"household.refuse": (home) => `Access to ${home} not approved`,
	"household.revoke": (home) => `Invitation or access to ${home} withdrawn`,
};
type Stored =
	| Exclude<Changed, { setting: "notices" }>
	| ({
			setting: "notices";
			notice: NoticeKey;
			mailboxId?: string;
	  } & Choice)
	| { setting: "notices"; mailboxId: string; same: true };
const actor = alias(user, "actor");
async function history(reader: Reader, a: Actor, allowed: SQL, userId: string) {
	const rows = await reader
		.select({
			id: auditEvents.id,
			at: auditEvents.createdAt,
			action: auditEvents.action,
			by: actor.name,
			self: sql<boolean>`coalesce(${auditEvents.actorId}=${userId},false)`,
			metadata: auditEvents.metadata,
			homeId: links.propertyId,
		})
		.from(auditEvents)
		.leftJoin(
			actor,
			and(eq(auditEvents.actorType, "user"), eq(actor.id, auditEvents.actorId)),
		)
		.leftJoin(
			invitations,
			and(
				eq(auditEvents.subjectType, "invitation"),
				sql`${invitations.id}::text=${auditEvents.subjectId}`,
				eq(invitations.userId, userId),
			),
		)
		.leftJoin(links, eq(links.id, invitations.relationshipId))
		.where(
			and(
				allowed,
				or(
					and(
						eq(auditEvents.subjectType, "user"),
						eq(auditEvents.subjectId, userId),
						inArray(auditEvents.action, Object.keys(events)),
					),
					and(
						isNotNull(invitations.id),
						// Helping with an account does not show somebody's homes.
						userId === a.userId
							? undefined
							: can(a, "properties.view", { propertyId: links.propertyId }),
						inArray(auditEvents.action, Object.keys(homeEvents)),
					),
				),
			),
		)
		.orderBy(desc(auditEvents.createdAt), desc(auditEvents.id))
		.limit(30);
	const stored = (metadata: (typeof rows)[number]["metadata"]) =>
		(metadata.changes ?? []) as unknown as Stored[];
	const ids = rows.flatMap((row) =>
		stored(row.metadata).flatMap((c) =>
			"mailboxId" in c && c.mailboxId ? [c.mailboxId] : [],
		),
	);
	const titles = ids.length
		? await reader
				.select({ id: mailboxes.id, title: mailboxes.title })
				.from(mailboxes)
				.where(and(allowed, inArray(mailboxes.id, [...new Set(ids)])))
		: [];
	const homes = rows.some((row) => row.homeId)
		? await invitedHomes(reader, userId)
		: undefined;
	return rows.map(({ metadata, action, homeId, ...row }) => ({
		...row,
		// The board decides about homes, whoever acted for it. The audit record
		// has the name.
		by: homeId ? null : row.by,
		as: (metadata.as ?? null) as As | null,
		text:
			homeId && action in homeEvents
				? homeEvents[action](homes?.get(homeId) ?? "a home")
				: action === "access.level"
					? metadata.level
						? "Made an Administrator"
						: "No longer an Administrator"
					: events[action],
		changes: stored(metadata).map((c): Changed => {
			if (!("mailboxId" in c) || !c.mailboxId) return c as Changed;
			const { mailboxId, ...rest } = c;
			return {
				...rest,
				mailbox: titles.find((t) => t.id === mailboxId)?.title ?? "a mailbox",
			} as Changed;
		}),
	}));
}

type Target = { id: string };
type Writer<K extends Setting> = (
	tx: Tx,
	target: Target,
	value: NonNullable<ParsedChange[K]>,
) => Promise<Stored[]>;
const start = (
	tx: Tx,
	userId: string,
	values: Omit<typeof personalSettings.$inferInsert, "userId">,
) =>
	tx
		.insert(personalSettings)
		.values({ userId, ...values })
		.onConflictDoUpdate({
			target: personalSettings.userId,
			set: { ...values, updatedAt: new Date() },
		});
const startOf = async (tx: Tx, userId: string) =>
	(
		await tx
			.select()
			.from(personalSettings)
			.where(eq(personalSettings.userId, userId))
	)[0];
async function worksIn(tx: Tx, userId: string, mailboxId: string) {
	const [row] = await tx
		.select({ id: mailboxes.id })
		.from(mailboxes)
		.where(
			and(
				eq(mailboxes.id, mailboxId),
				isNull(mailboxes.retiredAt),
				mayHold(sql`${userId}::text`, sql`"mailbox"."id"`),
			),
		);
	ensure(row, "This person has no access to that mailbox.");
}

// One writer for each setting. The caller locked the account and checked that
// the actor may change it. Returns what is different afterwards.
const writers: { [K in Setting]: Writer<K> } = {
	async name(tx, { id }, name) {
		const changed = await tx
			.update(user)
			.set({ name, updatedAt: new Date() })
			.where(and(eq(user.id, id), ne(user.name, name)))
			.returning({ id: user.id });
		return changed.map(() => ({ setting: "name" }));
	},
	async signature(tx, { id }, signature) {
		const [now] = await tx
			.select({ signature: mailPeople.signature })
			.from(mailPeople)
			.where(eq(mailPeople.userId, id));
		if ((now?.signature ?? "") === signature) return [];
		const values = { signature, updatedAt: new Date() };
		await tx
			.insert(mailPeople)
			.values({ userId: id, ...values })
			.onConflictDoUpdate({ target: mailPeople.userId, set: values });
		return [{ setting: "signature" }];
	},
	async notices(tx, { id }, changes) {
		let rows = await choicesOf(tx, sql`true`, [id]);
		const done: Stored[] = [];
		const places = new Set<string>();
		for (const change of changes) {
			const { mailboxId } = change;
			if ("same" in change) {
				const gone = await tx
					.delete(noticeChoices)
					.where(
						and(
							eq(noticeChoices.userId, id),
							eq(noticeChoices.mailboxId, change.mailboxId),
						),
					)
					.returning({ id: noticeChoices.id });
				rows = rows.filter((r) => r.mailboxId !== change.mailboxId);
				if (gone.length)
					done.push({
						setting: "notices",
						mailboxId: change.mailboxId,
						same: true,
					});
				continue;
			}
			const { notice } = change;
			if (mailboxId && !places.has(mailboxId)) {
				ensure(notices[notice].mailbox);
				await worksIn(tx, id, mailboxId);
				places.add(mailboxId);
			}
			const choice = possible(notice, change);
			const known = rows.find(
				(r) => r.notice === notice && r.mailboxId === (mailboxId ?? null),
			);
			// Without a row, the general choice is what the notice starts with.
			const before = known ?? (mailboxId ? null : builtIn(notice));
			if (before && same(before, choice)) continue;
			await tx
				.insert(noticeChoices)
				.values({ userId: id, notice, mailboxId, ...choice })
				.onConflictDoUpdate({
					target: [
						noticeChoices.userId,
						noticeChoices.notice,
						noticeChoices.mailboxId,
					],
					set: { ...choice, updatedAt: new Date() },
				});
			done.push({
				setting: "notices",
				notice,
				...(mailboxId ? { mailboxId } : {}),
				...choice,
			});
		}
		return done;
	},
	async actingAs(tx, { id }, choice) {
		const now = await startOf(tx, id);
		const actingAs = choice === "board" ? "every" : choice;
		if (now?.actingAs === actingAs) return [];
		await start(tx, id, { actingAs, officeId: null });
		return [{ setting: "actingAs" }];
	},
	async inbox(tx, { id }, { mailboxId, folder }) {
		const now = await startOf(tx, id);
		if (
			(now?.inboxMailboxId ?? null) === mailboxId &&
			(now?.inboxFolder ?? "open") === folder
		)
			return [];
		if (mailboxId) await worksIn(tx, id, mailboxId);
		await start(tx, id, { inboxMailboxId: mailboxId, inboxFolder: folder });
		return [{ setting: "inbox" }];
	},
};

export type Notify = (
	tx: Tx,
	input: NotificationInput,
	channels: "email"[],
) => Promise<unknown>;
const create: Notify = async (tx, input, channels) => {
	const { createNotificationInTransaction } = await import(
		"#/integrations/notifications/transaction.server"
	);
	return createNotificationInTransaction(tx, input, channels);
};

// Who did it, for whom and which settings. Never the text of a signature or a
// name. Tells the person once an hour for each colleague who changes things.
async function record(
	tx: Tx,
	a: Actor,
	as: As,
	userId: string,
	changes: Stored[],
	notify: Notify,
) {
	if (!changes.length) return false;
	await appendAuditEvent(tx, {
		actor: createAuditActor("user", a.userId),
		subject: createAuditSubject("user", userId),
		action: "account.settings",
		metadata: { officeId: a.officeId ?? null, as, changes },
	});
	if (as === "self") return true;
	const [told] = await tx
		.select({ id: notifications.id })
		.from(notifications)
		.where(
			and(
				eq(notifications.recipientId, userId),
				eq(notifications.type, "account.managed"),
				sql`${notifications.metadata}->>'by'=${a.userId}`,
				sql`${notifications.createdAt}>statement_timestamp()-interval '1 hour'`,
			),
		)
		.limit(1);
	if (told) return true;
	const [row] = await tx
		.select({
			by: sql<string>`(select by_name.name from "user" by_name where by_name.id=${a.userId})`,
			email: wants(person, "account.managed", "email"),
		})
		.from(user)
		.where(eq(user.id, userId));
	const { env } = await import("#/env");
	const by = row.by.replace(/[<>\p{Cc}]/gu, " ").trim() || "A colleague";
	await notify(
		tx,
		{
			recipientId: userId,
			type: "account.managed",
			title: "Somebody set up your account for you",
			body: `${by} changed your settings. Your account history says what changed, and you can change it back.\n\nOpen it: ${env.APP_BASE_URL.replace(/\/$/, "")}/app/security?view=history`,
			metadata: { by: a.userId },
		},
		row.email ? ["email"] : [],
	);
	return true;
}

// The accounts to change, locked, and only those the actor may change. Two
// people who change the same account then see each other.
async function lock(tx: Tx, a: Actor, where: SQL | undefined, ids: string[]) {
	const rows = await tx
		.select({
			id: user.id,
			// For the record of a change to somebody else's account.
			level: sql<As>`case when ${can(a, "access.manage")} then 'superuser' else 'administrator' end`,
		})
		.from(user)
		.where(and(where, inArray(user.id, ids)))
		.orderBy(asc(user.id))
		.for("update");
	ensure(rows.length === ids.length);
	return rows;
}

/** Save for the person who is signed in, or for somebody they may set up. */
export async function saveSettings(
	database: Database,
	a: Actor,
	who: Subject,
	values: ParsedChange,
	notify = create,
) {
	const { mailboxId } = who;
	const keys = Object.keys(values) as Setting[];
	// Managing a mailbox is no say over anything else of its people.
	if (mailboxId)
		ensure(
			keys.every(
				(key) =>
					key === "signature" ||
					(key === "notices" &&
						values.notices?.every((n) => n.mailboxId === mailboxId)),
			),
			"Whoever manages a mailbox can change the signature and the notices of that mailbox.",
		);
	const { as, where } = reach(a, who);
	return database.transaction(async (tx) => {
		const [target] = await lock(tx, a, where, [who.userId ?? a.userId]);
		await checkNeeds(tx, target.id, keys);
		const changes: Stored[] = [];
		const write = async <K extends Setting>(key: K) => {
			const value = values[key];
			if (value !== undefined)
				changes.push(
					...(await writers[key](
						tx,
						target,
						value as NonNullable<ParsedChange[K]>,
					)),
				);
		};
		for (const key of keys) await write(key);
		const by = mailboxId ? under(a, "mailbox.manage", { mailboxId }) : a;
		return record(
			tx,
			by,
			as === "administrator" ? target.level : as,
			target.id,
			changes,
			notify,
		);
	});
}

/** One change for several people. Returns for how many it made a difference. */
export async function saveMany(
	database: Database,
	a: Actor,
	{
		userIds,
		mailboxId,
		change,
	}: ReturnType<(typeof many)["parse"]> & Pick<Many, "userIds">,
	notify = create,
) {
	ensure(!mailboxId || change.kind !== "defaults");
	ensure(
		mailboxId || !userIds.includes(a.userId),
		"Change your own settings under Account security.",
	);
	const ids = [...new Set(userIds)];
	return database.transaction(async (tx) => {
		// The same rule as for one person. Whose account it is decides only how
		// the change is recorded.
		const { where } = reach(a, { userId: ids[0], mailboxId });
		const targets = await lock(tx, a, where, ids);
		const rows = await choicesOf(tx, sql`true`, ids);
		const starts = change.kind === "defaults" ? await defaultsOf(tx) : [];
		const by = mailboxId ? under(a, "mailbox.manage", { mailboxId }) : a;
		let changed = 0;
		for (const target of targets) {
			const own = rows.filter((r) => r.userId === target.id);
			let done: Stored[];
			if (change.kind === "signature") {
				await checkNeeds(tx, target.id, ["signature"]);
				done = await writers.signature(tx, target, change.signature);
			} else {
				let wanted: NoticeChange[];
				if (change.kind === "defaults")
					wanted = [
						...[...new Set(own.flatMap((r) => r.mailboxId ?? []))].map(
							(id) => ({ mailboxId: id, same: true as const }),
						),
						...starts,
					];
				else {
					const { channel, on } = change;
					// Also where a mailbox has a choice of its own. One that the person
					// lost is left alone.
					const places = mailboxId ? [] : await held(tx, target.id, own);
					wanted = change.notices.flatMap((notice) => {
						const turn = (before: Choice) =>
							turned(notice, plain(before), channel, on);
						if (mailboxId)
							return {
								notice,
								mailboxId,
								...turn(inMailbox(own, notice, mailboxId)),
							};
						return [
							{ notice, ...turn(generally(own, notice)) },
							...own
								.filter((r) => r.notice === notice)
								.flatMap((r) =>
									r.mailboxId && places.includes(r.mailboxId)
										? [{ notice, mailboxId: r.mailboxId, ...turn(r) }]
										: [],
								),
						];
					});
				}
				done = await writers.notices(tx, target, wanted);
			}
			if (
				await record(
					tx,
					by,
					target.id === a.userId
						? "self"
						: mailboxId
							? "mailbox"
							: target.level,
					target.id,
					done,
					notify,
				)
			)
				changed++;
		}
		return changed;
	});
}
async function held(tx: Tx, userId: string, rows: Row[]) {
	if (!rows.some((r) => r.mailboxId)) return [];
	const found = await tx
		.select({ id: mailboxes.id })
		.from(mailboxes)
		.where(
			and(
				isNull(mailboxes.retiredAt),
				mayHold(sql`${userId}::text`, sql`"mailbox"."id"`),
			),
		);
	return found.map((r) => r.id);
}

const defaultsOf = async (reader: Reader, rights?: SQL) => {
	const rows = await reader
		.select()
		.from(noticeDefaults)
		.where(rights ?? sql`true`);
	return noticeKeys.map((notice) => ({
		notice,
		...plain(rows.find((r) => r.notice === notice) ?? builtIn(notice)),
	}));
};
/** What a new account starts with. */
export async function readDefaults(database: Database, a: Actor) {
	const rights = can(a, "access.manage");
	const [may] = await database
		.select({ ok: rights })
		.from(sql`(values(1)) as scope`);
	return may.ok ? defaultsOf(database, rights) : null;
}
/** Changes no account. `saveMany` applies it to the people somebody chose. */
export async function saveDefaults(
	database: Database,
	a: Actor,
	choices: ({ notice: NoticeKey } & Choice)[],
) {
	await database.transaction(async (tx) => {
		const rights = can(a, "access.manage");
		const [may] = await tx
			.select({ id: grants.id })
			.from(grants)
			.where(and(rights, assigned(a), eq(grants.action, "access.manage")))
			.limit(1)
			.for("share");
		ensure(may, "Only a superuser can change this.");
		const now = await defaultsOf(tx);
		const changes = choices
			.map(({ notice, ...choice }) => ({
				notice,
				...possible(notice, choice),
			}))
			.filter((c) => {
				const before = now.find((n) => n.notice === c.notice);
				return before && !same(before, c);
			});
		for (const { notice, ...choice } of changes) {
			const values = { ...choice, updatedBy: a.userId, updatedAt: new Date() };
			await tx
				.insert(noticeDefaults)
				.values({ notice, ...values })
				.onConflictDoUpdate({ target: noticeDefaults.notice, set: values });
		}
		if (changes.length)
			await appendAuditEvent(tx, {
				actor: createAuditActor("user", a.userId),
				subject: createAuditSubject("association", "settings"),
				action: "association.notices",
				metadata: { officeId: a.officeId ?? null, changes },
			});
	});
}

/** Everybody who holds a right on a mailbox, for whoever manages it. */
export async function mailboxPeople(
	database: Database,
	a: Actor,
	mailboxId: string,
) {
	const rights = right(a, "manage", mailboxId);
	const has = (action: string) =>
		sql<boolean>`exists(select 1 from access_grant g where g.action=${action} and g.mailbox_id=${mailboxId} and ${inForce("g")} and (g.user_id=${person}
 or g.office_id in (select t.office_id from office_term t where t.user_id=${person} and ${inForce("t")})
 or exists(select 1 from delegation d join office_term t on t.id=d.term_id where d.grant_id=g.id and d.user_id=${person} and ${inForce("d")} and ${inForce("t")})))`;
	const people = await database
		.select({
			id: user.id,
			name: user.name,
			signature: sql<string>`coalesce(${mailPeople.signature},'')`,
			signs: meets.answers,
			reads: has("mailbox.view"),
			replies: has("mailbox.reply"),
		})
		.from(user)
		.leftJoin(mailPeople, eq(mailPeople.userId, user.id))
		.where(and(rights, isNull(user.closedAt), mayHold(person, mailboxId)))
		.orderBy(asc(user.name), asc(user.id));
	if (!people.length) return [];
	const ids = people.map((p) => p.id);
	const rows = await choicesOf(database, rights, ids);
	const ends = await signing(database, rights, ids, mailboxId);
	return people.flatMap(({ reads, replies, ...p }) => {
		const end = ends.find((e) => e.userId === p.id);
		if (!end) return [];
		const own = rows.filter((r) => r.userId === p.id);
		return [
			{
				...p,
				self: p.id === a.userId,
				template: end.template,
				words: end.words,
				// Notices go to those who read here, and most to those who also answer.
				notices: noticeKeys.flatMap((notice) =>
					notices[notice].mailbox
						? [
								{
									notice,
									...plain(inMailbox(own, notice, mailboxId)),
									concerns: reads && (replies || notice === "mail.followed"),
								},
							]
						: [],
				),
			},
		];
	});
}
export type MailboxPerson = Awaited<ReturnType<typeof mailboxPeople>>[number];

/** How messages of several people would end, before a signature is filled in. */
export async function readSigning(
	database: Database,
	a: Actor,
	userIds: string[],
) {
	const rights = helpsAnybody(a, "settings");
	const people = await database
		.select({ id: user.id, name: user.name })
		.from(user)
		.where(
			and(
				helps(a, "settings", person),
				meets.answers,
				isNull(user.closedAt),
				inArray(user.id, userIds),
			),
		)
		.orderBy(asc(user.name), asc(user.id));
	if (!people.length) return [];
	const ends = await signing(
		database,
		rights,
		people.map((p) => p.id),
	);
	const association = await readName(database);
	return people.map(({ id, name }) => {
		const end = ends.find((e) => e.userId === id);
		return {
			id,
			name,
			template: end?.template ?? "",
			words: end?.words ?? { name, office: "", mailbox: "", association },
		};
	});
}

/** Where the inbox of this person opens. */
export async function inboxStart(
	database: Database,
	a: Actor,
): Promise<InboxStart> {
	const held = (id: SQLWrapper) =>
		sql<
			string | null
		>`(select b.id from mailbox b where b.id=${id} and b.retired_at is null and ${mayHold(sql`${a.userId}::text`, sql`b.id`)})`;
	const [row] = await database
		.select({
			mailboxId: held(sql`"personal_setting"."inbox_mailbox_id"`),
			folder: personalSettings.inboxFolder,
		})
		.from(personalSettings)
		.where(and(eq(personalSettings.userId, a.userId), verified(a)));
	return row ?? { mailboxId: null, folder: "open" };
}
