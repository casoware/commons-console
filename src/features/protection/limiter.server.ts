import { createHmac } from "node:crypto";
import { eq, lt, sql } from "drizzle-orm";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";
import { accountAttempts as attempts, protectionSettings } from "#/db/schema";
import { env } from "#/env";
import { limitsOf, type Rule, rules } from "./model";

export type Database = NodePgDatabase<typeof import("#/db/schema")>;

// Without the secret of the installation, nobody can tell from the table who was
// counted.
const key = (rule: Rule, subject: string) =>
	createHmac("sha256", env.BETTER_AUTH_SECRET)
		.update(`${rule}:${subject.trim().toLowerCase()}`)
		.digest("hex");

export async function currentLimits(database: Pick<Database, "select">) {
	const [row] = await database
		.select({ limits: protectionSettings.limits })
		.from(protectionSettings);
	return limitsOf(row?.limits ?? null);
}

export type Count = {
	allowed: boolean;
	/** This one went over the limit, the first of the period to do so. */
	first: boolean;
	/** Seconds until the period ends. */
	wait: number;
};
/**
 * Count one request for this subject. PostgreSQL adds to the count and reads it
 * in one statement, so requests at the same time cannot share a place.
 */
export async function consume(
	database: Pick<Database, "select" | "insert">,
	rule: Rule,
	subject: string,
): Promise<Count> {
	const limit = (await currentLimits(database))[rule];
	const over = sql`${attempts.resetsAt}<=statement_timestamp()`;
	const [row] = await database
		.insert(attempts)
		.values({
			key: key(rule, subject),
			count: 1,
			resetsAt: sql`statement_timestamp()+make_interval(secs => ${rules[rule].seconds})`,
		})
		.onConflictDoUpdate({
			target: attempts.key,
			// Stops counting after the limit, so the number cannot overflow.
			set: {
				count: sql`case when ${over} then 1 else least(${attempts.count},1000000)+1 end`,
				resetsAt: sql`case when ${over} then excluded.resets_at else ${attempts.resetsAt} end`,
			},
		})
		.returning({
			count: attempts.count,
			wait: sql<number>`greatest(1,ceil(extract(epoch from ${attempts.resetsAt}-statement_timestamp())))::int`,
		});
	return {
		allowed: row.count <= limit,
		first: row.count === limit + 1,
		wait: row.wait,
	};
}
/** Start again for this subject, after it proved who it is. */
export async function forgive(database: Database, rule: Rule, subject: string) {
	await database.delete(attempts).where(eq(attempts.key, key(rule, subject)));
}
/** Remove counts of periods that have ended. */
export async function prune(database: Database) {
	const { rowCount } = await database
		.delete(attempts)
		.where(lt(attempts.resetsAt, sql`statement_timestamp()`));
	return rowCount ?? 0;
}
