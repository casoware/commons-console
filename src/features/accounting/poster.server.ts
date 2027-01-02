import { sql } from "drizzle-orm";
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
type Policy = JobActor & { via: "policy"; revision: number };
const policyRights = ["view", "post", "correct", "approve"];
export type Poster = Actor | (JobActor & { via: "schedule" }) | Policy;
export const byPolicy = (actor: JobActor): actor is Policy =>
	"via" in actor && actor.via === "policy";
export function permittedFor(actor: Poster, action: string) {
	if ("sessionId" in actor) return can(actor, action);
	if (!byPolicy(actor)) return canQueued(actor, action);
	return policyRights.some((right) => action === `accounting.${right}`)
		? sql<boolean>`exists(select 1 from collection_rule held where held.revision=${actor.revision} and held.actor_id=${actor.userId})`
		: sql<boolean>`false`;
}
/** Who an audit event names: a person, or the system under a late charge rule. */
export const auditedBy = (
	actor: JobActor,
	metadata: Record<string, unknown> = {},
) =>
	byPolicy(actor)
		? {
				actor: createAuditActor("system", "late-charge-policy"),
				metadata: { revision: actor.revision, ...metadata },
			}
		: {
				actor: createAuditActor("user", actor.userId),
				metadata: { officeId: actor.officeId ?? null, ...metadata },
			};
