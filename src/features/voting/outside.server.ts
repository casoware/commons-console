import { and, desc, eq, inArray, isNull, or, sql } from "drizzle-orm";
import { documentVersions as files } from "#/db/schema";
import type { Actor } from "../access/access-sql.server";
import { attachable, visibleVersion } from "../documents/publications.server";
import {
	type Database,
	ensure,
	today,
	zone,
} from "../properties/access.server";
import { finder } from "../properties/address";
import { certified, type Input, papers, refusal } from "./model";
import { principalCurrent, right } from "./rights.server";
import { entitlement } from "./roll.server";
import {
	ballotIssues,
	votingCheckins as checked,
	voteTallies as counts,
	proxies as p,
	votingSeats as s,
	tieDecisions,
	votes as v,
	voteCertificates,
} from "./schema";
import { participation } from "./turnout.server";

type Event = typeof v.$inferSelect;
type Act<K extends Input["action"]> = Extract<Input, { action: K }>;
type Log = (action: string, note?: string) => Promise<void>;
const several = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;
const some = (homes: string[]) =>
	homes.slice(0, 5).join("; ") +
	(homes.length > 5 ? ` and ${homes.length - 5} more` : "");

// Every step below runs after the contest row was locked with the right for the
// action, so steps from several people follow one another. The unique index on
// live issues enforces one ballot per entitlement again.
export async function outsideAction(
	tx: Database,
	a: Actor,
	event: Event,
	x:
		| Act<"issue">
		| Act<"return">
		| Act<"void issue">
		| Act<"certificate">
		| Act<"confirm certificate">
		| Act<"reject certificate">,
	log: Log,
) {
	switch (x.action) {
		case "issue":
			return issue(tx, a, event, x, log);
		case "return":
		case "void issue":
			return progress(tx, a, event, x, log);
		case "certificate":
			return enter(tx, a, event, x, log);
		default:
			return decide(tx, a, event, x, log);
	}
}

async function issue(
	tx: Database,
	a: Actor,
	event: Event,
	x: Act<"issue">,
	log: Log,
) {
	const register = right(a, "register");
	ensure(event.status === "open" && event.rules.channels.includes(x.channel));
	const ids = [...new Set(x.seatIds)];
	const homes = await tx
		.select({
			id: s.id,
			propertyId: s.propertyId,
			label: s.label,
			state: s.state,
			held: ballotIssues.id,
			returned: sql<boolean>`${ballotIssues.returnedOn} is not null`,
			proxyId: p.id,
			verified: sql<boolean>`${p.verifiedAt} is not null and ${principalCurrent}`,
			present: sql<boolean>`${checked.seatId} is not null`,
		})
		.from(s)
		.leftJoin(
			ballotIssues,
			and(eq(ballotIssues.seatId, s.id), isNull(ballotIssues.voidedAt)),
		)
		.leftJoin(p, and(eq(p.seatId, s.id), isNull(p.revokedAt)))
		.leftJoin(checked, eq(checked.seatId, s.id))
		.where(and(register, eq(s.contestId, event.id), inArray(s.id, ids)));
	ensure(homes.length === ids.length);
	const refuse = (
		test: (home: (typeof homes)[number]) => boolean,
		why: string,
	) => {
		const wrong = homes.filter(test);
		ensure(!wrong.length, `${why} ${some(wrong.map(entitlement))}`);
	};
	refuse(
		(home) => home.state !== "eligible",
		"Nothing was issued. Not entitled, or still to be decided:",
	);
	refuse(
		(home) => home.returned,
		"Nothing was issued. Already returned a ballot:",
	);
	refuse(
		(home) => !!home.held !== !!x.replaces,
		x.replaces
			? "Nothing was replaced. No ballot to replace:"
			: "Nothing was issued. Already holds a ballot:",
	);
	refuse(
		(home) => !!home.proxyId && !home.verified,
		"Nothing was issued. Verify or revoke the proxy first:",
	);
	if (x.channel === "in person")
		refuse((home) => !home.present, "Nothing was issued. Check in first:");
	if (x.replaces)
		await tx
			.update(ballotIssues)
			.set({
				voidedAt: new Date(),
				voidedBy: a.userId,
				voidReason: x.replaces,
			})
			.where(
				and(
					register,
					isNull(ballotIssues.voidedAt),
					inArray(ballotIssues.seatId, ids),
				),
			);
	await tx.insert(ballotIssues).values(
		homes.map((home) => ({
			seatId: home.id,
			channel: x.channel,
			proxyId: home.proxyId,
			replacesId: home.held,
			createdBy: a.userId,
		})),
	);
	await log(
		x.replaces ? "replace" : "issue",
		`${several(homes.length, "home")} · ${papers[x.channel]}${x.replaces ? ` · ${x.replaces}` : ""}`,
	);
}

async function progress(
	tx: Database,
	a: Actor,
	event: Event,
	x: Act<"return"> | Act<"void issue">,
	log: Log,
) {
	ensure(event.status === "open");
	const ids = [...new Set(x.issueIds)];
	const back = x.action === "return";
	const mine = and(
		right(a, "register"),
		inArray(ballotIssues.id, ids),
		isNull(ballotIssues.voidedAt),
		sql`exists(select 1 from ${s} where ${s.id}=${ballotIssues.seatId} and ${s.contestId}=${event.id})`,
	);
	const rows = back
		? await tx
				.update(ballotIssues)
				.set({ returnedOn: x.receivedOn, returnedBy: a.userId })
				.where(
					and(
						mine,
						isNull(ballotIssues.returnedOn),
						sql`${x.receivedOn}::date between (${ballotIssues.createdAt} at time zone ${zone})::date and least(${today},(${event.rules.closes}::timestamptz at time zone ${zone})::date)`,
					),
				)
				.returning({ id: ballotIssues.id })
		: await tx
				.update(ballotIssues)
				.set({
					voidedAt: new Date(),
					voidedBy: a.userId,
					voidReason: x.reason,
				})
				.where(
					and(
						mine,
						x.reason === "marked by mistake"
							? undefined
							: isNull(ballotIssues.returnedOn),
					),
				)
				.returning({ id: ballotIssues.id });
	ensure(
		rows.length === ids.length,
		back
			? "Nothing was marked. A ballot was returned or voided before, or the date is before its issue, after the deadline or in the future."
			: "Nothing was voided. A ballot changed, or it was returned. A returned ballot can only be voided if it was marked by mistake.",
	);
	await log(
		x.action,
		`${several(rows.length, "home")}${back ? "" : ` · ${x.reason}`}`,
	);
}

// What the certificate is checked against: the votes of every entitled home
// and the register of ballots.
async function roll(tx: Database, a: Actor, event: Event) {
	const rows = await participation(tx, a, event.id);
	ensure(
		rows.length && rows.every((row) => !row.contested),
		"Decide the contested homes first.",
	);
	return {
		rows,
		votes: rows.map((row) => row.votes),
		issued: rows.filter((row) => row.issued).length,
		returned: rows.filter((row) => row.voted).length,
	};
}

async function enter(
	tx: Database,
	a: Actor,
	event: Event,
	{
		action,
		id: contestId,
		method: procedure,
		countedAt,
		...x
	}: Act<"certificate">,
	log: Log,
) {
	const entered = right(a, "count");
	const earlier = await tx
		.select()
		.from(voteCertificates)
		.where(
			and(
				entered,
				eq(voteCertificates.contestId, contestId),
				isNull(voteCertificates.rejectedAt),
			),
		)
		.orderBy(desc(voteCertificates.createdAt));
	ensure(
		earlier.every((row) => row.confirmedAt),
		"A certificate is waiting to be confirmed.",
	);
	ensure(event.status === (earlier.length ? "certified" : "locked"));
	ensure(
		earlier[0]?.id === x.corrects,
		"The confirmed certificate changed. Refresh before correcting it.",
	);
	const { votes, issued, returned } = await roll(tx, a, event);
	const problem = refusal(event.question, votes, x);
	ensure(!problem, problem ?? undefined);
	ensure(
		x.note || (x.issued === issued && x.returned === returned && !x.corrects),
		x.corrects
			? "Say why the earlier certificate is corrected."
			: `The register shows ${issued} issued and ${returned} returned. Correct the entry, or explain the difference.`,
	);
	const homes = await tx
		.select({ propertyId: s.propertyId, label: s.label })
		.from(s)
		.where(and(entered, eq(s.contestId, contestId)));
	const words = [procedure, x.note, ...x.tellers.map((t) => t.role)];
	ensure(
		!homes.some(
			(home) => home.propertyId && finder(entitlement(home))(...words),
		),
		"Leave out addresses. The certificate says nothing about one home.",
	);
	const [file] = await tx
		.select({ id: files.id })
		.from(files)
		.where(
			and(
				entered,
				eq(files.id, x.evidenceId),
				attachable(a, "certificate"),
				sql`${countedAt}::timestamptz between (${event.rules.opens})::timestamptz and statement_timestamp()`,
			),
		);
	ensure(
		file,
		"Choose the signed file again, and check that the count was after voting opened and is not in the future.",
	);
	const { corrects, ...figures } = x;
	await tx.insert(voteCertificates).values({
		...figures,
		contestId,
		procedure,
		countedAt: new Date(countedAt),
		correctsId: corrects,
		createdBy: a.userId,
	});
	await log(corrects ? "certificate correction" : action);
}

async function decide(
	tx: Database,
	a: Actor,
	event: Event,
	x: Act<"confirm certificate"> | Act<"reject certificate">,
	log: Log,
) {
	const confirm = x.action === "confirm certificate";
	const certify = right(a, "certify");
	const [row] = await tx
		.select()
		.from(voteCertificates)
		.where(
			and(
				eq(voteCertificates.id, x.certificateId),
				eq(voteCertificates.contestId, event.id),
				isNull(voteCertificates.confirmedAt),
				isNull(voteCertificates.rejectedAt),
				// The person who entered it can withdraw it, and never confirm it.
				confirm
					? certify
					: or(
							certify,
							and(right(a, "count"), eq(voteCertificates.createdBy, a.userId)),
						),
			),
		)
		.for("update");
	ensure(row, "This certificate was decided before. Refresh.");
	const at = new Date();
	if (!confirm) {
		await tx
			.update(voteCertificates)
			.set({ rejectedAt: at, rejectedBy: a.userId, rejection: x.note })
			.where(eq(voteCertificates.id, row.id));
		await log(x.action);
		return;
	}
	ensure(
		row.createdBy !== a.userId,
		"Somebody other than the person who entered the certificate has to confirm it.",
	);
	const [file] = await tx
		.select({ id: files.id })
		.from(files)
		.where(and(eq(files.id, row.evidenceId), visibleVersion(a, "certificate")));
	ensure(file, "You have to be able to open the signed file to confirm it.");
	const { rows, votes } = await roll(tx, a, event);
	const problem = refusal(event.question, votes, row);
	ensure(!problem, problem ?? undefined);
	await tx
		.update(voteCertificates)
		.set({ confirmedAt: at, confirmedBy: a.userId })
		.where(eq(voteCertificates.id, row.id));
	await tx.insert(counts).values({
		contestId: event.id,
		certificateId: row.id,
		result: certified(event.rules, event.question, rows, row),
		createdBy: a.userId,
	});
	if (event.status === "locked")
		await tx
			.update(v)
			.set({ status: "certified", certifiedAt: at, certifiedBy: a.userId })
			.where(eq(v.id, event.id));
	await log(x.action);
}

// The chair's decision fills the tied positions. It applies as long as the same
// options are tied, so a recount keeps it and a changed result does not.
export async function breakTie(
	tx: Database,
	a: Actor,
	event: Event,
	x: Act<"break tie">,
	log: Log,
) {
	ensure(
		event.status === "locked" || event.status === "certified",
		"Lock and count the contest first.",
	);
	const [latest] = await tx
		.select({ result: counts.result })
		.from(counts)
		.where(and(right(a, "certify"), eq(counts.contestId, event.id)))
		.orderBy(desc(counts.createdAt))
		.limit(1);
	ensure(
		latest?.result.quorum &&
			latest.result.tie.length &&
			event.rules.tie === "chair",
	);
	const { tie, winners } = latest.result;
	const open = event.question.seats - winners.length;
	const chosen = [...new Set(x.chosen)];
	ensure(
		chosen.length === open && chosen.every((name) => tie.includes(name)),
		`Choose ${open} of the tied ${tie.length}.`,
	);
	await tx.insert(tieDecisions).values({
		contestId: event.id,
		tied: tie,
		chosen,
		decidedBy: x.decidedBy,
		note: x.note,
		createdBy: a.userId,
	});
	await log(x.action);
}
