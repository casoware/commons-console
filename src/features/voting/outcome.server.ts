import { and, desc, eq, inArray, or, sql } from "drizzle-orm";
import { type Actor, can } from "../access/access-sql.server";
import type { Database } from "../properties/access.server";
import { type PublishedResult, settled } from "./model";
import { visible } from "./rights.server";
import { voteTallies as counts, votes as v } from "./schema";

export type ChairDecision = {
	id: string;
	tied: string[];
	chosen: string[];
	decidedBy: string;
	note: string;
};
// Read with the result they belong to, so whoever may see the result sees them.
export const chairDecisions = sql<
	ChairDecision[]
>`(select coalesce(json_agg(json_build_object('id',decision.id,'tied',decision.tied,'chosen',decision.chosen,'decidedBy',decision.decided_by,'note',decision.note) order by decision.created_at desc),'[]') from vote_tie_decision decision where decision.contest_id=${v.id})`;
export type MeetingResult = PublishedResult & { id: string; meetingId: string };
// The published results of the votes of these meetings, for people who may see
// the contest and for the people who write the minutes.
export async function meetingResults(
	db: Database,
	a: Actor | null,
	meetingIds: string[],
): Promise<MeetingResult[]> {
	if (!a || !meetingIds.length) return [];
	const shown = and(
		inArray(v.meetingId, meetingIds),
		eq(v.status, "certified"),
		or(visible(a), can(a, "meetings.manage"), can(a, "meetings.approve")),
	);
	const rows = await db
		.selectDistinctOn([v.createdAt, v.id], {
			id: v.id,
			meetingId: v.meetingId,
			question: v.question,
			method: v.method,
			binding: v.binding,
			result: counts.result,
			decisions: chairDecisions,
		})
		.from(v)
		.innerJoin(counts, eq(counts.contestId, v.id))
		.where(shown)
		.orderBy(v.createdAt, v.id, desc(counts.createdAt));
	return rows.map(({ question, result, decisions, ...row }) => {
		const { selected, undecided } = settled(result, decisions);
		return {
			...row,
			title: question.title,
			quorum: result.quorum,
			totals: result.totals,
			selected,
			undecided,
		};
	});
}
