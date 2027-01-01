import { randomUUID } from "node:crypto";
import { and, eq, inArray, or, sql } from "drizzle-orm";
import {
	mailAttempts as attempts,
	mailboxes,
	mailFiles,
	mailMessages as messages,
	mailThreads as threads,
} from "#/db/schema";
import { PublicError } from "#/lib/public-error";
import type { Actor, JobActor } from "../access/access.server";
import { inOffice, under } from "../access/access-sql.server";
import type { Item } from "../outbound/gate.server";
import { discard } from "../outbound/gate.server";
import { type Attachment, store } from "./attachments.server";
import { type Credentials, transportFor } from "./credentials.server";
import type { Draft } from "./input";
import { type Notify, tellFollowers } from "./notices.server";
import { composeMail, type Outgoing } from "./outgoing.server";
import {
	attribution,
	check,
	type Database,
	logMail,
	queued,
	queuedSend,
	right,
	sendRight,
	type Tx,
} from "./rights.server";
import { fileNow } from "./sent-copies.server";
import { sendSmtp } from "./smtp.server";
import { record, type State, signatureOf } from "./team.server";

type Message = typeof messages.$inferSelect;
export const staleReply =
	"Somebody answered or a new message arrived since you opened this. Your draft is saved. Read the conversation, then send it.";
export type Delivery = {
	// Restricted: not sent, because mail is limited to allowed addresses.
	outcome: "sent" | "failed" | "partial" | "uncertain" | "restricted";
	accepted: number;
};
const needsCopy = () => ({
	sentCopy: "pending" as const,
	sentCopyAt: new Date(),
});
export type Enqueue = (tx: Tx, attemptId: string) => Promise<unknown>;
async function enqueue(tx: Tx, attemptId: string): Promise<unknown> {
	const { sendJobInTransaction } = await import(
		"#/integrations/jobs/client.server"
	);
	return sendJobInTransaction(tx, "mail.deliver", { attemptId });
}

// About 16 MB once encoded, which common providers accept.
const maxAttached = 12000000;
// A reply right covers the people already in the conversation. Anyone else on a
// reply needs the right to send new mail, at every step up to the delivery.
const onlyParticipants = sql<boolean>`(${messages.replyToId} is null or not exists(
 select 1 from unnest(${messages.recipients}||${messages.cc}||${messages.bcc}) as x(address)
 where x.address not in (select unnest(array_append(p.reply_to||p.recipients||p.cc,p.sender)) from mail_message p where p.id=${messages.replyToId} and p.mailbox_id=${messages.mailboxId})))`;

export async function saveDraft(
	database: Database,
	a: Actor,
	input: Draft,
	files = store,
) {
	const { mailboxId, replyToId } = input;
	const rights = sendRight(a, mailboxId, !!replyToId);
	const acting = (named?: string | null) =>
		under(
			a,
			replyToId ? "mailbox.reply" : "mailbox.send",
			{ mailboxId },
			named,
		);
	a = acting();
	const {
		attachments,
		forwardOfId,
		forwardFiles = [],
		removeFiles = [],
	} = input;
	return files.transaction(database, async (tx, pending, removed) => {
		const [box] = await tx
			.select({ address: mailboxes.address, aliases: mailboxes.aliases })
			.from(mailboxes)
			.where(and(eq(mailboxes.id, mailboxId), rights))
			.for("share");
		check(box && [box.address, ...box.aliases].includes(input.sender));
		const values = {
			subject: input.subject,
			body: input.body,
			formatted: true,
			sender: input.sender,
			recipients: input.to,
			cc: input.cc,
			bcc: input.bcc ?? [],
		};
		let message: Message;
		if (input.messageId) {
			const [current] = await tx
				.select({ version: threads.messageVersion })
				.from(threads)
				.innerJoin(messages, eq(threads.id, messages.threadId))
				.where(
					and(
						rights,
						eq(messages.id, input.messageId),
						eq(messages.actorId, a.userId),
						eq(messages.mailboxId, mailboxId),
					),
				)
				.for("share", { of: threads });
			check(current);
			const [saved] = await tx
				.update(messages)
				.set({
					...values,
					// What its author has read so far. Sending asks for the rest.
					threadVersion: Math.min(input.threadVersion ?? 0, current.version),
					draftVersion: sql`${messages.draftVersion}+1`,
				})
				.where(
					and(
						rights,
						eq(messages.id, input.messageId),
						eq(messages.actorId, a.userId),
						eq(messages.mailboxId, mailboxId),
						eq(messages.status, "draft"),
						eq(messages.draftVersion, input.draftVersion ?? 0),
						sql`${messages.replyToId} is not distinct from ${replyToId ?? null}::uuid`,
						inOffice(a, messages.officeId),
					),
				)
				.returning();
			check(saved);
			message = saved;
			a = acting(saved.officeId);
			if (removeFiles.length) {
				const dropped = await tx
					.delete(mailFiles)
					.where(
						and(
							eq(mailFiles.messageId, message.id),
							inArray(mailFiles.id, removeFiles),
						),
					)
					.returning({ key: mailFiles.storageKey });
				removed.push(...dropped.map((f) => f.key));
			}
		} else {
			let thread: typeof threads.$inferSelect,
				refs: string[] = [];
			if (replyToId) {
				const [parent] = await tx
					.select()
					.from(messages)
					.where(
						and(
							rights,
							eq(messages.id, replyToId),
							eq(messages.mailboxId, mailboxId),
							inArray(messages.status, ["sent", "received"]),
						),
					);
				check(parent);
				refs = [parent.headerId, ...parent.references]
					.filter((s) => s.startsWith("<"))
					.slice(0, 50);
				[thread] = await tx
					.select()
					.from(threads)
					.where(and(rights, eq(threads.id, parent.threadId)))
					.for("share");
				check(thread);
			} else {
				[thread] = await tx
					.insert(threads)
					.values({ mailboxId, subject: input.subject })
					.returning();
			}
			[message] = await tx
				.insert(messages)
				.values({
					...values,
					mailboxId,
					...attribution(a),
					replyToId,
					threadId: thread.id,
					threadVersion: replyToId
						? Math.min(input.threadVersion ?? 0, thread.messageVersion)
						: thread.messageVersion,
					status: "draft",
					references: refs,
					headerId: `<${randomUUID()}@${box.address.split("@")[1]}>`,
				})
				.returning();
			if (forwardOfId) {
				const [original] = await tx
					.select({ id: messages.id })
					.from(messages)
					.where(
						and(
							right(a, "view", mailboxId),
							eq(messages.id, forwardOfId),
							eq(messages.mailboxId, mailboxId),
							eq(messages.incomplete, false),
							inArray(messages.status, ["sent", "received"]),
						),
					);
				check(original);
				if (forwardFiles.length) {
					const rows = await tx
						.select()
						.from(mailFiles)
						.where(
							and(
								eq(mailFiles.messageId, original.id),
								inArray(mailFiles.id, forwardFiles),
							),
						);
					check(rows.length === new Set(forwardFiles).size);
					check(rows.reduce((n, f) => n + f.bytes, 0) <= maxAttached);
					for (const f of rows)
						await files.write(
							tx,
							message.id,
							[{ name: f.name, bytes: await files.read(f) }],
							pending,
						);
				}
			}
		}
		await files.write(
			tx,
			message.id,
			attachments.map((part) => ({
				name: part.name,
				bytes: Buffer.from(part.content, "base64"),
			})),
			pending,
		);
		const [attached] = await tx
			.select({
				count: sql<number>`count(*)::int`,
				bytes: sql<number>`coalesce(sum(${mailFiles.bytes}),0)::float8`,
			})
			.from(mailFiles)
			.where(eq(mailFiles.messageId, message.id));
		check(attached.count <= 20 && attached.bytes <= maxAttached);
		if (replyToId) {
			const [fits] = await tx
				.select({ id: messages.id })
				.from(messages)
				.where(
					and(
						eq(messages.id, message.id),
						or(onlyParticipants, right(a, "send", mailboxId)),
					),
				);
			check(fits);
		}
		await logMail(tx, a, "draft", message.id);
		return {
			id: message.id,
			threadId: message.threadId,
			version: message.draftVersion,
		};
	});
}

/** Throws a draft away. One that was tried before stays as a cancelled message. */
export async function discardDraft(
	database: Database,
	a: Actor,
	id: string,
	version: number,
	files = store,
) {
	return files.transaction(database, async (tx, _, removed) => {
		const [draft] = await tx
			.select()
			.from(messages)
			.where(
				and(
					eq(messages.id, id),
					eq(messages.status, "draft"),
					eq(messages.draftVersion, version),
					eq(messages.actorId, a.userId),
					inOffice(a, messages.officeId),
					sql`case when ${messages.replyToId} is null then ${right(a, "send", messages.mailboxId)} else ${sendRight(a, messages.mailboxId, true)} end`,
				),
			)
			.for("update");
		check(draft);
		const [tried] = await tx
			.select({ id: attempts.id })
			.from(attempts)
			.where(eq(attempts.messageId, id))
			.limit(1);
		await logMail(
			tx,
			under(
				a,
				draft.replyToId ? "mailbox.reply" : "mailbox.send",
				{ mailboxId: draft.mailboxId },
				draft.officeId,
			),
			"discard",
			id,
		);
		if (tried) {
			await tx
				.update(messages)
				.set({ status: "cancelled" })
				.where(eq(messages.id, id));
			return;
		}
		const dropped = await tx
			.delete(mailFiles)
			.where(eq(mailFiles.messageId, id))
			.returning({ key: mailFiles.storageKey });
		removed.push(...dropped.map((f) => f.key));
		await tx.delete(messages).where(eq(messages.id, id));
	});
}

export async function sendDraft(
	database: Database,
	a: Actor,
	id: string,
	version: number,
	queue: Enqueue = enqueue,
	// `seen` is the message version on the sender's screen, given when they
	// confirmed that they read what came in. `state` is where it goes from here.
	{ seen, state }: { seen?: number; state?: State } = {},
) {
	return database.transaction(async (tx) => {
		const [draft] = await tx
			.select()
			.from(messages)
			.where(
				and(
					eq(messages.id, id),
					eq(messages.status, "draft"),
					eq(messages.draftVersion, version),
					eq(messages.actorId, a.userId),
					inOffice(a, messages.officeId),
					sql`case when ${messages.replyToId} is null then ${right(a, "send", messages.mailboxId)} else ${sendRight(a, messages.mailboxId, true)} end`,
					or(onlyParticipants, right(a, "send", messages.mailboxId)),
				),
			)
			.for("update");
		check(draft);
		a = under(
			a,
			draft.replyToId ? "mailbox.reply" : "mailbox.send",
			{ mailboxId: draft.mailboxId },
			draft.officeId,
		);
		const rights = sendRight(a, draft.mailboxId, !!draft.replyToId);
		const [before] = await tx
			.select()
			.from(threads)
			.where(and(rights, eq(threads.id, draft.threadId)))
			.for("update");
		check(before);
		if (![draft.threadVersion, seen].includes(before.messageVersion))
			throw new PublicError(staleReply);
		const [thread] = await tx
			.update(threads)
			.set({
				version: sql`${threads.version}+1`,
				messageVersion: sql`${threads.messageVersion}+1`,
				updatedAt: new Date(),
				lastMessageAt: new Date(),
				...(state ? { state } : {}),
			})
			.where(eq(threads.id, before.id))
			.returning();
		// The signature of whoever presses Send, as it is at this moment.
		const { text: signature } = await signatureOf(tx, a, draft.mailboxId);
		const [sent] = await tx
			.update(messages)
			.set({
				...attribution(a),
				status: "queued",
				threadVersion: thread.messageVersion,
				signature,
			})
			.where(and(rights, eq(messages.id, id)))
			.returning({ id: messages.id });
		check(sent);
		if (state && state !== before.state)
			await record(tx, a, thread.id, { kind: "state", state });
		const [attempt] = await tx
			.insert(attempts)
			.values({ messageId: id, ...attribution(a), outcome: "queued" })
			.returning();
		await logMail(tx, a, "queue", attempt.id, "mail_attempt");
		await queue(tx, attempt.id);
		return attempt.id;
	});
}

export async function deliver(
	c: Credentials,
	message: Outgoing,
	parts: Attachment[],
	item: Item,
	open?: Parameters<typeof sendSmtp>[4],
): Promise<Delivery> {
	return sendSmtp(
		c.smtp,
		await composeMail(c, message, parts),
		message.subject,
		item,
		open,
	);
}

// A claim is consumed once, even if SMTP accepted the message but no response
// arrived. A later job may only present the attempt for human review.
export async function processDelivery(
	database: Database,
	id: string,
	signal: AbortSignal,
	send = deliver,
	files = store,
	file = fileNow,
	notify?: Notify,
) {
	const claim = await database.transaction(async (tx) => {
		const [attempt] = await tx
			.update(attempts)
			.set({ outcome: "sending", changedAt: new Date() })
			.where(and(eq(attempts.id, id), eq(attempts.outcome, "queued")))
			.returning();
		if (!attempt?.actorId) return null;
		const [message] = await tx
			.update(messages)
			.set({ status: "sending" })
			.where(
				and(eq(messages.id, attempt.messageId), eq(messages.status, "queued")),
			)
			.returning({
				id: messages.id,
				box: messages.mailboxId,
				reply: messages.replyToId,
			});
		check(message);
		return {
			message,
			actor: {
				userId: attempt.actorId,
				officeId: attempt.officeId ?? undefined,
			} satisfies JobActor,
		};
	});
	if (!claim) return;
	const { message, actor } = claim;
	const rights = queuedSend(actor, message.box, !!message.reply);
	let result: Delivery | { outcome: "held"; accepted: number } = {
		outcome: "held",
		accepted: 0,
	};
	let handedOff = false;
	let c: Credentials | undefined;
	try {
		const [allowed] = await database
			.select({ id: mailboxes.id })
			.from(mailboxes)
			.where(and(eq(mailboxes.id, message.box), rights));
		check(allowed);
		c = await transportFor(database, message.box);
		const rows = await database
			.select()
			.from(mailFiles)
			.where(and(eq(mailFiles.messageId, message.id), rights));
		const parts = await Promise.all(
			rows.map(async (r) => ({ name: r.name, bytes: await files.read(r) })),
		);
		const [outgoing] = await database
			.select({ mail: messages })
			.from(messages)
			.innerJoin(threads, eq(threads.id, messages.threadId))
			.where(
				and(
					rights,
					eq(messages.id, message.id),
					eq(messages.status, "sending"),
					eq(messages.threadVersion, threads.messageVersion),
					or(onlyParticipants, queued(actor, "send", message.box)),
				),
			);
		check(outgoing);
		signal.throwIfAborted();
		handedOff = true;
		result = await send(c, outgoing.mail, parts, {
			kind: "mailbox",
			ref: id,
			database,
		});
	} catch {
		if (handedOff) result = { outcome: "uncertain", accepted: 0 };
	}
	const accepted = result.outcome === "sent" || result.outcome === "partial";
	await database.transaction(async (tx) => {
		const [stored] = await tx
			.update(attempts)
			.set({ ...result, changedAt: new Date() })
			.where(and(eq(attempts.id, id), eq(attempts.outcome, "sending")))
			.returning({ id: attempts.id });
		if (!stored) return;
		const [updated] = await tx
			.update(messages)
			.set({
				status: result.outcome,
				receivedAt: new Date(),
				...(accepted ? needsCopy() : {}),
			})
			.where(and(eq(messages.id, message.id), eq(messages.status, "sending")))
			.returning();
		check(updated);
		const [thread] = await tx
			.select()
			.from(threads)
			.where(eq(threads.id, updated.threadId))
			.for("update");
		// Nobody received it, so the conversation still needs somebody.
		const back = !accepted && thread.state !== "open";
		await tx
			.update(threads)
			.set({
				updatedAt: new Date(),
				version: sql`${threads.version}+1`,
				...(back ? { state: "open" as const } : {}),
			})
			.where(eq(threads.id, thread.id));
		if (back)
			await record(tx, null, thread.id, {
				kind: "state",
				state: "open",
				reason: "unsent",
			});
		if (accepted)
			await tellFollowers(
				tx,
				{
					mailboxId: thread.mailboxId,
					threadId: thread.id,
					by: actor.userId,
				},
				notify,
			);
		await logMail(tx, actor, `delivery.${result.outcome}`, id, "mail_attempt");
	});
	// The delivery is settled. Filing the copy cannot change or repeat it.
	if (accepted && c) await file(database, c, signal, files);
}
export async function review(
	database: Database,
	a: Actor,
	id: string,
	disposition: "sent" | "cancel" | "retry",
) {
	return database.transaction(async (tx) => {
		const [message] = await tx
			.select()
			.from(messages)
			.where(
				and(
					eq(messages.id, id),
					inArray(messages.status, [
						"failed",
						"held",
						"partial",
						"uncertain",
						"restricted",
					]),
					right(a, "view", messages.mailboxId),
					sql`case when ${messages.replyToId} is null then ${right(a, "send", messages.mailboxId)} else ${right(a, "reply", messages.mailboxId)} end`,
				),
			)
			.for("update");
		check(message);
		a = under(
			a,
			message.replyToId ? "mailbox.reply" : "mailbox.send",
			{ mailboxId: message.mailboxId },
			message.officeId,
		);
		const [thread] = await tx
			.select()
			.from(threads)
			.where(
				and(
					eq(threads.id, message.threadId),
					right(a, "view", message.mailboxId),
				),
			)
			.for("share");
		check(thread);
		check(disposition !== "retry" || message.status !== "partial");
		check(disposition !== "sent" || message.status !== "restricted");
		const patch =
			disposition === "retry"
				? {
						...attribution(a),
						signature: null,
						draftVersion: message.draftVersion + 1,
						bounced: [],
						sentCopy: null,
						sentCopyAt: null,
					}
				: disposition === "sent" && !message.sentCopy
					? needsCopy()
					: {};
		const status =
			disposition === "retry"
				? "draft"
				: disposition === "sent"
					? "sent"
					: "cancelled";
		await tx
			.update(messages)
			.set({ ...patch, status })
			.where(eq(messages.id, id));
		// Taken back by its sender, so there is nothing left to release.
		if (message.status === "restricted")
			await discard(
				tx,
				"mailbox",
				sql`select ${attempts.id}::text from ${attempts} where ${attempts.messageId}=${id}`,
				a.userId,
			);
		await logMail(tx, a, `review.${disposition}`, id);
	});
}

export async function flagInterrupted(database: Database) {
	await database.transaction(async (tx) => {
		const stalled = await tx
			.update(attempts)
			.set({ outcome: "uncertain", changedAt: new Date() })
			.where(
				and(
					eq(attempts.outcome, "sending"),
					sql`${attempts.changedAt}<now()-interval '10 minutes'`,
				),
			)
			.returning({ id: attempts.messageId });
		if (stalled.length)
			await tx
				.update(messages)
				.set({ status: "uncertain" })
				.where(
					and(
						inArray(
							messages.id,
							stalled.map((row) => row.id),
						),
						eq(messages.status, "sending"),
					),
				);
	});
}
