import { type SQL, sql } from "drizzle-orm";
import {
	type Actor,
	can,
	canQueued,
	type JobActor,
} from "#/features/access/access-sql.server";
export type Poster = Actor | (JobActor & { via: "schedule" });

/** The application itself. No person stands behind what it does with a bank line. */
export type System = { system: true };
export const system: System = { system: true };
// The association lets it, until somebody turns it off. Evaluated with each
// statement, like the rights of a person.
export const matchingOn = sql<boolean>`(exists(select 1 from association) and not exists(select 1 from bank_matching where not bank_matching.active))`;

export const permittedFor = (
	actor: Poster | System,
	action: string,
): SQL<boolean> =>
	"system" in actor
		? matchingOn
		: "sessionId" in actor
			? can(actor, action)
			: canQueued(actor, action);
