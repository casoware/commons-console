import { and, eq, inArray, or, sql } from "drizzle-orm";
import {
	mailboxes,
	mailCursors,
	mailMessages,
	mailThreads,
	mailTransports,
} from "#/db/schema";
import type { JobActor } from "../access/access.server";
import { store } from "./attachments.server";
import { recordBounce } from "./bounces.server";
import { type Credentials, transportFor } from "./credentials.server";
import {
	explain,
	isDataFault,
	MessageFault,
	refusedOne,
	SyncFault,
	unreadableAnswer,
} from "./faults.server";
import type { Problem } from "./health";
import {
	type Connect,
	type MailClient,
	maxBytes,
	openImap,
	withImap,
} from "./imap.server";
import { type Notify, tellArrival } from "./notices.server";
import { arrival, glimpse, readMessage } from "./parse.server";
import {
	advance,
	dueForRetry,
	type Folder,
	manyRefused,
	type Place,
	retireOldNumbers,
	setAside,
	settle,
} from "./quarantine.server";
import { check, type Database, logSync, queued } from "./rights.server";
import { storeSentCopies } from "./sent-copies.server";
import { record } from "./team.server";

type MailSource = {
	box: string;
	sent: boolean;
	uid: number;
	validity: string;
	raw: Buffer;
	// Full size at the provider. Larger than `raw` when the message is too big
	// and only its beginning was requested.
	bytes?: number;
	receivedAt: Date;
};
// Stores one message. A MessageFault means this message can never be stored.
// Any other error (database, disk) is about this server and must be retried.
export async function importMail(
	database: Database,
	data: MailSource,
	files = store,
	notify?: Notify,
) {
	const { box, sent, uid, validity } = data;
	const folder = sent ? "sent" : "inbox";
	const mail = await readMessage(data.raw, sent, data.bytes);
	const { source, headerId, references, bounce, report } = mail;
	// A bounce often carries the original only inside the report.
	const related = [...new Set([...references, ...(report?.originals ?? [])])];
	try {
		return await files.transaction(database, async (tx, pending) => {
			const [exists] = await tx
				.select({ id: mailboxes.id, lastSync: mailboxes.lastSync })
				.from(mailboxes)
				.where(eq(mailboxes.id, box))
				.for("update");
			check(exists);
			const [seen] = await tx
				.select({ id: mailMessages.id })
				.from(mailMessages)
				.where(
					and(
						eq(mailMessages.mailboxId, box),
						sent
							? or(
									eq(mailMessages.source, source),
									// The copy of a message this app sent, stored by the
									// provider or by the app itself.
									and(
										eq(mailMessages.headerId, headerId),
										sql`(${mailMessages.status} in ('sent','sending','partial') or ${mailMessages.sentCopy} is not null)`,
									),
								)
							: eq(mailMessages.source, source),
					),
				)
				.limit(1);
			if (!seen) {
				const [parent] = related.length
					? await tx
							.select({ id: mailMessages.threadId })
							.from(mailMessages)
							.where(
								and(
									eq(mailMessages.mailboxId, box),
									inArray(mailMessages.headerId, related),
								),
							)
							.limit(1)
					: [];
				const [known] = parent
					? await tx
							.select()
							.from(mailThreads)
							.where(
								and(
									eq(mailThreads.id, parent.id),
									eq(mailThreads.mailboxId, box),
								),
							)
							.for("update")
					: [];
				const [thread] = parent
					? await tx
							.update(mailThreads)
							.set({
								version: sql`${mailThreads.version}+1`,
								messageVersion: sql`${mailThreads.messageVersion}+1`,
								updatedAt: new Date(),
								lastMessageAt: sql`greatest(${mailThreads.lastMessageAt},${data.receivedAt.toISOString()}::timestamptz)`,
								...(!sent ? { state: "open" as const } : {}),
							})
							.where(
								and(
									eq(mailThreads.id, parent.id),
									eq(mailThreads.mailboxId, box),
								),
							)
							.returning({ id: mailThreads.id })
					: await tx
							.insert(mailThreads)
							.values({
								mailboxId: box,
								subject: mail.subject,
								state: sent ? "waiting" : "open",
								updatedAt: data.receivedAt,
								lastMessageAt: data.receivedAt,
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
						sender: mail.sender,
						replyTo: mail.replyTo,
						recipients: mail.recipients,
						cc: mail.cc,
						subject: mail.subject,
						body: mail.body,
						incomplete: mail.incomplete,
						receivedAt: data.receivedAt,
						bounce,
						source,
					})
					.returning({ id: mailMessages.id });
				await files.write(tx, inserted.id, mail.files, pending);
				if (report) await recordBounce(tx, box, report);
				await logSync(tx, bounce ? "bounce" : "receive", inserted.id);
				if (!sent && known && known.state !== "open")
					await record(tx, null, thread.id, {
						kind: "state",
						state: "open",
						reason: "message",
					});
				// Mail from before the mailbox was connected is no news.
				if (
					!sent &&
					exists.lastSync &&
					data.receivedAt.getTime() > Date.now() - 86400000
				)
					await tellArrival(
						tx,
						{
							mailboxId: box,
							threadId: thread.id,
							reopened: !known || known.state === "resolved",
						},
						notify,
					);
			}
			await advance(tx, { box, folder, validity, uid });
			return !seen;
		});
	} catch (error) {
		if (isDataFault(error)) throw new MessageFault("content");
		throw error;
	}
}

type Item = { uid: number; size: number | null };
type Session = {
	database: Database;
	client: MailClient;
	files: typeof store;
};
// Moves one message into the app or sets it aside, or reports that the provider
// no longer has it. Errors other than a fault of this message end the
// pass with the position unchanged, so the next pass starts at this message.
async function take(
	{ database, client, files }: Session,
	place: Place,
	{ uid, size }: Item,
	retrying = false,
): Promise<"imported" | "held" | "gone"> {
	let raw: Buffer | undefined;
	let bytes = size;
	let receivedAt: Date | null = null;
	try {
		const huge = (size ?? 0) > maxBytes;
		const message = await client.fetchOne(
			String(uid),
			{
				uid: true,
				internalDate: true,
				// Never ask for more than the limit, whatever size was reported.
				source: { start: 0, maxLength: huge ? 160 * 1024 : maxBytes + 1 },
			},
			{ uid: true },
		);
		raw = message ? message.source : undefined;
		if (!message || !raw) throw new MessageFault("unreadable");
		receivedAt = arrival(message.internalDate);
		bytes = huge ? (size ?? raw.length) : raw.length;
		await importMail(
			database,
			{
				box: place.box,
				sent: place.folder === "sent",
				uid,
				validity: place.validity,
				raw,
				bytes,
				receivedAt,
			},
			files,
		);
		return "imported";
	} catch (error) {
		const closed = unreadableAnswer(error);
		const refused = closed || refusedOne(error);
		if (!(error instanceof MessageFault) && !refused) throw error;
		const reason =
			error instanceof MessageFault ? error.reason : ("unreadable" as const);
		// Without an answer, first find out whether the message still exists.
		if (
			reason === "unreadable" &&
			!closed &&
			!(await client.fetchOne(String(uid), { uid: true }, { uid: true }))
		)
			return "gone";
		if (refused && !retrying && (await manyRefused(database, place)))
			throw error;
		await setAside(database, { ...place, uid }, reason, {
			bytes,
			receivedAt,
			...(await glimpse(raw)),
		});
		if (closed) throw error;
		return "held";
	}
}

// Reads the next messages of one folder. Returns whether more are left.
async function readFolder(
	session: Session,
	place: Omit<Place, "uid">,
	uidNext: number,
	signal: AbortSignal,
	deadline: number,
) {
	const { database, client } = session;
	if (!uidNext) throw new SyncFault("provider");
	const [cursor] = await database
		.select()
		.from(mailCursors)
		.where(
			and(
				eq(mailCursors.mailboxId, place.box),
				eq(mailCursors.folder, place.folder),
			),
		);
	// Another validity means the provider renumbered the folder. Everything is
	// read again from the start and stored messages are recognized.
	const from = cursor?.validity === place.validity ? cursor.lastUid + 1 : 1;
	if (from >= uidNext) return false;
	const until = Math.min(uidNext - 1, from + window - 1);
	const available = (
		await client.fetchAll(
			`${from}:${until}`,
			{ uid: true, size: true },
			{ uid: true },
		)
	)
		.filter((x) => x.uid >= from && x.uid <= until)
		.sort((x, y) => x.uid - y.uid);
	const batch = available.slice(0, perRound);
	for (const [n, { uid, size }] of batch.entries()) {
		signal.throwIfAborted();
		// A slow connection still makes progress, one message per pass at least.
		if (n && Date.now() >= deadline) return true;
		const at = { ...place, uid };
		if ((await take(session, at, { uid, size: size ?? null })) === "gone")
			await advance(database, at);
	}
	if (batch.length < available.length) return true;
	await advance(database, { ...place, uid: until });
	return until < uidNext - 1;
}

const window = 1000;
const perRound = 25;
// Reads new mail from both folders in alternating rounds, oldest first. The
// rounds keep one long backlog from holding up the other folder, and a pass
// goes on until it has caught up or used its time. Returns whether mail is left.
export async function fetchFolders(
	database: Database,
	c: Credentials,
	signal: AbortSignal,
	{
		connect = openImap,
		files = store,
		deadline = Date.now() + 150000,
	}: { connect?: Connect; files?: typeof store; deadline?: number } = {},
) {
	const box = c.mailboxId;
	return withImap(c.imap, signal, connect, async (client) => {
		const session = { database, client, files };
		let behind: Folder[] = ["inbox", "sent"];
		for (let round = 0; behind.length; round++) {
			if (round && Date.now() >= deadline) return true;
			const next: Folder[] = [];
			for (const folder of behind) {
				if (!round && folder === "sent")
					await storeSentCopies(database, c, client, files);
				const selected = await client.mailboxOpen(c[`${folder}Folder`], {
					readOnly: true,
				});
				const place = { box, folder, validity: String(selected.uidValidity) };
				if (!round)
					for (const held of await dueForRetry(database, place)) {
						signal.throwIfAborted();
						const { uid, bytes: size } = held;
						const result = await take(
							session,
							{ ...place, uid },
							{ uid, size },
							true,
						);
						if (result !== "held") await settle(database, held.id, result);
					}
				if (
					await readFolder(session, place, selected.uidNext, signal, deadline)
				)
					next.push(folder);
				else await retireOldNumbers(database, box, folder, place.validity);
			}
			behind = next;
		}
		return false;
	});
}

// Sync belongs to the association. A scheduled pass runs because the mailbox is
// set to sync, whoever set that up. Only a pass someone requested by hand
// rechecks that person's right to administer the mailbox.
export async function syncBox(
	database: Database,
	box: string,
	signal: AbortSignal,
	{
		by,
		fetcher = fetchFolders,
	}: {
		by?: JobActor;
		fetcher?: (
			database: Database,
			c: Credentials,
			signal: AbortSignal,
		) => Promise<boolean>;
	} = {},
) {
	const started = new Date();
	const [work] = await database
		.update(mailboxes)
		.set({ syncState: "syncing", syncStarted: started })
		.where(
			and(
				eq(mailboxes.id, box),
				by ? queued(by, "manage", box) : eq(mailboxes.autoSync, true),
				sql`exists(select 1 from ${mailTransports} where ${mailTransports.mailboxId}=${mailboxes.id})`,
				sql`(${mailboxes.syncStarted} is null or ${mailboxes.syncStarted}<now()-interval '5 minutes')`,
			),
		)
		.returning({ id: mailboxes.id });
	if (!work) return;
	let problem: Problem | null = null;
	let left = false;
	try {
		left = await fetcher(database, await transportFor(database, box), signal);
	} catch (error) {
		problem = signal.aborted ? "timeout" : explain(error);
	}
	await database
		.update(mailboxes)
		.set({
			syncStarted: null,
			syncProblem: problem,
			...(problem
				? {
						syncState: "failed",
						failingSince: sql`coalesce(${mailboxes.failingSince},statement_timestamp())`,
					}
				: {
						syncState: left ? "backfill" : "ready",
						failingSince: null,
						lastSync: new Date(),
					}),
		})
		.where(and(eq(mailboxes.id, box), eq(mailboxes.syncStarted, started)));
}
