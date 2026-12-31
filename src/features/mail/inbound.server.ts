import { createHash } from "node:crypto";
import { and, eq, inArray, sql } from "drizzle-orm";
import { ImapFlow } from "imapflow";
import { type AddressObject, simpleParser } from "mailparser";
import { mailboxes, mailCursors, mailMessages, mailThreads } from "#/db/schema";
import type { JobActor } from "../access/access.server";
import { store } from "./attachments.server";
import { type Credentials, transportFor } from "./credentials.server";
import { check, type Database, logMail, queued } from "./rights.server";

const maxBytes = 16 * 1024 * 1024;
const header = (s?: string) =>
	s && /^<[^<>\s]{1,500}>$/.test(s) ? s : undefined;
function addresses(value?: AddressObject | AddressObject[]) {
	return [value ?? []]
		.flat()
		.flatMap((v) => v.value.map((row) => row.address?.toLowerCase() ?? ""))
		.filter(Boolean);
}
type MailSource = {
	box: string;
	sent: boolean;
	uid: number;
	validity: string;
	raw: Buffer;
	receivedAt: Date;
};
export async function importMail(
	database: Database,
	actor: JobActor,
	data: MailSource,
	files = store,
) {
	const { box, raw, sent, uid, validity } = data;
	check(raw.length <= maxBytes);
	const parsed = await simpleParser(raw, {
		keepCidLinks: true,
		skipTextToHtml: true,
		maxHeadSize: 128 * 1024,
		maxChildNodes: 100,
	});
	const source =
		(sent ? "sent:" : "inbox:") +
		createHash("sha256").update(raw).digest("hex");
	const headerId = header(parsed.messageId) ?? source;
	const references = [
		parsed.inReplyTo,
		...[parsed.references ?? []].flat().reverse(),
	]
		.map(header)
		.filter((s): s is string => !!s)
		.slice(0, 50);
	const subject = (parsed.subject || "(No subject)").slice(0, 500);
	const folder = sent ? "sent" : "inbox";
	const bounce =
		!sent &&
		(/delivery-status/i.test(
			JSON.stringify(parsed.headers.get("content-type") ?? ""),
		) ||
			parsed.attachments.some(
				(a) => a.contentType === "message/delivery-status",
			));
	const rights = queued(actor, "manage", box);
	return files.transaction(database, async (tx, pending) => {
		const [allowed] = await tx
			.select({ id: mailboxes.id })
			.from(mailboxes)
			.where(and(eq(mailboxes.id, box), rights))
			.for("update");
		check(allowed);
		const [seen] = await tx
			.select({ id: mailMessages.id })
			.from(mailMessages)
			.where(
				and(
					rights,
					eq(mailMessages.mailboxId, box),
					sent
						? sql`(${mailMessages.source}=${source} or (${mailMessages.headerId}=${headerId} and ${mailMessages.status}='sent'))`
						: eq(mailMessages.source, source),
				),
			)
			.limit(1);
		if (!seen) {
			const [parent] = references.length
				? await tx
						.select({ id: mailMessages.threadId })
						.from(mailMessages)
						.where(
							and(
								rights,
								eq(mailMessages.mailboxId, box),
								inArray(mailMessages.headerId, references),
							),
						)
						.limit(1)
				: [];
			const [thread] = parent
				? await tx
						.update(mailThreads)
						.set({
							version: sql`${mailThreads.version}+1`,
							updatedAt: new Date(),
							...(!sent ? { state: "open" as const } : {}),
						})
						.where(
							and(
								rights,
								eq(mailThreads.id, parent.id),
								eq(mailThreads.mailboxId, box),
							),
						)
						.returning({ id: mailThreads.id })
				: await tx
						.insert(mailThreads)
						.values({
							mailboxId: box,
							subject,
							state: sent ? "waiting" : "open",
							updatedAt: data.receivedAt,
						})
						.returning({ id: mailThreads.id });
			check(thread);
			const [inserted] = await tx
				.insert(mailMessages)
				.values({
					mailboxId: box,
					threadId: thread.id,
					status: sent ? "sent" : "received",
					headerId,
					references,
					sender: addresses(parsed.from)[0] ?? "(Unknown sender)",
					replyTo: addresses(parsed.replyTo),
					recipients: addresses(parsed.to),
					cc: addresses(parsed.cc),
					subject,
					body: (parsed.text ?? "").replaceAll("\0", ""),
					receivedAt: data.receivedAt,
					bounce,
					source,
				})
				.returning({ id: mailMessages.id });
			await files.write(
				tx,
				inserted.id,
				parsed.attachments.map((a) => ({
					name: a.filename ?? "attachment",
					bytes: a.content,
				})),
				pending,
			);
			await logMail(tx, actor, bounce ? "bounce" : "receive", inserted.id);
		}
		await tx
			.insert(mailCursors)
			.values({ mailboxId: box, folder, validity, lastUid: uid })
			.onConflictDoUpdate({
				target: [mailCursors.mailboxId, mailCursors.folder],
				set: {
					validity,
					lastUid: sql`case when ${mailCursors.validity}=${validity} then greatest(${mailCursors.lastUid},${uid}) else ${uid} end`,
				},
			});
		return !seen;
	});
}

export async function fetchFolders(
	database: Database,
	a: JobActor,
	c: Credentials,
	signal: AbortSignal,
) {
	const { imap, mailboxId: box } = c;
	const client = new ImapFlow({
		host: imap.host,
		port: imap.port,
		auth: { user: imap.user, pass: imap.password },
		secure: imap.security === "tls",
		doSTARTTLS: imap.security === "starttls" ? true : undefined,
		logger: false,
		disableAutoIdle: true,
		maxLiteralSize: maxBytes,
		connectionTimeout: 10000,
		greetingTimeout: 10000,
		socketTimeout: 30000,
	});
	client.on("error", () => client.close());
	const abort = () => client.close();
	signal.addEventListener("abort", abort, { once: true });
	let more = false;
	try {
		signal.throwIfAborted();
		await client.connect();
		for (const sent of [false, true]) {
			const folder = sent ? "sent" : "inbox";
			const selected = await client.mailboxOpen(sent ? c.sentFolder : "INBOX", {
				readOnly: true,
			});
			const validity = String(selected.uidValidity);
			const [cursor] = await database
				.select()
				.from(mailCursors)
				.where(
					and(
						eq(mailCursors.mailboxId, box),
						eq(mailCursors.folder, folder),
						queued(a, "manage", box),
					),
				);
			const from = cursor?.validity === validity ? cursor.lastUid + 1 : 1;
			if (from >= selected.uidNext) continue;
			const until = Math.min(selected.uidNext - 1, from + 999);
			const available = await client.fetchAll(
				`${from}:${until}`,
				{ uid: true, size: true },
				{ uid: true },
			);
			const batch = available.sort((x, y) => x.uid - y.uid).slice(0, 25);
			for (const item of batch) {
				signal.throwIfAborted();
				check((item.size ?? maxBytes) <= maxBytes);
				const message = await client.fetchOne(
					String(item.uid),
					{ uid: true, source: true, internalDate: true },
					{ uid: true },
				);
				check(message);
				check(message.source && message.uid === item.uid);
				await importMail(database, a, {
					box,
					sent,
					uid: item.uid,
					validity,
					raw: message.source,
					receivedAt: message.internalDate
						? new Date(message.internalDate)
						: new Date(),
				});
			}
			if (batch.length === available.length) {
				await database.transaction(async (tx) => {
					const [authorized] = await tx
						.select({ id: mailboxes.id })
						.from(mailboxes)
						.where(and(eq(mailboxes.id, box), queued(a, "manage", box)))
						.for("share");
					check(authorized);
					await tx
						.insert(mailCursors)
						.values({ mailboxId: box, folder, validity, lastUid: until })
						.onConflictDoUpdate({
							target: [mailCursors.mailboxId, mailCursors.folder],
							set: { validity, lastUid: until },
						});
				});
			}
			more ||= until < selected.uidNext - 1 || batch.length < available.length;
		}
		return more;
	} finally {
		signal.removeEventListener("abort", abort);
		client.close();
	}
}
export async function syncBox(
	database: Database,
	a: JobActor,
	box: string,
	signal: AbortSignal,
	fetcher = fetchFolders,
) {
	const rights = and(eq(mailboxes.id, box), queued(a, "manage", box));
	const started = new Date();
	const [work] = await database
		.update(mailboxes)
		.set({ syncState: "syncing", syncStarted: started })
		.where(
			and(
				rights,
				sql`(${mailboxes.syncStarted} is null or ${mailboxes.syncStarted}<now()-interval '5 minutes')`,
			),
		)
		.returning({ id: mailboxes.id });
	if (!work) return;
	let state = "failed";
	try {
		state = (await fetcher(
			database,
			a,
			await transportFor(database, box),
			signal,
		))
			? "backfill"
			: "ready";
	} catch {
		state = "failed";
	}
	await database
		.update(mailboxes)
		.set({
			syncState: state,
			syncStarted: null,
			...(state === "ready" ? { lastSync: new Date() } : {}),
		})
		.where(and(rights, eq(mailboxes.syncStarted, started)));
}
