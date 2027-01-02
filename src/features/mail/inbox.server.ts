import {
	and,
	asc,
	desc,
	eq,
	inArray,
	isNull,
	ne,
	or,
	type SQL,
	sql,
} from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import {
	mailAttempts as attempts,
	mailboxes as boxes,
	mailEvents as events,
	mailFiles as files,
	mailMessages as messages,
	mailNotes as notes,
	offices,
	mailReads as reads,
	mailSearches as searches,
	mailThreads as threads,
	user,
} from "#/db/schema";
import { searchQuery } from "#/integrations/search/search.server";
import type { Actor } from "../access/access.server";
import { inOffice, under, verified } from "../access/access-sql.server";
import { administers } from "../outbound/held.server";
import { heldCount, stale } from "./health.server";
import type { Lookup, Operation } from "./input";
import { follows, type Notify } from "./notices.server";
import {
	discardDraft,
	type Enqueue,
	review,
	sendDraft,
} from "./outbound.server";
import { mayWork } from "./people.server";
import { listHeld, resolveHeld } from "./quarantine.server";
import {
	attribution,
	check,
	type Database,
	logMail,
	right,
	workRight,
} from "./rights.server";
import { mailWords } from "./schema";
import {
	moveThreads,
	record,
	signatureOf,
	staysRead,
	touch,
} from "./team.server";

type Reader = Pick<Database, "select">;
const person = sql`"user"."id"`;
const boxColumn = sql`"mailbox"."id"`;
const everyone = (a: Actor) =>
	or(
		right(a, "view", boxColumn),
		right(a, "reply", boxColumn),
		right(a, "send", boxColumn),
		right(a, "manage", boxColumn),
	);
// Columns of the thread for a select list, where a bare name would be ambiguous.
const holder = sql`"mail_thread"."assigned_to"`;
const at = sql`"mail_thread"."mailbox_id"`;
// Somebody has it who can still work here. What a person leaves behind when
// they lose access goes back to everyone.
const taken = sql<boolean>`(${holder} is not null and ${mayWork(holder, at)})`;
const live = sql<boolean>`("mail_thread"."state"<>'resolved')`;
const messageIn = (states: readonly string[], a: Actor) =>
	sql<boolean>`exists(select 1 from mail_message m where m.thread_id="mail_thread"."id" and ${seen(a)} and m.status in (${sql.join(
		states.map((state) => sql`${state}`),
		sql`,`,
	)}))`;
// A draft belongs to its author. Colleagues see that there is one, not its text.
const seen = (a: Actor) =>
	sql`(m.status<>'draft' or (m.actor_id=${a.userId} and ${inOffice(a, sql`m.office_id`)}))`;
function folder(a: Actor, view: Lookup["view"]) {
	switch (view) {
		case "all":
			return undefined;
		case "unassigned":
			return sql<boolean>`(${live} and not ${taken})`;
		case "mine":
			return sql<boolean>`(${live} and ${holder}=${a.userId})`;
		case "assigned":
			return sql<boolean>`(${live} and ${taken})`;
		case "due":
			return sql<boolean>`(${live} and coalesce("mail_thread"."follow_up"<=now(),false))`;
		case "unread":
			return unread(a);
		case "sent":
			return messageIn(["sent", "partial"], a);
		case "drafts":
			return messageIn(["draft"], a);
		case "review":
			return messageIn(
				["failed", "held", "partial", "uncertain", "restricted"],
				a,
			);
		default:
			return sql<boolean>`("mail_thread"."state"=${view})`;
	}
}
// The other side: who wrote last, or whom the association wrote to.
const party = (a: Actor) =>
	sql<
		string | null
	>`coalesce((select m.sender from mail_message m where m.thread_id="mail_thread"."id" and m.status='received' and not m.bounce order by m.received_at desc limit 1),
 (select m.recipients[1] from mail_message m where m.thread_id="mail_thread"."id" and m.status<>'received' and ${seen(a)} order by m.received_at desc limit 1))`;
const unread = (a: Actor) =>
	sql<boolean>`not exists(select 1 from mail_read r where r.thread_id="mail_thread"."id" and r.user_id=${a.userId} and r.version>="mail_thread"."version")`;
// Every word has to occur, and the start of a word is enough. Addresses and
// subjects also match in the middle.
function matching(a: Actor, q: string) {
	const words = sql`regexp_replace(${searchQuery(q)}::text, '''( |$|\\))', ''':*\\1', 'g')::tsquery`;
	const part = (text: SQL) => sql`position(lower(${q}) in lower(${text}))>0`;
	return sql`(${part(sql`concat_ws(' ',${threads.subject},array_to_string(${threads.tags},' '))`)}
 or ${threads.id} in (select m.thread_id from mail_message m where ${mailWords(sql`m.subject`, sql`m.body`)} @@ ${words} and ${seen(a)})
 or ${threads.id} in (select m.thread_id from mail_message m where ${part(sql`concat_ws(' ',m.subject,m.sender,array_to_string(m.recipients||m.cc||m.bcc,' '))`)} and ${seen(a)})
 or ${threads.id} in (select n.thread_id from mail_note n where to_tsvector('simple',n.body) @@ ${words}))`;
}
const counted = [
	"open",
	"waiting",
	"resolved",
	"unassigned",
	"mine",
	"assigned",
	"due",
	"unread",
	"drafts",
	"review",
] as const;

/** The mailboxes somebody can choose, for addresses that name one. */
export const mailboxNames = (database: Reader, a: Actor) =>
	database
		.select({ id: boxes.id, title: boxes.title, address: boxes.address })
		.from(boxes)
		.where(everyone(a))
		.orderBy(asc(boxes.title));

export async function inbox(database: Database, a: Actor, input: Lookup) {
	const available = await database
		.select({
			id: boxes.id,
			title: boxes.title,
			address: boxes.address,
			aliases: boxes.aliases,
			kind: boxes.kind,
			retired: sql<boolean>`${boxes.retiredAt} is not null`,
			signature: boxes.signature,
			templates: boxes.templates,
			autoSync: boxes.autoSync,
			lastSync: boxes.lastSync,
			syncState: boxes.syncState,
			syncProblem: boxes.syncProblem,
			failingSince: boxes.failingSince,
			stale,
			open: sql<number>`case when ${right(a, "view", boxColumn)} then (select count(*)::int from mail_thread
 where "mail_thread"."mailbox_id"="mailbox"."id" and "mail_thread"."state"='open'
 and exists(select 1 from mail_message m where m.thread_id="mail_thread"."id" and ${seen(a)})) else 0 end`,
			held: sql<number>`case when ${right(a, "manage", boxColumn)} then ${heldCount} else 0 end`,
			view: right(a, "view", boxColumn),
			reply: right(a, "reply", boxColumn),
			send: right(a, "send", boxColumn),
			manage: right(a, "manage", boxColumn),
		})
		.from(boxes)
		.where(everyone(a))
		.orderBy(asc(boxes.title));
	// A conversation that is only somebody's unsent draft is not there yet.
	const read = and(
		right(a, "view", threads.mailboxId),
		input.mailboxId ? eq(threads.mailboxId, input.mailboxId) : undefined,
		sql`exists(select 1 from mail_message m where m.thread_id=${threads.id} and ${seen(a)})`,
	);
	const { view, q, tag } = input;
	const rows = await database
		.select({
			id: threads.id,
			mailboxId: threads.mailboxId,
			subject: threads.subject,
			state: threads.state,
			priority: threads.priority,
			assignedTo: threads.assignedTo,
			assignee: sql<
				string | null
			>`(select u.name from "user" u where u.id=${holder})`,
			taken,
			party: party(a),
			tags: threads.tags,
			lastMessageAt: threads.lastMessageAt,
			followUp: threads.followUp,
			unread: unread(a),
			// How the newest message begins. Drafts belong to who writes them.
			begins: sql<
				string | null
			>`(select left(btrim(regexp_replace(left(m.body,1000),'\\s+',' ','g')),160) from mail_message m where m.thread_id="mail_thread"."id" and m.status<>'draft' and not m.incomplete order by m.received_at desc limit 1)`,
		})
		.from(threads)
		.where(
			and(
				read,
				folder(a, view),
				q ? matching(a, q) : undefined,
				tag ? sql`${tag}=any(${threads.tags})` : undefined,
			),
		)
		.orderBy(
			desc(threads.priority),
			desc(threads.lastMessageAt),
			desc(threads.id),
		)
		.offset(input.page * 25)
		.limit(26);
	const [counts] = await database
		.select(
			Object.fromEntries(
				counted.map((name) => [
					name,
					sql<number>`(count(*) filter (where ${folder(a, name)}))::int`,
				]),
			) as Record<(typeof counted)[number], SQL<number>>,
		)
		.from(threads)
		.where(read);
	// The tags of what is not closed yet, the most used ones first.
	const { rows: tags } = await database.execute<{ tag: string; n: number }>(
		sql`select tag, count(*)::int as n from ${threads} cross join lateral unnest(${threads.tags}) as tag
 where ${read} and ${live} group by tag order by n desc, tag limit 30`,
	);
	const kept = await database
		.select({
			id: searches.id,
			name: searches.name,
			q: searches.words,
			view: searches.folder,
			tag: searches.tag,
			mailboxId: searches.mailboxId,
		})
		.from(searches)
		.where(
			and(
				eq(searches.userId, a.userId),
				verified(a),
				or(
					isNull(searches.mailboxId),
					right(a, "view", sql`"mail_search"."mailbox_id"`),
				),
			),
		)
		.orderBy(asc(searches.name));
	const own = and(
		eq(messages.actorId, a.userId),
		right(a, "send", messages.mailboxId),
		eq(messages.status, "draft"),
		sql`${messages.replyToId} is null and ${inOffice(a, messages.officeId)}`,
	);
	const drafts = await database
		.select({
			id: messages.id,
			threadId: messages.threadId,
			subject: messages.subject,
		})
		.from(messages)
		.where(
			and(
				own,
				input.mailboxId ? eq(messages.mailboxId, input.mailboxId) : undefined,
			),
		)
		.limit(50);
	const detail = input.threadId
		? await conversation(database, a, input.threadId)
		: null;
	const box =
		detail?.thread.mailboxId ??
		input.mailboxId ??
		(available.length === 1 ? available[0].id : undefined);
	const access = box ? available.find((b) => b.id === box) : null;
	const people =
		box && access?.view
			? await database
					.select({
						id: user.id,
						name: user.name,
						eligible: mayWork(person, box),
					})
					.from(user)
					.where(
						and(
							right(a, "view", box),
							sql`(${mayWork(person, box)} or exists(select 1 from mail_thread t where t.mailbox_id=${box} and t.assigned_to="user"."id"))`,
						),
					)
					.orderBy(asc(user.name))
			: [];
	const summary =
		box && access?.manage && access.view
			? await database
					.select({
						id: threads.assignedTo,
						count: sql<number>`count(*)::int`,
						next: sql<string | null>`min(${threads.followUp})::text`,
					})
					.from(threads)
					.where(
						and(
							eq(threads.mailboxId, box),
							right(a, "view", box),
							right(a, "manage", box),
							ne(threads.state, "resolved"),
						),
					)
					.groupBy(threads.assignedTo)
			: [];
	// Shown next to the text before it goes out, for a reply and for a new message.
	const signing = async (action: "reply" | "send") =>
		box && access?.[action]
			? signatureOf(
					database,
					under(a, `mailbox.${action}`, { mailboxId: box }),
					box,
				)
			: null;
	const held = box && access?.manage ? await listHeld(database, a, box) : [];
	return {
		available,
		held,
		rows: rows.slice(0, 25),
		more: rows.length > 25,
		detail,
		drafts,
		people,
		// The mailbox that the people and the signature are for.
		about: box ?? null,
		summary,
		counts,
		tags,
		searches: kept,
		signing: { reply: await signing("reply"), send: await signing("send") },
	};
}

/**
 * What waits in the mailboxes this person reads, for the overview and the menu:
 * nobody has it, or they do. The same rule as the folders of the inbox.
 */
export async function glance(database: Reader, a: Actor, limit = 6) {
	const list = async (view: "unassigned" | "mine") => {
		const where = and(
			right(a, "view", threads.mailboxId),
			sql`exists(select 1 from mail_message m where m.thread_id=${threads.id} and ${seen(a)})`,
			folder(a, view),
		);
		const [all] = await database
			.select({
				n: sql<number>`count(*)::int`,
			})
			.from(threads)
			.where(where);
		const rows =
			limit && all.n
				? await database
						.select({
							id: threads.id,
							subject: threads.subject,
							box: sql<string>`(select b.title from mailbox b where b.id="mail_thread"."mailbox_id")`,
							party: party(a),
							priority: threads.priority,
							followUp: threads.followUp,
							lastMessageAt: threads.lastMessageAt,
							unread: unread(a),
						})
						.from(threads)
						.where(where)
						.orderBy(
							desc(threads.priority),
							desc(threads.lastMessageAt),
							desc(threads.id),
						)
						.limit(limit)
				: [];
		return { count: all.n, rows };
	};
	return { unassigned: await list("unassigned"), mine: await list("mine") };
}

/** Conversations this person has not read, as the folder for them counts. */
export async function unreadMail(database: Reader, a: Actor) {
	const [all] = await database
		.select({ n: sql<number>`count(*)::int` })
		.from(threads)
		.where(
			and(
				right(a, "view", threads.mailboxId),
				sql`exists(select 1 from mail_message m where m.thread_id=${threads.id} and ${seen(a)})`,
				unread(a),
			),
		);
	return all.n;
}

async function conversation(database: Database, a: Actor, id: string) {
	const view = and(
		right(a, "view", threads.mailboxId),
		sql`exists(select 1 from mail_message m where m.thread_id=${threads.id} and ${seen(a)})`,
	);
	// A sender without read access can preview their own outgoing draft.
	// Keep colleagues' assignment, dates, priority and tags out of that response.
	const reader = right(a, "view", sql`"mail_thread"."mailbox_id"`);
	const [thread] = await database
		.select({
			id: threads.id,
			mailboxId: threads.mailboxId,
			version: threads.version,
			messageVersion: threads.messageVersion,
			unread: sql<boolean>`(${reader} and ${unread(a)})`,
			following: follows(a.userId, sql`"mail_thread"."id"`),
			taken: sql<boolean>`(${reader} and ${taken})`,
			subject: threads.subject,
			assignedTo: sql<
				string | null
			>`case when ${reader} then ${threads.assignedTo} end`,
			followUp:
				sql<Date | null>`case when ${reader} then ${threads.followUp} end`.mapWith(
					threads.followUp,
				),
			state: sql<
				typeof threads.$inferSelect.state
			>`case when ${reader} then ${threads.state} else 'open' end`,
			priority: sql<boolean>`case when ${reader} then ${threads.priority} else false end`,
			tags: sql<
				string[]
			>`case when ${reader} then ${threads.tags} else '{}'::text[] end`,
		})
		.from(threads)
		.where(
			and(
				eq(threads.id, id),
				or(
					view,
					and(
						right(a, "send", threads.mailboxId),
						sql`exists(select 1 from mail_message m where m.thread_id=${threads.id} and m.actor_id=${a.userId} and m.status='draft' and ${inOffice(a, sql`m.office_id`)} and m.reply_to_id is null)`,
					),
				),
			),
		);
	if (!thread) return null;
	const mine = and(
		eq(messages.actorId, a.userId),
		inOffice(a, messages.officeId),
	);
	const visible = or(
		and(
			right(a, "view", messages.mailboxId),
			or(ne(messages.status, "draft"), mine),
		),
		and(
			mine,
			right(a, "send", messages.mailboxId),
			eq(messages.status, "draft"),
			isNull(messages.replyToId),
		),
	);
	const contents = await database
		.select({
			id: messages.id,
			status: messages.status,
			sender: messages.sender,
			recipients: messages.recipients,
			replyTo: messages.replyTo,
			cc: messages.cc,
			bcc: messages.bcc,
			bounced: messages.bounced,
			incomplete: messages.incomplete,
			sentCopy: messages.sentCopy,
			body: messages.body,
			formatted: messages.formatted,
			signature: messages.signature,
			subject: messages.subject,
			author: user.name,
			officeId: messages.officeId,
			office: offices.title,
			mine: sql<boolean>`(${messages.actorId}=${a.userId} and ${inOffice(a, messages.officeId)})`,
			receivedAt: messages.receivedAt,
			bounce: messages.bounce,
			replyToId: messages.replyToId,
			draftVersion: messages.draftVersion,
			threadVersion: messages.threadVersion,
		})
		.from(messages)
		.leftJoin(user, eq(messages.actorId, user.id))
		.leftJoin(offices, eq(messages.officeId, offices.id))
		.where(and(eq(messages.threadId, id), visible))
		.orderBy(asc(messages.receivedAt));
	const ids = contents.map((m) => m.id);
	const attachments = await database
		.select({
			id: files.id,
			messageId: files.messageId,
			name: files.name,
			bytes: files.bytes,
		})
		.from(files)
		.innerJoin(messages, eq(messages.id, files.messageId))
		.where(and(inArray(files.messageId, ids), visible));
	const history = await database
		.select({
			id: attempts.id,
			messageId: attempts.messageId,
			createdAt: attempts.createdAt,
			accepted: attempts.accepted,
			outcome: attempts.outcome,
			author: user.name,
			office: offices.title,
			// For those who may release held mail, as under Operations.
			heldId: sql<
				string | null
			>`case when ${administers(a)} then (select h.id from held_mail h where h.kind='mailbox' and h.state='held' and h.ref=${attempts.id}::text) end`,
		})
		.from(attempts)
		.leftJoin(user, eq(attempts.actorId, user.id))
		.leftJoin(offices, eq(attempts.officeId, offices.id))
		.innerJoin(messages, eq(messages.id, attempts.messageId))
		.where(and(inArray(attempts.messageId, ids), visible))
		.orderBy(asc(attempts.createdAt));
	const internal = await database
		.select({
			id: notes.id,
			name: user.name,
			office: offices.title,
			body: notes.body,
			createdAt: notes.createdAt,
		})
		.from(notes)
		.leftJoin(user, eq(notes.actorId, user.id))
		.leftJoin(offices, eq(notes.officeId, offices.id))
		.where(and(eq(notes.threadId, id), right(a, "view", thread.mailboxId)))
		.orderBy(asc(notes.createdAt));
	const person = alias(user, "person");
	const log = await database
		.select({
			id: events.id,
			kind: events.kind,
			state: events.state,
			reason: events.reason,
			name: user.name,
			office: offices.title,
			person: person.name,
			createdAt: events.createdAt,
		})
		.from(events)
		.leftJoin(user, eq(events.actorId, user.id))
		.leftJoin(person, eq(events.personId, person.id))
		.leftJoin(offices, eq(events.officeId, offices.id))
		.where(and(eq(events.threadId, id), right(a, "view", thread.mailboxId)))
		.orderBy(asc(events.createdAt), asc(events.id));
	// Colleagues with an unsent answer of their own.
	const drafting = await database
		.selectDistinct({ name: user.name })
		.from(messages)
		.innerJoin(user, eq(user.id, messages.actorId))
		.where(
			and(
				eq(messages.threadId, id),
				eq(messages.status, "draft"),
				ne(messages.actorId, a.userId),
				right(a, "view", thread.mailboxId),
				mayWork(sql`"user"."id"`, thread.mailboxId),
			),
		);
	// What a draft will carry when its author sends it now.
	const shown = [];
	for (const { officeId, ...m } of contents)
		shown.push(
			m.status === "draft" && m.mine
				? {
						...m,
						signature: (
							await signatureOf(
								database,
								under(
									a,
									m.replyToId ? "mailbox.reply" : "mailbox.send",
									{ mailboxId: thread.mailboxId },
									officeId,
								),
								thread.mailboxId,
							)
						).text,
					}
				: m,
		);
	return {
		thread,
		contents: shown,
		attachments,
		history,
		internal,
		log,
		drafting: drafting.map((d) => d.name),
	};
}

export async function act(
	database: Database,
	a: Actor,
	input: Operation,
	{ notify, queue }: { notify?: Notify; queue?: Enqueue } = {},
) {
	if (input.kind === "send") {
		const { messageId, version, seen, state } = input;
		await sendDraft(database, a, messageId, version, queue, { seen, state });
		return;
	}
	if (input.kind === "discard")
		return discardDraft(database, a, input.messageId, input.version);
	if (input.kind === "review")
		return review(database, a, input.messageId, input.disposition);
	const actor = a;
	return database.transaction(async (tx) => {
		if (input.kind === "keepSearch") {
			const { q: words, view, tag = null, mailboxId = null } = input.within;
			const [allowed] = await tx
				.select({ id: user.id })
				.from(user)
				.where(
					and(
						eq(user.id, a.userId),
						mailboxId ? right(a, "view", mailboxId) : verified(a),
					),
				);
			check(allowed);
			const values = { words, folder: view, tag, mailboxId };
			await tx
				.insert(searches)
				.values({ userId: a.userId, name: input.name, ...values })
				.onConflictDoUpdate({
					target: [searches.userId, searches.name],
					set: values,
				});
			return;
		}
		if (input.kind === "dropSearch") {
			await tx
				.delete(searches)
				.where(
					and(
						eq(searches.id, input.searchId),
						eq(searches.userId, a.userId),
						verified(a),
					),
				);
			return;
		}
		if ("mailboxId" in input) {
			const box = input.mailboxId;
			const manage = right(a, "manage", box);
			a = under(a, "mailbox.manage", { mailboxId: box });
			const [row] = await tx
				.select({ id: boxes.id, state: boxes.syncState })
				.from(boxes)
				.where(and(eq(boxes.id, box), manage))
				.for("update");
			check(row);
			if (input.kind === "dismissHeld") return resolveHeld(tx, a, input);
			if (input.kind === "sync" || input.kind === "retryHeld") {
				check(row.state !== "unconfigured");
				if (input.kind === "retryHeld") await resolveHeld(tx, a, input);
				const { sendJobInTransaction } = await import(
					"#/integrations/jobs/client.server"
				);
				await sendJobInTransaction(tx, "mail.sync", {
					mailboxId: box,
					userId: a.userId,
					officeId: a.officeId,
				});
			} else if (input.kind === "settings") {
				check(!input.autoSync || row.state !== "unconfigured");
				await tx
					.update(boxes)
					.set({
						signature: input.signature,
						templates: input.templates,
						autoSync: input.autoSync,
						...attribution(a),
					})
					.where(and(eq(boxes.id, box), manage));
			} else {
				const rows = await tx
					.select()
					.from(threads)
					.where(
						and(
							eq(threads.mailboxId, box),
							eq(threads.assignedTo, input.from),
							ne(threads.state, "resolved"),
							manage,
							right(a, "view", box),
						),
					)
					.orderBy(asc(threads.id))
					.for("update");
				check(rows.length);
				await moveThreads(tx, actor, rows, { assignedTo: input.to }, notify);
			}
			if (input.kind !== "retryHeld")
				await logMail(tx, a, input.kind, box, "mailbox");
			return;
		}
		if (input.kind === "triage") {
			const ids = [...new Set(input.threadIds)];
			const rows = await tx
				.select()
				.from(threads)
				.where(
					and(
						inArray(threads.id, ids),
						workRight(a, threads.mailboxId),
						sql`exists(select 1 from mail_message m where m.thread_id=${threads.id} and ${seen(a)})`,
					),
				)
				.orderBy(asc(threads.id))
				.for("update");
			check(rows.length === ids.length);
			await moveThreads(tx, a, rows, input, notify);
			return;
		}
		if (input.kind === "follow") {
			const [thread] = await tx
				.select({ id: threads.id })
				.from(threads)
				.where(
					and(
						eq(threads.id, input.threadId),
						right(a, "view", threads.mailboxId),
					),
				);
			check(thread);
			const { following } = input;
			await tx
				.insert(reads)
				.values({
					threadId: thread.id,
					userId: a.userId,
					version: 0,
					following,
				})
				.onConflictDoUpdate({
					target: [reads.userId, reads.threadId],
					set: { following },
				});
			return;
		}
		const access = and(
			eq(threads.id, input.threadId),
			eq(threads.version, input.version),
			input.kind === "mark"
				? right(a, "view", threads.mailboxId)
				: workRight(a, threads.mailboxId),
		);
		const [thread] = await tx
			.select()
			.from(threads)
			.where(access)
			.for("update");
		check(thread);
		a = under(a, "mailbox.view", { mailboxId: thread.mailboxId });
		if (input.kind === "mark") {
			const version = input.read ? thread.version : 0;
			await tx
				.insert(reads)
				.values({ threadId: thread.id, userId: a.userId, version })
				.onConflictDoUpdate({
					target: [reads.userId, reads.threadId],
					set: { version },
				});
			return;
		}
		if (input.kind === "note") {
			await tx
				.insert(notes)
				.values({ threadId: thread.id, ...attribution(a), body: input.body });
			await tx.update(threads).set(touch).where(access);
			await staysRead(tx, [thread.id], a.userId);
		} else {
			const { assignedTo, state, priority, tags } = input;
			await moveThreads(tx, actor, [thread], { assignedTo, state }, notify);
			const followUp = input.followUp ? new Date(input.followUp) : null;
			if (
				priority === thread.priority &&
				followUp?.getTime() === thread.followUp?.getTime() &&
				tags.join("\n") === thread.tags.join("\n")
			)
				return;
			await tx
				.update(threads)
				.set({ ...touch, followUp, priority, tags })
				.where(eq(threads.id, thread.id));
			await staysRead(tx, [thread.id]);
			await record(tx, a, thread.id, { kind: "details" });
			await logMail(tx, a, "details", thread.id, "mail_thread");
			return;
		}
		await logMail(tx, a, input.kind, thread.id, "mail_thread");
	});
}
