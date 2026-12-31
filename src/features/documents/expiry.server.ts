import { and, eq, isNull, sql } from "drizzle-orm";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";
import { z } from "zod";
import { documentAccess, documentVersions as versions } from "#/db/schema";
import { today } from "#/features/properties/access.server";
import { defineJob } from "#/integrations/jobs/types";

// Record the due event once. Resolve recipients only on an authorized read.
export async function recordDue(
	db: NodePgDatabase<typeof import("#/db/schema")>,
) {
	const rows = await db
		.update(versions)
		.set({ remindedAt: sql`statement_timestamp()` })
		.where(
			and(
				isNull(versions.remindedAt),
				sql`${versions.remindOn}<=${today}`,
				sql`exists(select 1 from ${documentAccess} where ${eq(documentAccess.documentId, versions.documentId)} and ${documentAccess.canAppend})`,
			),
		)
		.returning({ id: versions.id });
	return { recorded: rows.length };
}

export const documentExpiry = defineJob({
	payload: z.strictObject({}),
	queue: {
		deleteAfterSeconds: 86400,
		expireInSeconds: 120,
		retryDelay: 60,
		retryLimit: 3,
	},
	async handler() {
		const { db } = await import("#/db");
		return recordDue(db);
	},
});
