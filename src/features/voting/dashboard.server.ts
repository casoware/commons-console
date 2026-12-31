import { and, desc, eq, isNull, or, sql } from "drizzle-orm";
import { user } from "#/db/schema";
import type { Actor } from "../access/access-sql.server";
import { readable } from "../meetings/meetings.server";
import { meetings } from "../meetings/schema";
import type { Database } from "../properties/access.server";
import { progress } from "./ballot.server";
import {
	inWindow,
	mySeat,
	owner,
	proxyRight,
	registration,
	right,
	staff,
	visible,
	voter,
} from "./rights.server";
import {
	votingAuthorities as auth,
	votingCheckins as checked,
	voteTallies as counts,
	votingDelegates as delegates,
	voteHistory as history,
	proxies as p,
	votingSeats as s,
	votingParticipation as used,
	votes as v,
} from "./schema";
export async function dashboard(db: Database, a: Actor) {
	const events = await db
		.select({
			id: meetings.id,
			title: meetings.title,
			startsAt: meetings.startsAt,
		})
		.from(meetings)
		.where(and(right(a, "manage"), readable(a)));
	const contests = await db
		.select({
			id: v.id,
			meetingId: v.meetingId,
			status: v.status,
			binding: v.binding,
			question: v.question,
			rules: v.rules,
			revision: v.revision,
			active: inWindow,
			certifiedAt: v.certifiedAt,
			canProxy: proxyRight(a),
		})
		.from(v)
		.where(visible(a))
		.orderBy(desc(v.createdAt));
	const seats = await db
		.select({
			id: s.id,
			contestId: s.contestId,
			label: s.label,
			state: s.state,
			designated: s.designated,
			checkedIn: sql<boolean>`${checked.seatId} is not null`,
			voted: sql<boolean>`${used.id} is not null`,
			receipt: sql<
				string | null
			>`case when ${used.createdBy}=${a.userId} then ${used.id} end`,
		})
		.from(s)
		.innerJoin(v, eq(v.id, s.contestId))
		.leftJoin(used, eq(used.seatId, s.id))
		.leftJoin(checked, eq(checked.seatId, s.id))
		.where(
			or(
				registration(a),
				and(
					sql`${v.status} in ('open','locked','certified')`,
					mySeat(a),
					sql`${s.state}<>'excluded'`,
				),
			),
		)
		.orderBy(s.label);
	const actors = await db
		.select({
			id: auth.id,
			name: auth.name,
			seatId: auth.seatId,
			role: auth.role,
			mine: sql<boolean>`coalesce(${owner(a)},false)`,
		})
		.from(auth)
		.innerJoin(s, eq(s.id, auth.seatId))
		.innerJoin(v, eq(v.id, s.contestId))
		.where(
			or(
				registration(a),
				and(sql`${v.status} in ('open','locked','certified')`, owner(a)),
			),
		);
	const codes = await db
		.select({ id: delegates.id, contestId: delegates.contestId })
		.from(delegates)
		.where(and(proxyRight(a), eq(delegates.userId, a.userId)));
	const proxies = await db
		.select({
			id: p.id,
			seatId: p.seatId,
			acceptedAt: p.acceptedAt,
			verifiedAt: p.verifiedAt,
			mine: sql<boolean>`${delegates.userId}=${a.userId}`,
			granted: sql<boolean>`${p.createdBy}=${a.userId}`,
			name: user.name,
		})
		.from(p)
		.innerJoin(delegates, eq(p.delegateId, delegates.id))
		.innerJoin(user, eq(delegates.userId, user.id))
		.innerJoin(s, eq(s.id, p.seatId))
		.innerJoin(v, eq(v.id, s.contestId))
		.where(
			and(
				isNull(p.revokedAt),
				or(
					registration(a),
					and(sql`${v.status} in ('open','locked','certified')`, mySeat(a)),
				),
			),
		);
	const archive = await db
		.select({
			id: history.id,
			contestId: history.contestId,
			seatId: history.seatId,
			action: history.action,
			note: history.note,
			actor: user.name,
			at: history.createdAt,
		})
		.from(history)
		.innerJoin(user, eq(user.id, history.createdBy))
		.where(or(registration(a), right(a, "certify")))
		.orderBy(desc(history.createdAt));
	const tally = await db
		.select({
			id: counts.id,
			contestId: counts.contestId,
			result: counts.result,
			at: counts.createdAt,
		})
		.from(counts)
		.innerJoin(v, eq(v.id, counts.contestId))
		.where(
			and(
				visible(a),
				or(
					eq(v.status, "certified"),
					right(a, "count"),
					right(a, "certify"),
					and(eq(v.binding, false), eq(v.status, "locked")),
				),
			),
		)
		.orderBy(desc(counts.createdAt));
	const view = await db
		.select({ id: v.id, rules: v.rules })
		.from(v)
		.where(
			and(staff(a), sql`${v.status} in ('review','open','locked','certified')`),
		);
	const live = [];
	for (const row of view)
		live.push({ id: row.id, ...(await progress(db, a, row.id, row.rules)) });
	return {
		events,
		contests,
		seats,
		actors,
		codes,
		proxies,
		archive,
		tally,
		live,
	};
}
export function summary(db: Database, a: Actor) {
	return db
		.select({
			id: v.id,
			binding: v.binding,
			title: sql<string>`${v.question}->>'title'`,
			meetingId: v.meetingId,
		})
		.from(v)
		.where(and(inWindow, voter(a)));
}
export function signals(db: Database, a: Actor) {
	return db
		.select({
			id: v.id,
			stage: v.status,
			window: inWindow,
			sequence: sql<number>`(select count(*)::int from vote_history h where h.contest_id=vote_contest.id)`,
		})
		.from(v)
		.where(visible(a))
		.orderBy(v.id);
}
