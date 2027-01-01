import { and, asc, eq, sql } from "drizzle-orm";
import { mailFiles, mailMessages as messages } from "#/db/schema";
import { store } from "./attachments.server";
import type { Credentials } from "./credentials.server";
import { refusedOne } from "./faults.server";
import {
	type Connect,
	type MailClient,
	openImap,
	withImap,
} from "./imap.server";
import { composeMail } from "./outgoing.server";
import type { Database } from "./rights.server";

// Puts a copy of mail this app sent into the provider's Sent folder. The Sent
// folder is searched for the message identifier first, so neither an
// interrupted attempt nor a provider that files copies itself leads to two.
// Nothing here can change the delivery result or send anything.
export async function storeSentCopies(
	database: Database,
	c: Credentials,
	client: MailClient,
	files = store,
) {
	const pending = and(
		eq(messages.mailboxId, c.mailboxId),
		eq(messages.sentCopy, "pending"),
	);
	// A copy the provider keeps refusing is given up after a week and shown.
	await database
		.update(messages)
		.set({ sentCopy: "failed" })
		.where(and(pending, sql`${messages.sentCopyAt}<now()-interval '7 days'`));
	const queue = await database
		.select({ id: messages.id })
		.from(messages)
		.where(pending)
		.orderBy(asc(messages.sentCopyAt))
		.limit(20);
	if (!queue.length) return;
	await client.mailboxOpen(c.sentFolder, { readOnly: true });
	for (const { id } of queue)
		await database.transaction(async (tx) => {
			// The row lock keeps a second worker from filing the same message.
			const [message] = await tx
				.select()
				.from(messages)
				.where(and(pending, eq(messages.id, id)))
				.for("update", { skipLocked: true });
			if (!message) return;
			const found = await client.search(
				{ header: { "message-id": message.headerId } },
				{ uid: true },
			);
			// No answer is not the same as no copy. Try again with a later pass.
			if (!found) return;
			if (!found.length) {
				const rows = await tx
					.select()
					.from(mailFiles)
					.where(eq(mailFiles.messageId, id));
				const parts = await Promise.all(
					rows.map(async (r) => ({ name: r.name, bytes: await files.read(r) })),
				).catch(() => null);
				if (!parts) return;
				const { raw } = await composeMail(
					c,
					message,
					parts,
					message.receivedAt,
				);
				try {
					const stored = await client.append(
						c.sentFolder,
						raw,
						["\\Seen"],
						message.receivedAt,
					);
					if (!stored) return;
				} catch (error) {
					// This message was refused. Others may still be accepted.
					if (client.usable && refusedOne(error)) return;
					throw error;
				}
			}
			await tx
				.update(messages)
				.set({ sentCopy: "stored", sentCopyAt: new Date() })
				.where(eq(messages.id, id));
		});
}

// Right after a delivery. A failure waits for the next sync of the mailbox.
export async function fileNow(
	database: Database,
	c: Credentials,
	signal: AbortSignal,
	files = store,
	connect: Connect = openImap,
) {
	try {
		await withImap(c.imap, signal, connect, (client) =>
			storeSentCopies(database, c, client, files),
		);
	} catch {
		// Provider details are sensitive. The copy stays marked as missing.
	}
}
