import { eq } from "drizzle-orm";
import { db } from "#/db";
import { user } from "#/db/schema";
import {
	type AuditWriter,
	appendAuditEvent,
	createAuditActor,
	createAuditSubject,
} from "#/integrations/audit-log/audit.server";
import { changeMail, type changes, tryMail } from "./mail.server";

/**
 * Record a change to how an account signs in, naming only the kind of change.
 * Call the result after the commit to tell the owner.
 */
export async function recordChange(
	database: AuditWriter,
	userId: string,
	change: keyof typeof changes,
	address?: string,
) {
	await appendAuditEvent(database, {
		actor: createAuditActor("user", userId),
		subject: createAuditSubject("user", userId),
		action: `account.change.${change.replaceAll(" ", "_")}`,
	});
	return async (reader = db) => {
		const [owner] = address
			? [{ email: address }]
			: await reader
					.select({ email: user.email })
					.from(user)
					.where(eq(user.id, userId));
		if (owner) await tryMail(changeMail(owner.email, change));
	};
}
