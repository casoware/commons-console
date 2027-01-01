// For tests of what one office may do. The application has no such choice: a
// session acts for every office of the person together.
import { sql } from "drizzle-orm";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";
import type * as schema from "#/db/schema";
import { sessionOffice } from "#/db/schema";
import { type JobActor, serves } from "./access-sql.server";

/** Has the session act for this office alone, if the person serves in it. */
export async function actForOffice(
	db: NodePgDatabase<typeof schema>,
	who: JobActor & { sessionId: string },
	officeId: string,
) {
	const [row] = await db
		.select({ ok: serves(who.userId, sql`${officeId}::uuid`) })
		.from(sql`(values(1)) as one`);
	if (!row.ok) return false;
	await db
		.insert(sessionOffice)
		.values({ sessionId: who.sessionId, officeId })
		.onConflictDoUpdate({
			target: sessionOffice.sessionId,
			set: { officeId },
		});
	return true;
}
