import { randomUUID } from "node:crypto";
import { and, eq, inArray, sql } from "drizzle-orm";
import nodemailer from "nodemailer";
import {
	mailAttempts as attempts,
	mailboxes,
	mailFiles,
	mailMessages as messages,
	mailThreads as threads,
} from "#/db/schema";
import type { Actor, JobActor } from "../access/access.server";
import { type Attachment, store } from "./attachments.server";
import { type Credentials, transportFor } from "./credentials.server";
import type { Draft } from "./input";
import {
	attribution,
	check,
	type Database,
	logMail,
	queuedSend,
	right,
	sendRight,
	type Tx,
} from "./rights.server";

type Message = typeof messages.$inferSelect;
export type Delivery = {
	outcome: "sent" | "failed" | "partial" | "uncertain";
	accepted: number;
};
export type Enqueue = (tx: Tx, attemptId: string) => Promise<unknown>;
async function enqueue(tx: Tx, attemptId: string): Promise<unknown> {
	const { sendJobInTransaction } = await import(
		"#/integrations/jobs/client.server"
	);
	return sendJobInTransaction(tx, "mail.deliver", { attemptId });
}

export async function saveDraft(
	database: Database,
	a: Actor,
	input: Draft,
	files = store,
) {
	const { mailboxId, replyToId } = input;
	const rights = sendRight(a, mailboxId, !!replyToId);
	return files.transaction(database, async (tx, pending) => {
		const [box] = await tx
			.select({ address: mailboxes.address, aliases: mailboxes.aliases })
			.from(mailboxes)
			.where(and(eq(mailboxes.id, mailboxId), rights))
			.for("share");
		check(box && [box.address, ...box.aliases].includes(input.sender));
		const values = {
			subject: input.subject,
			body: input.body,
			sender: input.sender,
			recipients: input.to,
			cc: input.cc,
		};
		let message: Message;
		if (input.messageId) {
			const [current] = await tx
				.select({ version: threads.version })
				.from(threads)
				.innerJoin(messages, eq(threads.id, messages.threadId))
				.where(
					and(
						rights,
						eq(messages.id, input.messageId),
						eq(messages.actorId, a.userId),
						eq(messages.mailboxId, mailboxId),
						eq(threads.version, input.threadVersion ?? 0),
					),
				)
				.for("share", { of: threads });
			check(current);
			const [saved] = await tx
				.update(messages)
				.set({
					...values,
					threadVersion: current.version,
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
						sql`${messages.officeId} is not distinct from ${a.officeId ?? null}::uuid`,
					),
				)
				.returning();
			check(saved && !input.attachments.length);
			message = saved;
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
					.where(
						and(
							rights,
							eq(threads.id, parent.threadId),
							eq(threads.version, input.threadVersion ?? 0),
						),
					)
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
					threadVersion: thread.version,
					status: "draft",
					references: refs,
					headerId: `<${randomUUID()}@${box.address.split("@")[1]}>`,
				})
				.returning();
			await files.write(
				tx,
				message.id,
				input.attachments.map((part) => ({
					name: part.name,
					bytes: Buffer.from(part.content, "base64"),
				})),
				pending,
			);
		}
		if (replyToId) {
			const [parent] = await tx
				.select()
				.from(messages)
				.where(
					and(
						rights,
						eq(messages.id, replyToId),
						eq(messages.mailboxId, mailboxId),
					),
				);
			const eligible = [
				parent.sender,
				...parent.replyTo,
				...parent.recipients,
				...parent.cc,
			];
			check([...input.to, ...input.cc].every((to) => eligible.includes(to)));
		}
		await logMail(tx, a, "draft", message.id);
		return { id: message.id, threadId: message.threadId };
	});
}

export async function sendDraft(
	database: Database,
	a: Actor,
	id: string,
	version: number,
	queue: Enqueue = enqueue,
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
					sql`${messages.officeId} is not distinct from ${a.officeId ?? null}::uuid`,
					sql`case when ${messages.replyToId} is null then ${right(a, "send", messages.mailboxId)} else ${sendRight(a, messages.mailboxId, true)} end`,
				),
			)
			.for("update");
		check(draft);
		const rights = sendRight(a, draft.mailboxId, !!draft.replyToId);
		const [thread] = await tx
			.update(threads)
			.set({ version: sql`${threads.version}+1`, updatedAt: new Date() })
			.where(
				and(
					rights,
					eq(threads.id, draft.threadId),
					eq(threads.version, draft.threadVersion),
				),
			)
			.returning();
		check(thread);
		const [sent] = await tx
			.update(messages)
			.set({ status: "queued", threadVersion: thread.version })
			.where(and(rights, eq(messages.id, id)))
			.returning({ id: messages.id });
		check(sent);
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
	message: Pick<
		Message,
		| "sender"
		| "recipients"
		| "cc"
		| "subject"
		| "body"
		| "headerId"
		| "references"
	>,
	parts: Attachment[],
): Promise<Delivery> {
	const { smtp } = c;
	const transport = nodemailer.createTransport({
		host: smtp.host,
		port: smtp.port,
		secure: smtp.security === "tls",
		requireTLS: smtp.security === "starttls",
		auth: { user: smtp.user, pass: smtp.password },
		forceAuth: true,
		disableFileAccess: true,
		disableUrlAccess: true,
		logger: false,
		debug: false,
		connectionTimeout: 10000,
		greetingTimeout: 10000,
		socketTimeout: 30000,
		dnsTimeout: 5000,
	});
	try {
		const result = await transport.sendMail({
			from: message.sender,
			to: message.recipients,
			cc: message.cc,
			subject: message.subject,
			text: message.body,
			messageId: message.headerId,
			inReplyTo: message.references[0],
			references: [...message.references].reverse(),
			attachments: parts.map((p) => ({
				filename: p.name,
				content: p.bytes,
				contentType: "application/octet-stream",
			})),
		});
		return {
			outcome: result.rejected.length ? "partial" : "sent",
			accepted: result.accepted.length,
		};
	} catch (error) {
		const code = (error as { responseCode?: number }).responseCode;
		return {
			outcome: code && code >= 400 ? "failed" : "uncertain",
			accepted: 0,
		};
	} finally {
		transport.close();
	}
}

// A claim is consumed once, even if SMTP accepted the message but no response
// arrived. A later job may only present the attempt for human review.
export async function processDelivery(
	database: Database,
	id: string,
	signal: AbortSignal,
	send = deliver,
	files = store,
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
	try {
		const [allowed] = await database
			.select({ id: mailboxes.id })
			.from(mailboxes)
			.where(and(eq(mailboxes.id, message.box), rights));
		check(allowed);
		const c = await transportFor(database, message.box);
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
					eq(messages.threadVersion, threads.version),
				),
			);
		check(outgoing);
		signal.throwIfAborted();
		handedOff = true;
		result = await send(c, outgoing.mail, parts);
	} catch {
		if (handedOff) result = { outcome: "uncertain", accepted: 0 };
	}
	await database.transaction(async (tx) => {
		const [stored] = await tx
			.update(attempts)
			.set({ ...result, changedAt: new Date() })
			.where(and(eq(attempts.id, id), eq(attempts.outcome, "sending")))
			.returning({ id: attempts.id });
		if (!stored) return;
		const [updated] = await tx
			.update(messages)
			.set({ status: result.outcome, receivedAt: new Date() })
			.where(and(eq(messages.id, message.id), eq(messages.status, "sending")))
			.returning();
		check(updated);
		await tx
			.update(threads)
			.set({ updatedAt: new Date(), version: sql`${threads.version}+1` })
			.where(eq(threads.id, updated.threadId));
		await logMail(tx, actor, `delivery.${result.outcome}`, id, "mail_attempt");
	});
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
					inArray(messages.status, ["failed", "held", "partial", "uncertain"]),
					right(a, "view", messages.mailboxId),
					sql`case when ${messages.replyToId} is null then ${right(a, "send", messages.mailboxId)} else ${right(a, "reply", messages.mailboxId)} end`,
				),
			)
			.for("update");
		check(message);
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
		const patch =
			disposition === "retry"
				? {
						...attribution(a),
						threadVersion: thread.version,
						draftVersion: message.draftVersion + 1,
					}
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
