import { randomUUID } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { and, desc, eq, isNull, or, sql } from "drizzle-orm";
import type { Actor } from "../access/access-sql.server";
import { readable } from "../meetings/meetings.server";
import { meetings } from "../meetings/schema";
import {
	type Database,
	ensure,
	today,
	zone,
} from "../properties/access.server";
import { input, type Rules, tally, turnout, validSelection } from "./model";
import {
	currentMeeting,
	designated,
	inWindow,
	owner,
	ownsSeat,
	principalCurrent,
	proxyFor,
	proxyRight,
	right,
	staff,
	visible,
} from "./rights.server";
import { snapshot } from "./roll.server";
import {
	votingAuthorities as auth,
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

async function participation(tx: Database, a: Actor, id: string) {
	return tx
		.select({
			voted: sql<boolean>`${used.id} is not null`,
			present: sql<boolean>`${checked.seatId} is not null`,
			contested: sql<boolean>`${s.state}='contested'`,
			abstain: sql<boolean>`coalesce(${records.choices}=array[-1],false)`,
		})
		.from(s)
		.innerJoin(v, eq(v.id, s.contestId))
		.leftJoin(used, eq(used.seatId, s.id))
		.leftJoin(checked, eq(checked.seatId, s.id))
		.leftJoin(records, eq(records.participationId, used.id))
		.where(and(eq(s.contestId, id), staff(a), sql`${s.state}<>'excluded'`));
}
export async function progress(tx: Database, a: Actor, id: string, r: Rules) {
	return turnout(r, await participation(tx, a, id));
}
async function calculate(tx: Database, a: Actor, event: typeof v.$inferSelect) {
	const rows = await tx
		.select({
			voted: sql<boolean>`${used.id} is not null`,
			present: sql<boolean>`${checked.seatId} is not null`,
			contested: sql<boolean>`${s.state}='contested'`,
			choices: records.choices,
		})
		.from(s)
		.innerJoin(v, eq(v.id, s.contestId))
		.leftJoin(checked, eq(checked.seatId, s.id))
		.leftJoin(used, eq(used.seatId, s.id))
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
) {
	await tx
		.insert(history)
		.values({ contestId, action, seatId, note, createdBy: a.userId });
}
const actionRight = (action: string) =>
	(
		({
			draft: "manage",
			snapshot: "register",
			decide: "register",
			approve: "approve",
			verify: "register",
			checkin: "register",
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
		const allowed = permission ? right(a, permission) : visible(a);
		// A contest row lock serializes closing, authority decisions and every
		// recording channel. The participation key also enforces one exercise.
		const [event] = await tx
			.select()
			.from(v)
			.where(and(eq(v.id, id), allowed))
			.for("update");
		ensure(event);
		const { rules: r, status } = event;
		const [time] = await tx
			.select({
				active: inWindow,
				current: currentMeeting,
				upcoming: sql<boolean>`(${v.rules}->>'closes')::timestamptz>statement_timestamp()`,
				meetingDay: sql<boolean>`${today}=(${meetings.startsAt} at time zone ${zone})::date`,
			})
			.from(v)
			.innerJoin(meetings, eq(v.meetingId, meetings.id))
			.where(and(eq(v.id, id), allowed));
		ensure(time);
		const log = (action: string, note = "", seatId?: string) =>
			record(tx, a, id, action, note, seatId);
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
			await snapshot(tx, a, id, r, approve);
			await tx
				.update(v)
				.set(
					approve
						? { status: "open", approvedBy: createdBy, approvedAt: new Date() }
						: { status: "review" },
				)
				.where(eq(v.id, id));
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
		if (x.action === "count" || x.action === "certify") {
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
					time.current &&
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
								x.action === "cast" && x.channel !== "online"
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
		const [exercised] = await tx
			.select({ id: used.id })
			.from(used)
			.where(eq(used.seatId, seatId));
		if (x.action === "decide") {
			ensure(
				status === "review" ||
					status === "open" ||
					(status === "locked" &&
						row.state === "contested" &&
						x.decision !== "contested"),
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
			await log(x.decision, x.note, seatId);
			return;
		}
		ensure(
			status === "open" &&
				time.upcoming &&
				time.current &&
				!exercised &&
				row.state === "eligible",
		);
		const [proxy] = await tx
			.select()
			.from(p)
			.where(and(eq(p.seatId, seatId), isNull(p.revokedAt)));
		const [checkin] = await tx
			.select()
			.from(checked)
			.where(eq(checked.seatId, seatId));
		if (
			x.action === "grant" ||
			x.action === "revoke" ||
			x.action === "verify" ||
			x.action === "accept"
		) {
			ensure(r.proxy !== "disabled" && !checkin);
			if (x.action === "grant" || x.action === "revoke") {
				const [principal] = await tx
					.select({ id: s.id })
					.from(s)
					.where(and(eq(s.id, seatId), ownsSeat(a)));
				ensure(principal);
				if (proxy) {
					ensure(
						proxy.createdBy === createdBy &&
							(x.action === "grant"
								? r.proxy === "substitution"
								: x.proxyId === proxy.id),
					);
					await tx
						.update(p)
						.set({ revokedAt: new Date(), revokedBy: createdBy })
						.where(eq(p.id, proxy.id));
				}
				if (x.action === "grant") {
					const [delegate] = await tx
						.select()
						.from(delegates)
						.where(and(eq(delegates.id, x.code), eq(delegates.contestId, id)));
					ensure(delegate && delegate.userId !== createdBy);
					await tx
						.insert(p)
						.values({ delegateId: delegate.id, seatId, createdBy });
				} else ensure(proxy);
			} else {
				ensure(proxy?.id === x.proxyId && !proxy.verifiedAt);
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
					ensure(proxy.acceptedAt);
					await tx
						.update(p)
						.set({ verifiedAt: new Date(), verifiedBy: createdBy })
						.where(eq(p.id, proxy.id));
				}
			}
			await log(x.action, x.action === "verify" ? x.note : "", seatId);
			return;
		}
		ensure(time.active && "authorityId" in x);
		const authorityId = x.authorityId;
		const online = x.action === "cast" && x.channel === "online";
		if (proxy?.verifiedAt) {
			ensure(authorityId === proxy.id);
			const [valid] = await tx
				.select({ id: p.id })
				.from(p)
				.where(and(eq(p.id, proxy.id), principalCurrent));
			ensure(valid);
			if (online) {
				const [self] = await tx
					.select()
					.from(s)
					.where(and(eq(s.id, seatId), proxyFor(a)));
				ensure(self);
			}
		} else {
			const [person] = await tx
				.select({ id: auth.id })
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
		}
		if (x.action === "checkin") {
			ensure(time.meetingDay);
			await tx.insert(checked).values({ seatId, authorityId, createdBy });
			await log(x.action, x.note, seatId);
			return;
		}
		ensure(
			x.action === "cast" &&
				x.label === row.label &&
				r.channels.includes(x.channel) &&
				validSelection(event.question, x.choices),
		);
		if (!online) {
			const [authorized] = await tx
				.select({ ok: right(a, "register") })
				.from(sql`(values(1)) as permission`);
			ensure(authorized.ok && x.note);
		}
		if (x.channel === "in person")
			ensure(time.meetingDay && checkin?.authorityId === authorityId);
		if (checkin) ensure(checkin.authorityId === authorityId);
		const [receipt] = await tx
			.insert(used)
			.values({ seatId, authorityId, createdBy, channel: x.channel })
			.returning({ id: used.id });
		await tx
			.insert(records)
			.values({ participationId: receipt.id, choices: x.choices });
		await log(x.channel, online ? "" : x.note, seatId);
		return receipt.id;
	});
}
