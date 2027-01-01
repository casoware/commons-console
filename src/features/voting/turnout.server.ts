import { and, eq, isNull, sql } from "drizzle-orm";
import type { Actor } from "../access/access-sql.server";
import type { Database } from "../properties/access.server";
import { type Rules, turnout } from "./model";
import { staff } from "./rights.server";
import {
	ballotIssues,
	votingCheckins as checked,
	recordedVotes as records,
	votingSeats as s,
	votingParticipation as used,
	votes as v,
} from "./schema";

export const counted = and(eq(used.seatId, s.id), isNull(used.voidedAt));
// The ballot an entitlement currently holds in a contest counted outside.
export const held = and(
	eq(ballotIssues.seatId, s.id),
	isNull(ballotIssues.voidedAt),
);

export async function participation(tx: Database, a: Actor, id: string) {
	return tx
		.select({
			voted: sql<boolean>`(${used.id} is not null or ${ballotIssues.returnedOn} is not null)`,
			issued: sql<boolean>`${ballotIssues.id} is not null`,
			votes: s.votes,
			present: sql<boolean>`${checked.seatId} is not null`,
			contested: sql<boolean>`${s.state}='contested'`,
			abstain: sql<boolean>`coalesce(${records.choices}=array[-1],false)`,
		})
		.from(s)
		.innerJoin(v, eq(v.id, s.contestId))
		.leftJoin(used, counted)
		.leftJoin(ballotIssues, held)
		.leftJoin(checked, eq(checked.seatId, s.id))
		.leftJoin(records, eq(records.participationId, used.id))
		.where(and(eq(s.contestId, id), staff(a), sql`${s.state}<>'excluded'`));
}
export async function progress(tx: Database, a: Actor, id: string, r: Rules) {
	const rows = await participation(tx, a, id);
	return {
		...turnout(r, rows),
		issued: rows.filter((row) => row.issued).length,
		votes: rows
			.filter((row) => !row.contested)
			.reduce((all, row) => all + row.votes, 0),
	};
}
