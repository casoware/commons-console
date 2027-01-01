import { and, asc, desc, eq, inArray, ne, or, sql } from "drizzle-orm";
import {
	mailAttempts as attempts,
	mailboxes as boxes,
	mailFiles as files,
	mailMessages as messages,
	mailNotes as notes,
	mailReads as reads,
	mailThreads as threads,
	user,
} from "#/db/schema";
import type { Actor } from "../access/access.server";
import { inForce, inOffice, under } from "../access/access-sql.server";
import { heldCount, stale } from "./health.server";
import type { Lookup, Operation } from "./input";
import { review, sendDraft } from "./outbound.server";
import { listHeld, resolveHeld } from "./quarantine.server";
import {
	attribution,
	check,
	type Database,
	logMail,
	right,
} from "./rights.server";

const boxColumn = sql`"mailbox"."id"`;
const everyone = (a: Actor) =>
	or(
		right(a, "view", boxColumn),
		right(a, "reply", boxColumn),
		right(a, "send", boxColumn),
		right(a, "manage", boxColumn),
	);
const touch = {
	updatedAt: sql`statement_timestamp()`,
	version: sql`${threads.version}+1`,
};
function candidates(box: string) {
	return sql<boolean>`exists(select 1 from access_grant g where g.mailbox_id=${box} and g.action='mailbox.view' and
 ${inForce("g")} and
 (g.user_id="user"."id" or exists(select 1 from office_term t where t.office_id=g.office_id and ${inForce("t")} and
 (t.user_id="user"."id" or exists(select 1 from delegation d where d.term_id=t.id and d.grant_id=g.id and d.user_id="user"."id"
 and ${inForce("d")})))))`;
}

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
			held: sql<number>`case when ${right(a, "manage", boxColumn)} then ${heldCount} else 0 end`,
			view: right(a, "view", boxColumn),
			reply: right(a, "reply", boxColumn),
			send: right(a, "send", boxColumn),
			manage: right(a, "manage", boxColumn),
		})
		.from(boxes)
		.where(everyone(a))
		.orderBy(asc(boxes.title));
	const read = right(a, "view", threads.mailboxId);
	const unread = sql<boolean>`not exists(select 1 from mail_read r where r.thread_id="mail_thread"."id" and r.user_id=${a.userId} and r.version>="mail_thread"."version")`;
	const { view, q } = input;
	const filter =
		view === "all"
			? undefined
			: view === "mine"
				? eq(threads.assignedTo, a.userId)
				: view === "due"
					? and(ne(threads.state, "resolved"), sql`${threads.followUp}<=now()`)
					: view === "unread"
						? unread
						: view === "sent" || view === "drafts" || view === "review"
							? sql`exists(select 1 from mail_message m where m.thread_id=${threads.id} and ${view === "review" ? sql`m.status in ('failed','held','partial','uncertain','restricted')` : sql`m.status=${view === "sent" ? "sent" : "draft"}`})`
							: eq(threads.state, view);
	const rows = await database
		.select({
			id: threads.id,
			mailboxId: threads.mailboxId,
			subject: threads.subject,
			state: threads.state,
			priority: threads.priority,
			assignedTo: threads.assignedTo,
			tags: threads.tags,
			updatedAt: threads.updatedAt,
			followUp: threads.followUp,
			unread,
		})
		.from(threads)
		.where(
			and(
				read,
				input.mailboxId ? eq(threads.mailboxId, input.mailboxId) : undefined,
				filter,
				q
					? sql`(position(lower(${q}) in lower(concat_ws(' ',${threads.subject},array_to_string(${threads.tags},' '))))>0
 or exists(select 1 from mail_message m where m.thread_id=${threads.id} and position(lower(${q}) in lower(concat_ws(' ',m.sender,m.body,m.subject,array_to_string(m.recipients,' '))))>0))`
					: undefined,
			),
		)
		.orderBy(desc(threads.priority), desc(threads.updatedAt), desc(threads.id))
		.offset(input.page * 25)
		.limit(26);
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
	const box = detail?.thread.mailboxId ?? input.mailboxId;
	const access = box ? available.find((b) => b.id === box) : null;
	const people =
		box && access?.view
			? await database
					.select({ id: user.id, name: user.name, eligible: candidates(box) })
					.from(user)
					.where(
						and(
							right(a, "view", box),
							sql`(${candidates(box)} or exists(select 1 from mail_thread t where t.mailbox_id=${box} and t.assigned_to="user"."id"))`,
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
	const held = box && access?.manage ? await listHeld(database, a, box) : [];
	return {
		available,
		held,
		rows: rows.slice(0, 25),
		more: rows.length > 25,
		detail,
		drafts,
		people,
		summary,
	};
}

async function conversation(database: Database, a: Actor, id: string) {
	const view = right(a, "view", threads.mailboxId);
	// A sender without read access can preview their own outgoing draft.
	// Keep colleagues' assignment, dates, priority and tags out of that response.
	const reader = right(a, "view", sql`"mail_thread"."mailbox_id"`);
	const [thread] = await database
		.select({
			id: threads.id,
			mailboxId: threads.mailboxId,
			version: threads.version,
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
	const visible = or(
		right(a, "view", messages.mailboxId),
		and(
			eq(messages.actorId, a.userId),
			right(a, "send", messages.mailboxId),
			eq(messages.status, "draft"),
			sql`${messages.replyToId} is null and ${inOffice(a, messages.officeId)}`,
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
			subject: messages.subject,
			actorId: messages.actorId,
			author: user.name,
			mine: sql<boolean>`(${messages.actorId}=${a.userId} and ${inOffice(a, messages.officeId)})`,
			receivedAt: messages.receivedAt,
			bounce: messages.bounce,
			replyToId: messages.replyToId,
			draftVersion: messages.draftVersion,
			threadVersion: messages.threadVersion,
		})
		.from(messages)
		.leftJoin(user, eq(messages.actorId, user.id))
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
		})
		.from(attempts)
		.leftJoin(user, eq(attempts.actorId, user.id))
		.innerJoin(messages, eq(messages.id, attempts.messageId))
		.where(and(inArray(attempts.messageId, ids), visible))
		.orderBy(asc(attempts.createdAt));
	const internal = await database
		.select({
			id: notes.id,
			name: user.name,
			body: notes.body,
			createdAt: notes.createdAt,
		})
		.from(notes)
		.leftJoin(user, eq(notes.actorId, user.id))
		.where(and(eq(notes.threadId, id), right(a, "view", thread.mailboxId)))
		.orderBy(asc(notes.createdAt));
	return { thread, contents, attachments, history, internal };
}

export async function act(database: Database, a: Actor, input: Operation) {
	if (input.kind === "send") {
		await sendDraft(database, a, input.messageId, input.version);
		return;
	}
	if (input.kind === "review")
		return review(database, a, input.messageId, input.disposition);
	return database.transaction(async (tx) => {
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
				if (input.to)
					check(
						(
							await tx
								.select({ id: user.id })
								.from(user)
								.where(and(eq(user.id, input.to), manage, candidates(box)))
						).length,
					);
				const changed = await tx
					.update(threads)
					.set({ assignedTo: input.to, ...touch })
					.where(
						and(
							eq(threads.mailboxId, box),
							eq(threads.assignedTo, input.from),
							ne(threads.state, "resolved"),
							manage,
							right(a, "view", box),
						),
					)
					.returning({ id: threads.id });
				check(changed.length);
				for (const t of changed)
					await logMail(tx, a, "transfer", t.id, "mail_thread");
			}
			if (input.kind !== "retryHeld")
				await logMail(tx, a, input.kind, box, "mailbox");
			return;
		}
		const access = and(
			eq(threads.id, input.threadId),
			eq(threads.version, input.version),
			right(a, "view", threads.mailboxId),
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
		} else {
			if (input.assignedTo)
				check(
					(
						await tx
							.select({ id: user.id })
							.from(user)
							.where(
								and(
									eq(user.id, input.assignedTo),
									right(a, "view", thread.mailboxId),
									candidates(thread.mailboxId),
								),
							)
					).length,
				);
			await tx
				.update(threads)
				.set({
					...touch,
					assignedTo: input.assignedTo,
					state: input.state,
					followUp: input.followUp ? new Date(input.followUp) : null,
					priority: input.priority,
					tags: input.tags,
				})
				.where(access);
		}
		await logMail(tx, a, input.kind, thread.id, "mail_thread");
	});
}
