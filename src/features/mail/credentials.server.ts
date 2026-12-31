import { symmetricDecrypt, symmetricEncrypt } from "better-auth/crypto";
import { eq } from "drizzle-orm";
import { z } from "zod";
import type { db } from "#/db";
import { mailboxes, mailTransports } from "#/db/schema";
import { env } from "#/env";
import {
	appendAuditEvent,
	createAuditActor,
	createAuditSubject,
} from "#/integrations/audit-log/audit.server";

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
export const credentials = z.strictObject({
	mailboxId: z.uuid(),
	imap: login,
	smtp: login,
	sentFolder: z
		.string()
		.trim()
		.min(1)
		.max(250)
		.refine((s) => s.toLowerCase() !== "inbox" && !/[\r\n]/.test(s)),
});
export type Credentials = z.infer<typeof credentials>;
export async function configureMail(database: typeof db, value: Credentials) {
	const encrypted = await symmetricEncrypt({
		key: env.BETTER_AUTH_SECRET,
		data: JSON.stringify(value),
	});
	const { mailboxId } = value;
	await database.transaction(async (tx) => {
		await tx
			.insert(mailTransports)
			.values({ mailboxId, encrypted })
			.onConflictDoUpdate({
				target: mailTransports.mailboxId,
				set: { encrypted, updatedAt: new Date() },
			});
		await tx
			.update(mailboxes)
			.set({ syncState: "ready", autoSync: false })
			.where(eq(mailboxes.id, mailboxId));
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
	if (!row) throw new Error("Mail transport unavailable");
	const value = credentials.parse(
		JSON.parse(
			await symmetricDecrypt({ key: env.BETTER_AUTH_SECRET, data: row.data }),
		),
	);
	if (value.mailboxId !== mailboxId)
		throw new Error("Mail transport unavailable");
	return value;
}
