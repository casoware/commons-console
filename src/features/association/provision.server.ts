import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";
import { association, user } from "#/db/schema";
import { startNotices } from "#/features/notifications/choices.server";
import {
	appendAuditEvent,
	createAuditActor,
	createAuditSubject,
} from "#/integrations/audit-log/audit.server";

// Operator-only. A competing nomination rolls back the candidate account as well.
export async function provision(
	database: NodePgDatabase<typeof import("#/db/schema")>,
	values: { name: string; email: string; administrator?: true },
) {
	return database.transaction(async (tx) => {
		const [made] = await tx
			.insert(user)
			.values({ id: randomUUID(), name: values.name, email: values.email })
			.onConflictDoNothing({ target: user.email })
			.returning({ id: user.id });
		if (made) await startNotices(tx, made.id);
		if (!values.administrator) return;
		const [candidate] = await tx
			.select({ id: user.id, name: user.name })
			.from(user)
			.where(eq(user.email, values.email))
			.for("update");
		if (!candidate || candidate.name !== values.name)
			throw new Error("Account name mismatch");
		const [created] = await tx
			.insert(association)
			.values({ administratorId: candidate.id })
			.onConflictDoNothing()
			.returning({ singleton: association.singleton });
		if (!created) throw new Error("Administrator already nominated");
		await appendAuditEvent(tx, {
			actor: createAuditActor("system"),
			action: "association.nominate",
			subject: createAuditSubject("user", candidate.id),
			metadata: { source: "provision" },
		});
	});
}
