import { type SQL, sql } from "drizzle-orm";
import {
	type Actor,
	can,
	canQueued,
	type JobActor,
} from "#/features/access/access-sql.server";
import { createAuditActor } from "#/integrations/audit-log/audit.server";

/**
 * The application itself, under a late charge rule that the association set. It
 * holds these rights for as long as the rule is on record, also after the person
 * who set it has left. They are what charging and taking back need.
 */
type Policy = JobActor & {
	via: "policy";
	revision: number;
	// The billing cycle, which reads the books and sends, or a mailing, which
	// does the same. Without it, late charges.
	rule?: "cycle" | "mailing";
};
const policyRights = ["view", "post", "correct", "approve"];
const cycleRights = ["view", "send"];
const mailingRights = ["accounting.view", "announcements.send"];
const names = { cycle: "billing-cycle", mailing: "association-mailing" };
export type Poster = Actor | (JobActor & { via: "schedule" }) | Policy;
export const byPolicy = (actor: JobActor): actor is Policy =>
	"via" in actor && actor.via === "policy";
/** The application itself. No person stands behind what it does with a bank line. */
export type System = { system: true };
export const system: System = { system: true };
// The association lets it, until somebody turns it off. Evaluated with each
// statement, like the rights of a person.
export const matchingOn = sql<boolean>`(exists(select 1 from association) and not exists(select 1 from bank_matching where not bank_matching.active))`;

export function permittedFor(
	actor: Poster | System,
	action: string,
): SQL<boolean> {
	if ("system" in actor) return matchingOn;
	if ("sessionId" in actor) return can(actor, action);
	if (!byPolicy(actor)) return canQueued(actor, action);
	if (actor.rule === "cycle")
		return cycleRights.some((right) => action === `accounting.${right}`)
			? sql<boolean>`exists(select 1 from billing_cycle_policy held where held.revision=${actor.revision} and held.actor_id=${actor.userId})`
			: sql<boolean>`false`;
	if (actor.rule === "mailing")
		return mailingRights.includes(action)
			? sql<boolean>`exists(select 1 from mailing_rule held where held.revision=${actor.revision} and held.actor_id=${actor.userId})`
			: sql<boolean>`false`;
	return policyRights.some((right) => action === `accounting.${right}`)
		? sql<boolean>`exists(select 1 from collection_rule held where held.revision=${actor.revision} and held.actor_id=${actor.userId})`
		: sql<boolean>`false`;
}
/** Who an audit event names: a person, or the system and what it goes by. */
export function auditedBy(
	actor: JobActor | System,
	metadata: Record<string, unknown> = {},
) {
	if ("system" in actor)
		return { actor: createAuditActor("system", "bank-matching"), metadata };
	return byPolicy(actor)
		? {
				actor: createAuditActor(
					"system",
					actor.rule ? names[actor.rule] : "late-charge-policy",
				),
				metadata: { revision: actor.revision, ...metadata },
			}
		: {
				actor: createAuditActor("user", actor.userId),
				metadata: { officeId: actor.officeId ?? null, ...metadata },
			};
}
