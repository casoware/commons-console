import { type SQLWrapper, sql } from "drizzle-orm";
import type { db } from "#/db";
import { type Actor, signedIn } from "../access/access-sql.server";
import { confirmMinutes } from "./step-up";

type Reader = Pick<typeof db, "select">;

/** This session accepted an emailed code, link or second factor just now. */
export const recentlyConfirmed = (sessionId: string | SQLWrapper) =>
	sql<boolean>`exists(select 1 from "session" proof where proof.id=${sessionId}
 and proof.verified_at>statement_timestamp()-${sql.raw(`interval '${confirmMinutes} minutes'`)})`;

/**
 * Call this before a sensitive change, inside its transaction, and refuse with
 * `confirmFirst` when it is false.
 */
export async function hasConfirmed(database: Reader, actor: Actor) {
	const [row] = await database
		.select({
			ok: sql<boolean>`${signedIn(actor)} and ${recentlyConfirmed(actor.sessionId)}`,
		})
		.from(sql`(values(1)) as scope`);
	return !!row?.ok;
}
