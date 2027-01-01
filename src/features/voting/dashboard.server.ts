import { and, desc, eq, isNull, or, sql } from "drizzle-orm";
import { documentVersions as files, user } from "#/db/schema";
import type { Actor } from "../access/access-sql.server";
import { attachable, visibleVersion } from "../documents/publications.server";
import { readable } from "../meetings/meetings.server";
import { meetings } from "../meetings/schema";
import type { Database } from "../properties/access.server";
import { sortHomes } from "../properties/address";
import { progress } from "./ballot.server";
import {
	inWindow,
	mySeat,
	owner,
	proxyRight,
	recordable,
	registration,
	right,
	staff,
	upcoming,
	visible,
	voter,
} from "./rights.server";
import { entitlement } from "./roll.server";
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
			upcoming,
			recordable,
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
			propertyId: s.propertyId,
			label: s.label,
			state: s.state,
			designated: s.designated,
			checkedIn: sql<boolean>`${checked.seatId} is not null`,
			voted: sql<boolean>`${used.id} is not null`,
			receipt: sql<
				string | null
			>`case when ${used.createdBy}=${a.userId} then ${used.id} end`,
			// Only the registrar sees how a ballot arrived, and only for entries
			// made on somebody's behalf. Selections are never returned.
			entryId: sql<
				string | null
			>`case when ${right(a, "register")} and ${used.channel}<>'online' then ${used.id} end`,
			entryChannel: sql<
				string | null
			>`case when ${right(a, "register")} and ${used.channel}<>'online' then ${used.channel} end`,
			receivedAt: sql<
				string | null
			>`case when ${right(a, "register")} then to_json(${used.receivedAt})#>>'{}' end`,
		})
		.from(s)
		.innerJoin(v, eq(v.id, s.contestId))
		.leftJoin(used, and(eq(used.seatId, s.id), isNull(used.voidedAt)))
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
		);
	const roll = sortHomes(
		seats.map(({ propertyId, ...seat }) => ({
			...seat,
			label: entitlement({ propertyId, label: seat.label }),
		})),
		(seat) => seat.label,
	);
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
			mine: sql<boolean>`coalesce(${delegates.userId}=${a.userId},false)`,
			granted: sql<boolean>`coalesce(${owner(a)},false)`,
			grantorId: p.grantorId,
			grantor: auth.name,
			evidenceId: files.id,
			evidenceName: files.name,
			paper: sql<boolean>`${p.holderName} is not null`,
			name: sql<string>`coalesce(${p.holderName},${user.name})`,
		})
		.from(p)
		.innerJoin(auth, eq(auth.id, p.grantorId))
		.leftJoin(delegates, eq(p.delegateId, delegates.id))
		.leftJoin(user, eq(delegates.userId, user.id))
		.leftJoin(
			files,
			and(
				eq(files.id, p.evidenceId),
				right(a, "register"),
				visibleVersion(a, "proxy"),
			),
		)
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
	const volunteers = await db
		.select({
			id: delegates.id,
			contestId: delegates.contestId,
			name: user.name,
		})
		.from(delegates)
		.innerJoin(user, eq(user.id, delegates.userId))
		.where(right(a, "register"))
		.orderBy(user.name);
	const documents = await db
		.select({ id: files.id, name: files.name, version: files.version })
		.from(files)
		.where(and(right(a, "register"), attachable(a, "proxy")))
		.orderBy(desc(files.createdAt));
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
		seats: roll,
		actors,
		codes,
		proxies,
		volunteers,
		documents,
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
