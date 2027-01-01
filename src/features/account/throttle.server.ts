import { createHash } from "node:crypto";
import { eq, inArray, lt, sql } from "drizzle-orm";
import { db } from "#/db";
import { accountAttempts as attempts } from "#/db/schema";

// Limits for one account or address, whether or not it exists. Better Auth
// separately limits each client address.
const limits = {
	mail: 6,
	password: 10,
	code: 10,
	confirm: 6,
	factor: 10,
} as const;
type Kind = keyof typeof limits;
const key = (kind: Kind, subject: string) =>
	createHash("sha256")
		.update(`${kind}:${subject.trim().toLowerCase()}`)
		.digest("hex");

/** Count one attempt. False once the limit for these 15 minutes is spent. */
export async function attempt(kind: Kind, subject: string, database = db) {
	// Skip rows another attempt holds. Waiting for them could deadlock.
	await database
		.delete(attempts)
		.where(
			inArray(
				attempts.key,
				database
					.select({ key: attempts.key })
					.from(attempts)
					.where(lt(attempts.resetsAt, sql`statement_timestamp()`))
					.for("update", { skipLocked: true }),
			),
		);
	const [row] = await database
		.insert(attempts)
		.values({
			key: key(kind, subject),
			count: 1,
			resetsAt: sql`statement_timestamp()+interval '15 minutes'`,
		})
		.onConflictDoUpdate({
			target: attempts.key,
			// The row can have expired while another attempt held it.
			set: {
				count: sql`case when ${attempts.resetsAt}<statement_timestamp() then 1 else ${attempts.count}+1 end`,
				resetsAt: sql`case when ${attempts.resetsAt}<statement_timestamp() then excluded.resets_at else ${attempts.resetsAt} end`,
			},
		})
		.returning({ count: attempts.count });
	return row.count <= limits[kind];
}
export async function forgive(kind: Kind, subject: string, database = db) {
	await database.delete(attempts).where(eq(attempts.key, key(kind, subject)));
}
