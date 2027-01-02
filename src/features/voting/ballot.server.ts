import { randomUUID } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import {
	and,
	desc,
	eq,
	inArray,
	isNull,
	ne,
	or,
	type SQL,
	sql,
} from "drizzle-orm";
import { documentVersions as files } from "#/db/schema";
import { recordOf } from "#/features/references/references.server";
import type { Actor } from "../access/access-sql.server";
import { confirmFirst } from "../account/step-up";
import { hasConfirmed } from "../account/step-up.server";
import { attachable } from "../documents/publications.server";
import { readable } from "../meetings/meetings.server";
import { meetingAttendance as attendance, meetings } from "../meetings/schema";
import {
	type Database,
	ensure,
	today,
	zone,
} from "../properties/access.server";
import {
	input,
	type Method,
	type Reason,
	shareKnown,
	tally,
	validSelection,
} from "./model";
import { breakTie, outsideAction } from "./outside.server";
import {
	currentMeeting,
	designated,
	inWindow,
	owner,
	ownsSeat,
	principalCurrent,
	proxyFor,
	proxyRight,
	recordable,
	right,
	standing,
	upcoming,
	visible,
} from "./rights.server";
import { entitlement, snapshot } from "./roll.server";
import {
	votingAuthorities as auth,
	ballotIssues,
	votingCheckins as checked,
	voteTallies as counts,
	votingDelegates as delegates,
	voteHistory as history,
	proxies as p,
	recordedVotes as records,
	votingSeats as s,
	votingParticipation as used,
	votes as v,
} from "./schema";
import { counted, participation } from "./turnout.server";

async function calculate(tx: Database, a: Actor, event: typeof v.$inferSelect) {
	const rows = await tx
		.select({
			voted: sql<boolean>`${used.id} is not null`,
			present: sql<boolean>`${checked.seatId} is not null`,
			contested: sql<boolean>`${s.state}='contested'`,
			votes: s.votes,
			choices: records.choices,
		})
		.from(s)
		.innerJoin(v, eq(v.id, s.contestId))
		.leftJoin(checked, eq(checked.seatId, s.id))
		.leftJoin(used, counted)
		.leftJoin(records, eq(records.participationId, used.id))
		.where(
			and(
				eq(s.contestId, event.id),
				or(right(a, "count"), right(a, "certify")),
				sql`${v.status} in ('locked','certified') and ${s.state}<>'excluded'`,
			),
		);
	ensure(
		rows.length &&
			rows.every((row) => !row.contested && (!row.voted || !!row.choices)),
	);
	return tally(
		event.rules,
		event.question,
		rows.map((row) => ({
			...row,
			abstain: row.choices?.[0] === -1,
			choices: row.choices ?? [],
		})),
	);
}
async function record(
	tx: Database,
	a: Actor,
	contestId: string,
	action: string,
	note = "",
	seatId?: string,
	reason?: Reason,
) {
	await tx
		.insert(history)
		.values({ contestId, action, seatId, note, reason, createdBy: a.userId });
}
// One home in a contest counted outside gets a reason from the list, because a
// sentence about it could say how it voted.
const explained = (
	method: Method,
	x: { note?: string; reason?: Reason },
): boolean =>
	method === "outside" ? !!x.reason && !x.note : !!x.note && !x.reason;
// One check-in serves the whole meeting. Carry it to each open question where
// the person who attended currently holds that property's voting authority.
async function applyCheckins(tx: Database, where: SQL) {
	const { rows } = await tx.execute<{
		seat_id: string;
		contest_id: string;
		created_by: string;
		method: Method;
	}>(sql`with arrived as (
 insert into vote_checkin (seat_id, authority_id, created_by)
 select distinct on (interest.id) interest.id, coalesce(vote_proxy.id, principal.id), present.created_by
 from meeting_attendance present
 join ${v} on ${v.meetingId}=present.meeting_id and ${v.status}='open' and ${standing} and (${v.rules}->>'closes')::timestamptz>present.created_at
 join voting_seat interest on interest.contest_id=${v.id} and interest.state='eligible'
  and (interest.property_id=present.property_id or interest.board_user=present.board_user)
 left join vote_proxy on vote_proxy.seat_id=interest.id and vote_proxy.revoked_at is null and vote_proxy.verified_at is not null
 left join voting_delegate holder on holder.id=vote_proxy.delegate_id
 left join voting_authority principal on principal.seat_id=interest.id
  and (principal.relationship_id=present.relationship_id or principal.user_id=present.board_user)
  and (interest.designated is null or interest.designated=principal.id)
 where ${where} and case when vote_proxy.id is null then principal.id is not null
  else present.relationship_id is null and present.board_user is null and ${principalCurrent} and (holder.user_id=present.holder_id
   or ((holder.user_id is null or present.holder_id is null) and lower(vote_proxy.holder_name)=lower(present.name))) end
 order by interest.id, principal.id
 on conflict do nothing returning seat_id, created_by)
 select arrived.seat_id, arrived.created_by, voting_seat.contest_id, voting_seat.method from arrived join voting_seat on voting_seat.id=arrived.seat_id`);
	if (rows.length)
		await tx.insert(history).values(
			rows.map((row) => ({
				contestId: row.contest_id,
				seatId: row.seat_id,
				action: "checkin",
				...(row.method === "outside"
					? { note: "", reason: "identity checked" as const }
					: { note: "Checked in for the meeting" }),
				createdBy: row.created_by,
			})),
		);
}
const taken = (method: Method) =>
	method === "outside"
		? "This home already holds a ballot. Void it first."
		: undefined;
const actionRight = (action: string) =>
	(
		({
			draft: "manage",
			snapshot: "register",
			decide: "register",
			weigh: "register",
			issue: "register",
			return: "register",
			"void issue": "register",
			certificate: "count",
			"confirm certificate": "certify",
			"break tie": "certify",
			approve: "approve",
			verify: "register",
			checkin: "register",
			"paper proxy": "register",
			"void ballot": "register",
			lock: "approve",
			void: "approve",
			count: "count",
			certify: "certify",
		}) as Record<string, string>
	)[action];
export async function change(db: Database, a: Actor, raw: unknown) {
	const x = input.parse(raw),
		createdBy = a.userId;
	return db.transaction(async (tx) => {
		const permission = actionRight(x.action);
		if (x.action === "draft") {
			const [meeting] = await tx
				.select({ revision: meetings.revision })
				.from(meetings)
				.where(
					and(
						eq(meetings.id, x.meetingId),
						right(a, "manage"),
						readable(a),
						sql`${x.rules.cutoff}::date<=(${x.rules.opens}::timestamptz at time zone ${zone})::date and ${x.rules.closes}::timestamptz>now()`,
					),
				);
			ensure(meeting);
			let familyId: string = randomUUID(),
				revision = 1;
			if (x.replaces) {
				const [prior] = await tx
					.update(v)
					.set({ status: "void" })
					.where(
						and(
							right(a, "manage"),
							eq(v.id, x.replaces),
							eq(v.meetingId, x.meetingId),
							sql`${v.status} in ('draft','review')`,
						),
					)
					.returning();
				ensure(prior);
				familyId = prior.familyId;
				revision = prior.revision + 1;
				await record(tx, a, prior.id, "superseded");
			}
			const [created] = await tx
				.insert(v)
				.values({
					createdBy,
					meetingId: x.meetingId,
					meetingRevision: meeting.revision,
					method: x.mode,
					binding: x.binding,
					rules: x.rules,
					question: x.question,
					familyId,
					revision,
				})
				.returning();
			await record(tx, a, created.id, "draft");
			return created.id;
		}
		const id = x.id;
		const allowed = permission
			? right(a, permission)
			: x.action === "reject certificate"
				? or(right(a, "count"), right(a, "certify"))
				: visible(a);
		// A check-in reaches every question of the meeting. Lock them in one order.
		if (x.action === "checkin")
			await tx
				.select({ id: v.id })
				.from(v)
				.where(
					and(
						allowed,
						sql`${v.meetingId}=(select target.meeting_id from vote_contest target where target.id=${id})`,
					),
				)
				.orderBy(v.id)
				.for("update");
		// A contest row lock serializes closing, authority decisions and every
		// recording channel. The participation key also enforces one exercise.
		const [event] = await tx
			.select()
			.from(v)
			.where(and(eq(v.id, id), allowed))
			.for("update");
		ensure(event);
		const { rules: r, status, method } = event;
		// Opening a vote protects the meeting's schedule. Wait for a concurrent edit.
		if (x.action === "approve")
			await tx
				.select({ id: meetings.id })
				.from(meetings)
				.where(eq(meetings.id, event.meetingId))
				.for("share");
		const received = "receivedAt" in x ? (x.receivedAt ?? null) : null;
		const meetingDate = sql`(${meetings.startsAt} at time zone ${zone})::date`;
		const [time] = await tx
			.select({
				active: inWindow,
				recordable,
				standing,
				current: currentMeeting,
				upcoming,
				meetingDay: sql<boolean>`${today}=${meetingDate}`,
				// Entry after closing is limited to what arrived before the deadline.
				onTime: sql<boolean>`coalesce(${received}::timestamptz<=statement_timestamp() and ${received}::timestamptz<(${v.rules}->>'closes')::timestamptz,false)`,
				receivedOnDay: sql<boolean>`coalesce((${received}::timestamptz at time zone ${zone})::date=${meetingDate},false)`,
			})
			.from(v)
			.innerJoin(meetings, eq(v.meetingId, meetings.id))
			.where(and(eq(v.id, id), allowed));
		ensure(time);
		const log = (action: string, note = "", seatId?: string, reason?: Reason) =>
			record(tx, a, id, action, note, seatId, reason);
		if (x.action === "void") {
			ensure(status !== "certified" && status !== "void");
			await tx.update(v).set({ status: "void" }).where(eq(v.id, id));
			await log("void", x.note);
			return;
		}
		if (x.action === "snapshot" || x.action === "approve") {
			const approve = x.action === "approve";
			ensure(
				status === (approve ? "review" : "draft") &&
					time.current &&
					time.upcoming,
			);
			await snapshot(tx, a, id, event, approve);
			if (approve && method === "outside")
				ensure(
					shareKnown(
						r,
						(await participation(tx, a, id)).map((row) => row.votes),
					),
					"These homes carry different numbers of votes, so a share of the ballots cannot be worked out from a certificate. Use a share of all eligible votes, or no minimum.",
				);
			await tx
				.update(v)
				.set(
					approve
						? { status: "open", approvedBy: createdBy, approvedAt: new Date() }
						: { status: "review" },
				)
				.where(eq(v.id, id));
			if (approve) await applyCheckins(tx, eq(v.id, id));
			await log(x.action);
			return;
		}
		if (x.action === "lock") {
			ensure(status === "open");
			await tx
				.update(v)
				.set({ status: "locked", lockedAt: new Date() })
				.where(eq(v.id, id));
			await log("lock");
			return;
		}
		if (x.action === "weigh") {
			ensure(status === "review", "Set the votes before the contest opens.");
			const weighed = await tx
				.update(s)
				.set({ votes: x.votes })
				.where(and(eq(s.contestId, id), inArray(s.id, x.seatIds)))
				.returning({ id: s.id });
			ensure(weighed.length === new Set(x.seatIds).size);
			await log(x.action, `${weighed.length} × ${x.votes}`);
			return;
		}
		if (x.action === "break tie") return breakTie(tx, a, event, x, log);
		if (
			x.action === "issue" ||
			x.action === "return" ||
			x.action === "void issue" ||
			x.action === "certificate" ||
			x.action === "confirm certificate" ||
			x.action === "reject certificate"
		) {
			ensure(method === "outside");
			if (x.action === "issue") ensure(time.standing && time.upcoming);
			return outsideAction(tx, a, event, x, log);
		}
		if (x.action === "count" || x.action === "certify") {
			ensure(method === "recorded");
			ensure(
				status === "locked" || (status === "certified" && x.action === "count"),
			);
			const result = await calculate(tx, a, event);
			const [previous] = await tx
				.select()
				.from(counts)
				.where(eq(counts.contestId, id))
				.orderBy(desc(counts.createdAt))
				.limit(1);
			if (x.action === "certify") {
				ensure(
					previous &&
						event.binding &&
						isDeepStrictEqual(previous.result, result),
				);
				await tx
					.update(v)
					.set({
						status: "certified",
						certifiedAt: new Date(),
						certifiedBy: createdBy,
						certification: x.note,
					})
					.where(eq(v.id, id));
				await log("certify", x.note);
			} else {
				await tx.insert(counts).values({ contestId: id, result, createdBy });
				await log(previous ? "recount" : "count");
			}
			return;
		}
		if (x.action === "enroll") {
			ensure(
				status === "open" &&
					time.upcoming &&
					time.standing &&
					r.proxy !== "disabled",
			);
			const [user] = await tx
				.select({ ok: proxyRight(a) })
				.from(sql`(values(1)) as permission`);
			ensure(user.ok);
			await tx
				.insert(delegates)
				.values({ userId: createdBy, contestId: id })
				.onConflictDoNothing();
			return;
		}
		ensure("seatId" in x);
		const seatId = x.seatId;
		const [row] = await tx
			.select()
			.from(s)
			.where(
				and(
					eq(s.id, seatId),
					eq(s.contestId, id),
					permission
						? right(a, permission)
						: or(
								ownsSeat(a),
								proxyFor(a),
								x.action === "revoke" ||
									(x.action === "cast" && x.channel !== "online")
									? right(a, "register")
									: undefined,
							),
				),
			)
			.for("update");
		ensure(row);
		const candidates = await tx
			.select()
			.from(auth)
			.where(eq(auth.seatId, seatId));
		// A secret ballot in the holder's hands uses the entitlement as well. The
		// way back is to void it, which is possible until it is returned.
		const exercised =
			method === "outside"
				? await tx
						.select({ id: ballotIssues.id })
						.from(ballotIssues)
						.where(
							and(
								eq(ballotIssues.seatId, seatId),
								isNull(ballotIssues.voidedAt),
							),
						)
						.then(([row]) => row)
				: await tx
						.select({ id: used.id })
						.from(used)
						.where(and(eq(used.seatId, seatId), isNull(used.voidedAt)))
						.then(([row]) => row);
		if (x.action === "decide") {
			ensure(
				status === "review" ||
					status === "open" ||
					(status === "locked" &&
						row.state === "contested" &&
						x.decision !== "contested"),
			);
			ensure(explained(method, x));
			if (method === "outside")
				ensure(
					!exercised || x.decision === row.state,
					"Void the ballot this home holds first. A returned ballot cannot be taken out of the count.",
				);
			if (x.designated) ensure(candidates.some((c) => c.id === x.designated));
			if (
				x.decision === "eligible" &&
				r.joint === "designated" &&
				candidates.length > 1
			)
				ensure(x.designated || row.designated);
			if (exercised) ensure(!x.designated || x.designated === row.designated);
			await tx
				.update(s)
				.set({ state: x.decision, designated: x.designated ?? row.designated })
				.where(eq(s.id, seatId));
			await applyCheckins(tx, sql`interest.id=${seatId}`);
			await log(x.decision, x.note, seatId, x.reason);
			return;
		}
		if (x.action === "void ballot") {
			ensure(method === "recorded");
			ensure(status === "open" && exercised?.id === x.entryId);
			const [voided] = await tx
				.update(used)
				.set({ voidedAt: new Date(), voidedBy: createdBy, voidReason: x.note })
				.where(and(eq(used.id, x.entryId), ne(used.channel, "online")))
				.returning({ id: used.id });
			ensure(voided, "Online votes cannot be voided.");
			await log(x.action, x.note, seatId);
			return;
		}
		ensure(status === "open" && time.standing && row.state === "eligible");
		const [proxy] = await tx
			.select()
			.from(p)
			.where(and(eq(p.seatId, seatId), isNull(p.revokedAt)));
		const [checkin] = await tx
			.select()
			.from(checked)
			.where(eq(checked.seatId, seatId));
		const retire = (proxyId: string) =>
			tx
				.update(p)
				.set({ revokedAt: new Date(), revokedBy: createdBy })
				.where(eq(p.id, proxyId));
		if (x.action === "paper proxy") {
			ensure(explained(method, x));
			ensure(r.proxy !== "disabled" && !checkin);
			ensure(!exercised, taken(method));
			ensure(
				time.onTime,
				"Enter when the paper arrived. It must be before the voting deadline and not in the future.",
			);
			const [grantor] = await tx
				.select({ id: auth.id, relationshipId: auth.relationshipId })
				.from(auth)
				.innerJoin(s, eq(auth.seatId, s.id))
				.where(and(eq(s.id, seatId), eq(auth.id, x.grantorId), designated));
			ensure(grantor);
			if (x.evidenceId) {
				const [file] = await tx
					.select({ id: files.id })
					.from(files)
					.where(and(eq(files.id, x.evidenceId), attachable(a, "proxy")));
				ensure(file);
			}
			if (x.delegateId) {
				const [delegate] = await tx
					.select({ id: delegates.id })
					.from(delegates)
					.where(
						and(
							eq(delegates.id, x.delegateId),
							eq(delegates.contestId, id),
							sql`not exists(select 1 from home_invitation self where self.relationship_id=${grantor.relationshipId} and self.user_id=${delegates.userId} and self.approved_at is not null and self.revoked_at is null)`,
						),
					);
				ensure(delegate);
			}
			if (proxy) {
				ensure(
					r.proxy === "substitution" && proxy.grantorId === grantor.id,
					"Revoke the current proxy with a reason first.",
				);
				await retire(proxy.id);
			}
			await tx.insert(p).values({
				seatId,
				grantorId: grantor.id,
				delegateId: x.delegateId,
				holderName: x.holder,
				receivedAt: new Date(x.receivedAt),
				evidenceId: x.evidenceId,
				createdBy,
			});
			await log(x.action, x.note, seatId, x.reason);
			return;
		}
		if (
			x.action === "grant" ||
			x.action === "revoke" ||
			x.action === "verify" ||
			x.action === "accept"
		) {
			ensure(r.proxy !== "disabled" && !checkin);
			ensure(!exercised, taken(method));
			if (x.action === "grant" || x.action === "revoke") {
				const principals = await tx
					.select({ id: auth.id })
					.from(auth)
					.innerJoin(s, eq(auth.seatId, s.id))
					.where(and(eq(s.id, seatId), owner(a), designated));
				const grantor = proxy
					? principals.find((t) => t.id === proxy.grantorId)
					: principals[0];
				if (x.action === "revoke" && !grantor) {
					// A registrar records a revocation received outside the portal.
					const [registrar] = await tx
						.select({ ok: right(a, "register") })
						.from(sql`(values(1)) as permission`);
					ensure(registrar.ok && explained(method, x));
				} else ensure(grantor && time.upcoming);
				if (proxy) {
					ensure(
						x.action === "grant"
							? r.proxy === "substitution"
							: x.proxyId === proxy.id,
					);
					await retire(proxy.id);
				}
				if (x.action === "grant") {
					ensure(grantor);
					const [delegate] = await tx
						.select()
						.from(delegates)
						.where(
							and(
								eq(delegates.id, await recordOf(tx, x.code, "PROXY")),
								eq(delegates.contestId, id),
							),
						);
					ensure(delegate && delegate.userId !== createdBy);
					await tx.insert(p).values({
						delegateId: delegate.id,
						grantorId: grantor.id,
						seatId,
						createdBy,
					});
				} else ensure(proxy);
			} else {
				ensure(
					proxy?.id === x.proxyId &&
						!proxy.verifiedAt &&
						(time.upcoming || proxy.holderName),
				);
				if (x.action === "accept") {
					const [self] = await tx
						.select()
						.from(s)
						.where(and(eq(s.id, seatId), proxyFor(a)));
					ensure(self && !proxy.acceptedAt);
					await tx
						.update(p)
						.set({ acceptedAt: new Date() })
						.where(eq(p.id, proxy.id));
				} else {
					// The registrar checks the signed paper in place of an online acceptance.
					ensure(proxy.acceptedAt || proxy.holderName);
					ensure(explained(method, x));
					await tx
						.update(p)
						.set({ verifiedAt: new Date(), verifiedBy: createdBy })
						.where(eq(p.id, proxy.id));
					await applyCheckins(tx, sql`interest.id=${seatId}`);
				}
			}
			await log(
				x.action,
				("note" in x && x.note) || "",
				seatId,
				"reason" in x ? x.reason : undefined,
			);
			return;
		}
		ensure("authorityId" in x);
		if (x.action === "checkin") {
			ensure(time.upcoming && !checkin && explained(method, x));
			ensure(time.meetingDay, "Check in on the day of the meeting.");
		} else ensure(method === "recorded" && !exercised && time.recordable);
		const authorityId = x.authorityId;
		let attendee: Pick<
			typeof attendance.$inferInsert,
			"name" | "relationshipId" | "holderId"
		>;
		const online = x.action === "cast" && x.channel === "online";
		if (proxy?.verifiedAt) {
			ensure(authorityId === proxy.id);
			const [valid] = await tx
				.select({ id: p.id })
				.from(p)
				.where(and(eq(p.id, proxy.id), principalCurrent));
			ensure(valid);
			const [holder] = await tx
				.select({
					holderId: delegates.userId,
					name: sql<string>`coalesce(${p.holderName},(select name from "user" where id=${delegates.userId}))`,
				})
				.from(p)
				.leftJoin(delegates, eq(delegates.id, p.delegateId))
				.where(eq(p.id, proxy.id));
			attendee = holder;
			if (online) {
				const [self] = await tx
					.select()
					.from(s)
					.where(and(eq(s.id, seatId), proxyFor(a)));
				ensure(self);
			}
		} else {
			const [person] = await tx
				.select({ name: auth.name, relationshipId: auth.relationshipId })
				.from(auth)
				.innerJoin(s, eq(auth.seatId, s.id))
				.where(
					and(
						eq(s.id, seatId),
						eq(auth.id, authorityId),
						designated,
						online ? owner(a) : undefined,
					),
				);
			ensure(person);
			attendee = person;
		}
		if (x.action === "checkin") {
			await tx
				.insert(attendance)
				.values({
					...attendee,
					meetingId: event.meetingId,
					propertyId: row.propertyId,
					boardUser: row.boardUser,
					method: "in person",
					createdBy,
				})
				.onConflictDoNothing();
			await tx.insert(checked).values({ seatId, authorityId, createdBy });
			await log(x.action, x.note, seatId, x.reason);
			await applyCheckins(tx, eq(v.meetingId, event.meetingId));
			return;
		}
		ensure(
			x.action === "cast" &&
				x.label === entitlement(row) &&
				r.channels.includes(x.channel) &&
				validSelection(event.question, x.choices, row.votes),
		);
		if (online) {
			ensure(time.active);
			ensure(await hasConfirmed(tx, a), confirmFirst);
		} else {
			const [authorized] = await tx
				.select({ ok: right(a, "register") })
				.from(sql`(values(1)) as permission`);
			ensure(authorized.ok && x.note);
			ensure(
				time.onTime,
				"Enter when the ballot was received. It must be before the voting deadline and not in the future.",
			);
		}
		if (x.channel === "in person") ensure(time.receivedOnDay && checkin);
		// Once somebody is checked in, only that person votes. A paper ballot
		// that arrived earlier still stands.
		if (
			checkin &&
			!(
				x.channel === "paper" &&
				x.receivedAt &&
				new Date(x.receivedAt) < checkin.createdAt
			)
		)
			ensure(checkin.authorityId === authorityId);
		const [receipt] = await tx
			.insert(used)
			.values({
				seatId,
				authorityId,
				createdBy,
				channel: x.channel,
				receivedAt: online || !x.receivedAt ? null : new Date(x.receivedAt),
			})
			.returning({ id: used.id });
		await tx
			.insert(records)
			.values({ participationId: receipt.id, choices: x.choices });
		await log(x.channel, online ? "" : x.note, seatId);
		return receipt.id;
	});
}
