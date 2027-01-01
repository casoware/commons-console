import { symmetricDecrypt, symmetricEncrypt } from "better-auth/crypto";
import { and, eq, inArray, isNull } from "drizzle-orm";
import { z } from "zod";
import type { db } from "#/db";
import {
	mailboxes,
	mailCursors,
	mailQuarantine,
	mailTransports,
} from "#/db/schema";
import { env } from "#/env";
import {
	appendAuditEvent,
	createAuditActor,
	createAuditSubject,
} from "#/integrations/audit-log/audit.server";
import { type Actor, under } from "../access/access-sql.server";
import { SyncFault } from "./faults.server";
import { folder, line } from "./input";
import { check, logMail, right } from "./rights.server";

const login = z.strictObject({
	host: z
		.string()
		.max(253)
		.regex(/^[a-zA-Z0-9.-]+$/),
	port: z.int().min(1).max(65535),
	security: z.enum(["tls", "starttls"]),
	user: z.string().min(1).max(320),
	password: z.string().min(1).max(2048),
});
export const credentials = z
	.strictObject({
		mailboxId: z.uuid(),
		// Shown beside the address on outgoing mail.
		displayName: line.max(100).or(z.literal("")).default(""),
		imap: login,
		smtp: login,
		inboxFolder: folder.default("INBOX"),
		sentFolder: folder,
	})
	.refine((c) => c.sentFolder.toLowerCase() !== c.inboxFolder.toLowerCase())
	.refine((c) => c.sentFolder.toLowerCase() !== "inbox");
export type Credentials = z.infer<typeof credentials>;

// Without an actor this is the server-side installer. In the browser the
// right to administer this mailbox is checked in the same transaction.
export async function configureMail(
	database: typeof db,
	input: z.input<typeof credentials>,
	by?: Actor,
) {
	const value = credentials.parse(input);
	const { mailboxId } = value;
	const before = await transportFor(database, mailboxId).catch(() => null);
	const encrypted = await symmetricEncrypt({
		key: env.BETTER_AUTH_SECRET,
		data: JSON.stringify(value),
	});
	await database.transaction(async (tx) => {
		const [box] = await tx
			.select({ id: mailboxes.id, state: mailboxes.syncState })
			.from(mailboxes)
			.where(
				and(
					eq(mailboxes.id, mailboxId),
					isNull(mailboxes.retiredAt),
					by ? right(by, "manage", mailboxId) : undefined,
				),
			)
			.for("update");
		check(box);
		await tx
			.insert(mailTransports)
			.values({ mailboxId, encrypted })
			.onConflictDoUpdate({
				target: mailTransports.mailboxId,
				set: { encrypted, updatedAt: new Date() },
			});
		// Folder positions belong to one account and folder. After a change the
		// folder is read again and copies already stored are recognized.
		const moved = (["inbox", "sent"] as const).filter(
			(name) =>
				before?.imap.host !== value.imap.host ||
				before.imap.user !== value.imap.user ||
				before[`${name}Folder`] !== value[`${name}Folder`],
		);
		if (moved.length) {
			await tx
				.delete(mailCursors)
				.where(
					and(
						eq(mailCursors.mailboxId, mailboxId),
						inArray(mailCursors.folder, moved),
					),
				);
			await tx
				.update(mailQuarantine)
				.set({ state: "replaced", resolvedAt: new Date() })
				.where(
					and(
						eq(mailQuarantine.mailboxId, mailboxId),
						inArray(mailQuarantine.folder, moved),
						inArray(mailQuarantine.state, ["waiting", "retry"]),
					),
				);
		}
		await tx
			.update(mailboxes)
			.set({
				syncState: "ready",
				syncStarted: null,
				syncProblem: null,
				failingSince: null,
				// A new connection starts syncing. A later change keeps the choice.
				...(box.state === "unconfigured" ? { autoSync: true } : {}),
			})
			.where(eq(mailboxes.id, mailboxId));
		if (by)
			await logMail(
				tx,
				under(by, "mailbox.manage", { mailboxId }),
				"configure",
				mailboxId,
				"mailbox",
			);
		else
			await appendAuditEvent(tx, {
				actor: createAuditActor("system"),
				action: "mail.configure",
				subject: createAuditSubject("mailbox", mailboxId),
			});
	});
}
export async function transportFor(database: typeof db, mailboxId: string) {
	const [row] = await database
		.select({ data: mailTransports.encrypted })
		.from(mailTransports)
		.where(eq(mailTransports.mailboxId, mailboxId));
	if (!row) throw new SyncFault("setup");
	let value: Credentials;
	try {
		value = credentials.parse(
			JSON.parse(
				await symmetricDecrypt({ key: env.BETTER_AUTH_SECRET, data: row.data }),
			),
		);
	} catch {
		throw new SyncFault("setup");
	}
	if (value.mailboxId !== mailboxId) throw new SyncFault("setup");
	return value;
}
