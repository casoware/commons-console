import { and, asc, eq, type SQL, sql } from "drizzle-orm";
import { mailboxes as boxes, mailQuarantine } from "#/db/schema";
import type { Database } from "./rights.server";

// A scheduled mailbox syncs every five minutes. Three missed passes are stale.
export const stale = sql<boolean>`(${boxes.autoSync} and (${boxes.lastSync} is null or ${boxes.lastSync}<now()-interval '15 minutes'))`;
const failing = sql<boolean>`(${boxes.failingSince} is not null)`;
const waiting = sql`${mailQuarantine.state} in ('waiting','retry')`;
export const heldCount = sql<number>`(select count(*)::int from ${mailQuarantine} where ${mailQuarantine.mailboxId}="mailbox"."id" and ${waiting})`;

// The mail part of the Operations status. The caller supplies its own access
// condition. Mailbox names and causes only, never an address or a message.
export async function mailHealth(
	database: Pick<Database, "select">,
	allowed: SQL<unknown> | undefined,
) {
	const [counts] = await database
		.select({
			configured: sql<number>`count(*) filter(where ${boxes.autoSync})::int`,
			paused: sql<number>`count(*) filter(where not ${boxes.autoSync} and ${boxes.syncState}<>'unconfigured')::int`,
			stale: sql<number>`count(*) filter(where ${stale})::int`,
			failed: sql<number>`count(*) filter(where ${failing})::int`,
			oldest: sql<
				string | null
			>`min(${boxes.lastSync}) filter(where ${boxes.autoSync})`,
		})
		.from(boxes)
		.where(allowed);
	const [held] = await database
		.select({ count: sql<number>`count(*)::int` })
		.from(mailQuarantine)
		.innerJoin(boxes, eq(boxes.id, mailQuarantine.mailboxId))
		.where(and(allowed, waiting));
	const problems = await database
		.select({ title: boxes.title, problem: boxes.syncProblem })
		.from(boxes)
		.where(and(allowed, failing))
		.orderBy(asc(boxes.title));
	return { ...counts, held: held.count, problems };
}
