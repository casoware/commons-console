import {
	and,
	eq,
	inArray,
	notInArray,
	type SQL,
	type SQLWrapper,
	sql,
} from "drizzle-orm";
import { mailboxes as boxes, mailThreads as threads, user } from "#/db/schema";
import type { NotificationInput } from "#/integrations/notifications/notifications.server";
import { getLogger } from "#/integrations/observability/runtime.server";
import type { NoticeKey } from "../notifications/catalog";
import { wants } from "../notifications/choices.server";
import { pathOf } from "../references/kinds";
import { referenceFor } from "../references/references.server";
import { mayRead, mayWork } from "./people.server";
import type { Tx } from "./rights.server";

// Tells people about work in the shared mailboxes. A notice names the mailbox
// and the colleague and links to the conversation. It holds no subject, sender
// or text, because it also goes to a private address and outlives access.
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

const person = sql`"user"."id"`;
// Another notice of the same thing within a quarter of an hour adds nothing.
// It also keeps a flood of incoming mail from becoming a flood of email.
const notJustTold = (type: string, key: string, value: string) =>
	sql`not exists(select 1 from notification n where n.recipient_id="user"."id" and n.type=${type}
 and n.metadata->>${key}=${value} and n.read_at is null and n.created_at>statement_timestamp()-interval '15 minutes')`;
// An account that uses the address of a shared mailbox would get the email back
// as a new message, and that one would cause the next notice.
const reachable = sql<boolean>`not exists(select 1 from mailbox own where lower("user"."email")=any(array_append(own.aliases,own.address)))`;

// Of these people, those who want to hear about it. Email only goes where a
// person wants it too.
const people = (
	tx: Tx,
	notice: NoticeKey,
	mailboxId: string,
	where: SQL | undefined,
) =>
	tx
		.select({
			id: user.id,
			reachable: sql<boolean>`(${reachable} and ${wants(person, notice, "email", mailboxId)})`,
		})
		.from(user)
		.where(and(where, wants(person, notice, "app", mailboxId)));
const plain = (text: string, max = 100) =>
	text
		.replace(/[<>\p{Cc}]/gu, " ")
		.trim()
		.slice(0, max);

async function tell(
	tx: Tx,
	to: { id: string; reachable: boolean }[],
	box: { id: string; title: string },
	notice: { type: string; title: string; body: string; threadId?: string },
	notify: Notify,
) {
	if (!to.length) return;
	const { env } = await import("#/env");
	// A notice that cannot be made never undoes what it is about: a message that
	// arrived, or one that already went out.
	try {
		await tx.transaction(async (tx) => {
			const path = notice.threadId
				? pathOf(await referenceFor(tx, notice.threadId))
				: "/app/inbox";
			const url = new URL(path, env.APP_BASE_URL).href;
			for (const person of to)
				await notify(
					tx,
					{
						recipientId: person.id,
						type: notice.type,
						title: notice.title,
						body: `${notice.body}\n\nOpen it: ${url}`,
						metadata: {
							mailboxId: box.id,
							...(notice.threadId ? { threadId: notice.threadId } : {}),
						},
					},
					person.reachable ? ["email"] : [],
				);
		});
	} catch {
		getLogger().error({}, "A notice about shared mail could not be created");
	}
}
const boxOf = async (tx: Tx, id: string) =>
	(
		await tx
			.select({ id: boxes.id, title: boxes.title })
			.from(boxes)
			.where(eq(boxes.id, id))
	)[0];
const nameOf = async (tx: Tx, id: string) =>
	plain(
		(await tx.select({ name: user.name }).from(user).where(eq(user.id, id)))[0]
			?.name ?? "",
	) || "A colleague";

/** Somebody else gave these conversations of one mailbox to a person. */
export async function tellAssigned(
	tx: Tx,
	{
		to,
		by,
		mailboxId,
		threadIds,
	}: { to: string; by: string; mailboxId: string; threadIds: string[] },
	notify: Notify = create,
) {
	if (to === by || !threadIds.length) return;
	const box = await boxOf(tx, mailboxId);
	const title = plain(box.title);
	const one = threadIds.length === 1;
	await tell(
		tx,
		await people(
			tx,
			"mail.assigned",
			mailboxId,
			and(eq(user.id, to), mayWork(person, mailboxId)),
		),
		box,
		{
			type: "mail.assigned",
			title: one
				? `A conversation in ${title} is yours`
				: `${threadIds.length} conversations in ${title} are yours`,
			body: `${await nameOf(tx, by)} assigned ${one ? "it" : "them"} to you.`,
			threadId: one ? threadIds[0] : undefined,
		},
		notify,
	);
}

/** Nobody has this conversation yet. Goes to everybody who could take it. */
export async function tellNew(
	tx: Tx,
	{
		mailboxId,
		threadId,
		except = [],
	}: { mailboxId: string; threadId: string; except?: string[] },
	notify: Notify = create,
) {
	const box = await boxOf(tx, mailboxId);
	await tell(
		tx,
		await people(
			tx,
			"mail.new",
			mailboxId,
			and(
				mayWork(person, mailboxId),
				except.length ? notInArray(user.id, except) : undefined,
				notJustTold("mail.new", "mailboxId", mailboxId),
			),
		),
		box,
		{
			type: "mail.new",
			title: `New in ${plain(box.title)}`,
			body: "Nobody has taken this conversation yet.",
			threadId,
		},
		notify,
	);
}

// A person follows what they are assigned, answered or noted, until they say
// otherwise. Their own choice always wins.
export const follows = (person: SQLWrapper | string, thread: SQLWrapper) =>
	sql<boolean>`coalesce((select r.following from mail_read r where r.thread_id=${thread} and r.user_id=${person}),
 exists(select 1 from mail_thread f where f.id=${thread} and f.assigned_to=${person})
 or exists(select 1 from mail_message f where f.thread_id=${thread} and f.actor_id=${person} and f.status<>'draft')
 or exists(select 1 from mail_note f where f.thread_id=${thread} and f.actor_id=${person}))`;

/** A message arrived, or a colleague answered. Returns who follows it. */
export async function tellFollowers(
	tx: Tx,
	{
		mailboxId,
		threadId,
		by,
	}: { mailboxId: string; threadId: string; by?: string },
	notify: Notify = create,
) {
	const following = await tx
		.select({ id: user.id })
		.from(user)
		.where(
			and(
				mayRead(sql`"user"."id"`, mailboxId),
				follows(sql`"user"."id"`, sql`${threadId}::uuid`),
			),
		);
	const ids = following.map((p) => p.id);
	const others = ids.filter((id) => id !== by);
	if (others.length) {
		const box = await boxOf(tx, mailboxId);
		await tell(
			tx,
			await people(
				tx,
				"mail.followed",
				mailboxId,
				and(
					inArray(user.id, others),
					notJustTold("mail.followed", "threadId", threadId),
				),
			),
			box,
			{
				type: "mail.followed",
				title: `New message in ${plain(box.title)}`,
				body: by
					? `${await nameOf(tx, by)} answered a conversation you follow.`
					: "A message arrived in a conversation you follow.",
				threadId,
			},
			notify,
		);
	}
	return ids;
}

/** After a message arrived. `reopened` says that the conversation was closed. */
export async function tellArrival(
	tx: Tx,
	{
		mailboxId,
		threadId,
		reopened,
	}: { mailboxId: string; threadId: string; reopened: boolean },
	notify: Notify = create,
) {
	const followers = await tellFollowers(tx, { mailboxId, threadId }, notify);
	const [free] = await tx
		.select({ id: threads.id })
		.from(threads)
		.where(
			and(
				eq(threads.id, threadId),
				sql`(${threads.assignedTo} is null or not ${mayWork(threads.assignedTo, threads.mailboxId)})`,
			),
		);
	if (free && (reopened || !followers.length))
		await tellNew(tx, { mailboxId, threadId, except: followers }, notify);
}
