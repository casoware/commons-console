import { createHash } from "node:crypto";
import { buffer } from "node:stream/consumers";
import { fileDelivery } from "@formless63/file-delivery";
import { and, eq, ne, or } from "drizzle-orm";
import { mailFiles, mailMessages } from "#/db/schema";
import { createPrivateFiles } from "#/lib/private-files.server";
import type { Actor } from "../access/access.server";
import { check, type Database, right, type Tx } from "./rights.server";

export type Attachment = {
	name: string;
	bytes: Buffer;
	// Only of a file that the application made itself.
	type?: string;
};
const digest = (b: Buffer) => createHash("sha256").update(b).digest("hex");
export function attachmentStore(root?: string) {
	const files = createPrivateFiles(["mail"], root);
	async function write(
		tx: Tx,
		messageId: string,
		attachments: Attachment[],
		pending: string[],
	) {
		for (const part of attachments) {
			const storageKey = files.createKey("mail");
			await files.putObject(storageKey, part.bytes);
			pending.push(storageKey);
			const name =
				Array.from(part.name.replace(/[\p{Cc}\\/]/gu, "_"))
					.slice(0, 160)
					.join("") || "attachment";
			await tx.insert(mailFiles).values({
				messageId,
				name,
				storageKey,
				bytes: part.bytes.length,
				digest: digest(part.bytes),
				contentType: "application/octet-stream",
			});
		}
	}
	async function read(row: typeof mailFiles.$inferSelect) {
		const { body, contentLength } = await files.getObject(row.storageKey);
		if (contentLength !== row.bytes || row.bytes > 16 * 1024 * 1024) {
			body.destroy();
			throw new Error("Attachment unavailable");
		}
		const bytes = await buffer(body);
		check(digest(bytes) === row.digest);
		return bytes;
	}
	async function transaction<T>(
		database: Database,
		fn: (tx: Tx, pending: string[], removed: string[]) => Promise<T>,
	) {
		const pending: string[] = [];
		const removed: string[] = [];
		let committing = false;
		try {
			const value = await database.transaction(async (tx) => {
				const result = await fn(tx, pending, removed);
				committing = true;
				return result;
			});
			// The rows are gone. A file left behind is harmless.
			await Promise.allSettled(removed.map((k) => files.deleteObject(k)));
			return value;
		} finally {
			if (!committing)
				await Promise.all(pending.map((k) => files.deleteObject(k)));
		}
	}
	async function download(database: Database, a: Actor, id: string) {
		const authorized = () =>
			database
				.select({ file: mailFiles })
				.from(mailFiles)
				.innerJoin(mailMessages, eq(mailFiles.messageId, mailMessages.id))
				.where(
					and(
						eq(mailFiles.id, id),
						right(a, "view", mailMessages.mailboxId),
						// A draft belongs to its author.
						or(
							ne(mailMessages.status, "draft"),
							eq(mailMessages.actorId, a.userId),
						),
					),
				);
		const [row] = await authorized();
		check(row);
		const bytes = await read(row.file);
		check((await authorized())[0]?.file.storageKey === row.file.storageKey);
		const response = fileDelivery({
			contentType: row.file.contentType,
			filename: row.file.name,
			download: true,
			inlineTypes: [],
		});
		return new Response(new Uint8Array(bytes), {
			headers: { ...response.headers, "Cache-Control": "private, no-store" },
		});
	}
	return { write, read, transaction, download };
}
export const store = attachmentStore();
