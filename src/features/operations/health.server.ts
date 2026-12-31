import { sql } from "drizzle-orm";
import type { Database } from "../properties/access.server";
import { operationalJobs as jobs } from "./schema";

// Only the application runtime calls this with a registered queue name.
// Tracking must never cause a successful business operation to be retried.
export async function track<T>(
	db: Database,
	name: string,
	handler: () => Promise<T>,
) {
	let success = false;
	try {
		const value = await handler();
		success = true;
		return value;
	} finally {
		const set = success
			? { succeededAt: sql`statement_timestamp()` }
			: { failedAt: sql`statement_timestamp()` };
		try {
			await db
				.insert(jobs)
				.values({ name, ...set, failures: success ? 0 : 1 })
				.onConflictDoUpdate({
					target: jobs.name,
					set: {
						...set,
						failures: success ? undefined : sql`${jobs.failures}+1`,
					},
				});
		} catch {
			console.warn("Could not update job health");
		}
	}
}
