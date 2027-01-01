import { and, eq, sql } from "drizzle-orm";
import { protectionSettings as setting } from "#/db/schema";
import { env } from "#/env";
import {
	appendAuditEvent,
	createAuditActor,
	createAuditSubject,
} from "#/integrations/audit-log/audit.server";
import { auditEvents } from "#/integrations/audit-log/schema";
import { type Actor, can } from "../access/access-sql.server";
import { network } from "./guard.server";
import type { Database } from "./limiter.server";
import { limitsInput, limitsOf, type Rule, ruleNames } from "./model";

const administers = (a: Actor) => can(a, "access.manage");

export async function readProtection(
	database: Database,
	a: Actor,
	request: Request,
) {
	const [row] = await database
		.select({ revision: setting.revision, limits: setting.limits })
		.from(setting)
		.where(administers(a));
	if (!row) return null;
	const reached = await database
		.select({
			rule: sql<Rule>`${auditEvents.subjectId}`,
			networks: sql<number>`count(distinct ${auditEvents.metadata}->>'address')::int`,
		})
		.from(auditEvents)
		.where(
			and(
				administers(a),
				eq(auditEvents.action, "limit.reach"),
				sql`${auditEvents.createdAt}>statement_timestamp()-interval '24 hours'`,
			),
		)
		.groupBy(auditEvents.subjectId);
	return {
		revision: row.revision,
		limits: limitsOf(row.limits),
		reached: Object.fromEntries(
			reached.map(({ rule, networks }) => [rule, networks]),
		) as Partial<Record<Rule, number>>,
		// Lets an administrator see whether the proxy setting is right.
		address: network(request),
		hops: env.TRUSTED_PROXY_HOPS,
		ignored: !env.TRUSTED_PROXY_HOPS && request.headers.has("x-forwarded-for"),
	};
}

export async function saveProtection(
	database: Database,
	a: Actor,
	raw: unknown,
) {
	const parsed = limitsInput.safeParse(raw);
	if (!parsed.success)
		return { ok: false, message: "Enter whole numbers within the ranges." };
	const { revision, limits } = parsed.data;
	return database.transaction(async (tx) => {
		const current = and(administers(a), eq(setting.revision, revision));
		const [before] = await tx
			.select({ limits: setting.limits })
			.from(setting)
			.where(current)
			.for("update");
		if (!before)
			return {
				ok: false,
				message:
					"Settings changed or your access ended. Reload before editing again.",
			};
		const old = limitsOf(before.limits);
		await tx
			.update(setting)
			.set({
				limits,
				revision: revision + 1,
				changedAt: new Date(),
				changedBy: a.userId,
			})
			.where(current);
		await appendAuditEvent(tx, {
			actor: createAuditActor("user", a.userId),
			action: "limit.update",
			subject: createAuditSubject("limit", "settings"),
			metadata: {
				officeId: a.officeId ?? null,
				...Object.fromEntries(
					ruleNames
						.filter((rule) => old[rule] !== limits[rule])
						.map((rule) => [rule, `${old[rule]} to ${limits[rule]}`]),
				),
			},
		});
		return { ok: true, message: "Saved." };
	});
}
