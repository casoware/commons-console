import { and, desc, eq, isNull, or, sql } from "drizzle-orm";
import { documentVersions as files, user } from "#/db/schema";
import type { Actor } from "../access/access-sql.server";
import { attachable, visibleVersion } from "../documents/publications.server";
import { readable } from "../meetings/meetings.server";
import { meetings } from "../meetings/schema";
import type { Database } from "../properties/access.server";
import { sortHomes } from "../properties/address";
import { type Channel, pseudonym } from "./model";
import { chairDecisions } from "./outcome.server";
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
	ballotIssues as ballots,
	votingCheckins as checked,
	voteTallies as counts,
	votingDelegates as delegates,
	voteHistory as history,
	proxies as p,
	votingSeats as s,
	votingParticipation as used,
	votes as v,
	voteCertificates,
} from "./schema";
import { progress } from "./turnout.server";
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
			method: v.method,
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
			votes: s.votes,
			checkedIn: sql<boolean>`${checked.seatId} is not null`,
			voted: sql<boolean>`(${used.id} is not null or ${ballots.returnedOn} is not null)`,
			// A home sees that a ballot went out and came back. The register also
			// shows the registrar which ballot and when.
			issued: sql<boolean>`${ballots.id} is not null`,
			issueId: sql<
				string | null
			>`case when ${registration(a)} then ${ballots.id} end`,
			ballot: sql<Channel | null>`case when ${registration(a)} then ${ballots.channel} end`,
			issuedAt: sql<
				string | null
			>`case when ${registration(a)} then to_json(${ballots.createdAt})#>>'{}' end`,
			returnedOn: sql<
				string | null
			>`case when ${registration(a)} then ${ballots.returnedOn}::text end`,
			voided: sql<number>`case when ${registration(a)} then (select count(*)::int from vote_ballot_issue gone where gone.seat_id=${s.id} and gone.voided_at is not null) else 0 end`,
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
		.leftJoin(ballots, and(eq(ballots.seatId, s.id), isNull(ballots.voidedAt)))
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
			credential:
				seat.issueId && seat.ballot === "online"
					? pseudonym(seat.issueId)
					: null,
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
			reason: history.reason,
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
			certificateId: counts.certificateId,
			result: counts.result,
			decisions: chairDecisions,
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
	const counting = or(right(a, "count"), right(a, "certify"));
	// Members see what was certified. The people who count and certify also see
	// the certificate that waits, the rejected ones and the signed file.
	const entered = await db
		.select({
			id: voteCertificates.id,
			contestId: voteCertificates.contestId,
			correctsId: voteCertificates.correctsId,
			totals: voteCertificates.totals,
			issued: voteCertificates.issued,
			returned: voteCertificates.returned,
			spoiled: voteCertificates.spoiled,
			abstained: voteCertificates.abstained,
			tellers: voteCertificates.tellers,
			procedure: voteCertificates.procedure,
			countedAt: voteCertificates.countedAt,
			note: voteCertificates.note,
			createdAt: voteCertificates.createdAt,
			confirmedAt: voteCertificates.confirmedAt,
			rejectedAt: voteCertificates.rejectedAt,
			rejection: sql<
				string | null
			>`case when ${counting} then ${voteCertificates.rejection} end`,
			mine: sql<boolean>`${voteCertificates.createdBy}=${a.userId}`,
			enteredBy: sql<
				string | null
			>`case when ${counting} then ${user.name} end`,
			confirmedBy: sql<
				string | null
			>`case when ${counting} then (select other.name from "user" other where other.id=${voteCertificates.confirmedBy}) end`,
			evidenceId: files.id,
			evidenceName: files.name,
		})
		.from(voteCertificates)
		.innerJoin(v, eq(v.id, voteCertificates.contestId))
		.innerJoin(user, eq(user.id, voteCertificates.createdBy))
		.leftJoin(
			files,
			and(
				eq(files.id, voteCertificates.evidenceId),
				counting,
				visibleVersion(a, "certificate"),
			),
		)
		.where(
			or(
				counting,
				and(visible(a), sql`${voteCertificates.confirmedAt} is not null`),
			),
		)
		.orderBy(desc(voteCertificates.createdAt));
	const certificateFiles = await db
		.select({ id: files.id, name: files.name, version: files.version })
		.from(files)
		.where(and(right(a, "count"), attachable(a, "certificate")))
		.orderBy(desc(files.createdAt));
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
		certificates: entered,
		certificateFiles,
		live,
	};
}
export function summary(db: Database, a: Actor) {
	return db
		.select({
			id: v.id,
			binding: v.binding,
			method: v.method,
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
