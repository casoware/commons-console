import { and, eq, inArray, type SQLWrapper, sql } from "drizzle-orm";
import { documentVersions as files, user } from "#/db/schema";
import { type Actor, can } from "../access/access-sql.server";
import type { Database } from "../properties/access.server";
import { entitlement } from "./roll.server";
import {
	ballotIssues,
	voteTallies as counts,
	voteHistory as history,
	votingSeats as s,
	tieDecisions,
	votingParticipation as used,
	votes as v,
	voteCertificates,
} from "./schema";

export const votingReader = (a: Actor) => can(a, "voting.certify");
// The voting records for a custody package: contests called in the period with
// their register, who took part, results, certificates and signed files. A
// recorded ballot is listed without its choices, and nothing says when a home
// returned a secret one, apart from the day.
export async function votingRecords(
	tx: Database,
	a: Actor,
	{ from, through }: { from: string; through: string },
	limit: number,
) {
	const mine = votingReader(a);
	const contests = await tx
		.select({
			id: v.id,
			meetingId: v.meetingId,
			familyId: v.familyId,
			revision: v.revision,
			method: v.method,
			binding: v.binding,
			status: v.status,
			rules: v.rules,
			question: v.question,
			createdAt: v.createdAt,
			approvedAt: v.approvedAt,
			lockedAt: v.lockedAt,
			certifiedAt: v.certifiedAt,
			certification: v.certification,
		})
		.from(v)
		.where(
			and(
				mine,
				sql`(${v.createdAt} at time zone 'UTC')::date between ${from}::date and ${through}::date`,
			),
		)
		.limit(limit);
	const within = (column: SQLWrapper) =>
		and(
			mine,
			contests.length
				? inArray(
						sql`${column}`,
						contests.map((row) => row.id),
					)
				: sql`false`,
		);
	const register = await tx
		.select({
			id: s.id,
			contestId: s.contestId,
			propertyId: s.propertyId,
			label: s.label,
			state: s.state,
			votes: s.votes,
		})
		.from(s)
		.where(within(s.contestId))
		.limit(limit);
	const participation = await tx
		.select({
			seatId: used.seatId,
			channel: used.channel,
			voided: sql<boolean>`${used.voidedAt} is not null`,
			voidReason: used.voidReason,
		})
		.from(used)
		.innerJoin(s, eq(s.id, used.seatId))
		.where(within(s.contestId))
		.orderBy(used.seatId, used.id)
		.limit(limit);
	const ballots = await tx
		.select({
			id: ballotIssues.id,
			seatId: ballotIssues.seatId,
			channel: ballotIssues.channel,
			toProxy: sql<boolean>`${ballotIssues.proxyId} is not null`,
			replacesId: ballotIssues.replacesId,
			issuedAt: ballotIssues.createdAt,
			returnedOn: ballotIssues.returnedOn,
			voidedAt: ballotIssues.voidedAt,
			voidReason: ballotIssues.voidReason,
		})
		.from(ballotIssues)
		.innerJoin(s, eq(s.id, ballotIssues.seatId))
		.where(within(s.contestId))
		.orderBy(ballotIssues.seatId, ballotIssues.createdAt)
		.limit(limit);
	const results = await tx
		.select({
			contestId: counts.contestId,
			certificateId: counts.certificateId,
			result: counts.result,
			at: counts.createdAt,
		})
		.from(counts)
		.where(within(counts.contestId))
		.orderBy(counts.createdAt)
		.limit(limit);
	const certificates = await tx
		.select()
		.from(voteCertificates)
		.where(within(voteCertificates.contestId))
		.orderBy(voteCertificates.createdAt)
		.limit(limit);
	const ties = await tx
		.select()
		.from(tieDecisions)
		.where(within(tieDecisions.contestId))
		.orderBy(tieDecisions.createdAt)
		.limit(limit);
	const log = await tx
		.select({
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
		.where(within(history.contestId))
		.orderBy(history.createdAt)
		.limit(limit);
	const papers = certificates.length
		? await tx
				.select({
					id: files.id,
					name: files.name,
					storageKey: files.storageKey,
					sha256: files.sha256,
				})
				.from(files)
				.where(
					and(
						mine,
						inArray(files.id, [
							...new Set(certificates.map((row) => row.evidenceId)),
						]),
					),
				)
		: [];
	return {
		contests,
		register: register.map((row) => ({ ...row, label: entitlement(row) })),
		participation,
		ballots,
		results,
		certificates,
		ties,
		history: log,
		files: papers,
	};
}
