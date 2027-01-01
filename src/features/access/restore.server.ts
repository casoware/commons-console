import { and, eq, isNotNull, isNull, sql } from "drizzle-orm";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";
import {
	association,
	twoFactor as factors,
	accessGrants as grants,
	recoveries,
	session,
	user,
	verification,
} from "#/db/schema";
import {
	appendAuditEvent,
	createAuditActor,
	createAuditSubject,
} from "#/integrations/audit-log/audit.server";
import { active } from "./access-sql.server";

/** A refusal written for the server operator. */
export class RestoreError extends Error {}

/**
 * Operator-only. Give a named account administrator access when nobody who has
 * it can sign in. Whoever can run this already controls the database, so the
 * guard prevents mistakes and the audit event and notices make it visible.
 */
export async function restoreAdministrator(
	database: NodePgDatabase<typeof import("#/db/schema")>,
	values: {
		email: string;
		reason: string;
		removeAuthenticator?: boolean;
		force?: boolean;
	},
) {
	return database.transaction(async (tx) => {
		// Serialize with edits of the access register.
		await tx.execute(sql`select pg_advisory_xact_lock(435975, 1)`);
		const [accepted] = await tx
			.select({ id: association.administratorId })
			.from(association)
			.where(isNotNull(association.acceptedAt));
		if (!accepted)
			throw new RestoreError(
				"No administrator has accepted the association yet. Provision the account again instead.",
			);
		const [target] = await tx
			.select({ id: user.id, email: user.email })
			.from(user)
			.where(eq(user.email, values.email.trim().toLowerCase()))
			.for("update");
		if (!target) {
			const [closed] = await tx
				.select({ id: user.id })
				.from(user)
				.where(eq(user.closedAddress, values.email.trim().toLowerCase()));
			throw new RestoreError(
				closed
					? "The account with that email address is closed. Choose another account, or provision a new one for this address first."
					: "No account has that email address.",
			);
		}
		const administrators = await tx
			.selectDistinct({
				id: user.id,
				email: user.email,
				// Sessions record use once a day, and signing out deletes them. The
				// audit log shows the work of an administrator who signed out.
				recent: sql<boolean>`exists(select 1 from "session" s where s.user_id=${user.id} and s.factor_verified
 and s.expires_at>statement_timestamp() and s.updated_at>statement_timestamp()-interval '48 hours')
 or exists(select 1 from audit_event e where e.actor_type='user' and e.actor_id=${user.id}
 and e.action not like 'account.%' and e.created_at>statement_timestamp()-interval '48 hours')`,
			})
			.from(grants)
			.innerJoin(user, eq(user.id, grants.userId))
			.where(and(eq(grants.action, "access.manage"), active(grants)));
		const recent = administrators.some((row) => row.recent);
		if (recent && !values.force)
			throw new RestoreError(
				"An administrator used Commons Console within the last 48 hours. Ask them to grant access, or run this again with force.",
			);
		const held = administrators.some((row) => row.id === target.id);
		if (!held)
			await tx.insert(grants).values({
				userId: target.id,
				role: "administrator",
				action: "access.manage",
			});
		if (values.removeAuthenticator) {
			await tx.delete(factors).where(eq(factors.userId, target.id));
			await tx
				.update(user)
				.set({ twoFactorEnabled: false, updatedAt: new Date() })
				.where(eq(user.id, target.id));
		}
		await tx.delete(session).where(eq(session.userId, target.id));
		await tx.delete(verification).where(eq(verification.value, target.id));
		await tx
			.update(recoveries)
			.set({ cancelledAt: new Date() })
			.where(
				and(
					eq(recoveries.targetId, target.id),
					isNull(recoveries.completedAt),
					isNull(recoveries.cancelledAt),
				),
			);
		await appendAuditEvent(tx, {
			actor: createAuditActor("system"),
			action: "access.restore",
			subject: createAuditSubject("user", target.id),
			metadata: {
				reason: values.reason,
				granted: !held,
				removedAuthenticator: !!values.removeAuthenticator,
				forced: recent,
			},
		});
		return {
			email: target.email,
			others: administrators
				.filter((row) => row.id !== target.id)
				.map((row) => row.email),
		};
	});
}
