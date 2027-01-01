import { type SQLWrapper, sql } from "drizzle-orm";
import {
	type AnyPgColumn,
	boolean,
	check,
	date as day,
	index,
	integer,
	jsonb,
	pgTable,
	text,
	timestamp,
	uniqueIndex,
	uuid,
} from "drizzle-orm/pg-core";
import { documentVersions, user } from "#/db/schema";
import { meetings } from "../meetings/schema";
import {
	people,
	properties,
	propertyRelationships,
} from "../properties/schema";
import {
	channels,
	methods,
	type Question,
	type Rules,
	reasons,
	stages,
	type Tally,
} from "./model";

const id = () => uuid("id").defaultRandom().primaryKey();
const date = (key: string) => timestamp(key, { withTimezone: true });
const oneOf = (column: SQLWrapper, values: readonly string[]) =>
	sql`${column} in (${sql.raw(values.map((value) => `'${value}'`).join(","))})`;
const who = (name: string) => text(name).references(() => user.id);
const by = () => ({
	createdBy: who("created_by").notNull(),
	createdAt: date("created_at").notNull().defaultNow(),
});
export const votes = pgTable(
	"vote_contest",
	{
		id: id(),
		meetingId: uuid("meeting_id")
			.notNull()
			.references(() => meetings.id),
		meetingRevision: integer("meeting_revision").notNull(),
		familyId: uuid("family_id").notNull(),
		revision: integer("revision").notNull(),
		// Recorded here, or counted outside. The migration carries this column down
		// to the seat and to what a seat can have, with composite foreign keys: a
		// contest counted outside cannot have a participation with choices.
		method: text("method", { enum: methods }).notNull().default("recorded"),
		binding: boolean("binding").notNull(),
		status: text("status", { enum: stages }).notNull().default("draft"),
		rules: jsonb("rules").$type<Rules>().notNull(),
		question: jsonb("question").$type<Question>().notNull(),
		approvedAt: date("approved_at"),
		approvedBy: who("approved_by"),
		lockedAt: date("locked_at"),
		certifiedAt: date("certified_at"),
		certifiedBy: who("certified_by"),
		certification: text("certification"),
		...by(),
	},
	(t) => [
		uniqueIndex("vote_version").on(t.familyId, t.revision),
		index("vote_meeting").on(t.meetingId, t.status),
		check("vote_method", oneOf(t.method, methods)),
	],
);
const contest = () =>
	uuid("contest_id")
		.notNull()
		.references(() => votes.id);
export const votingSeats = pgTable(
	"voting_seat",
	{
		id: id(),
		contestId: contest(),
		propertyId: uuid("property_id").references(() => properties.id),
		boardUser: who("board_user"),
		method: text("method", { enum: methods }).notNull().default("recorded"),
		// How many votes this entitlement carries. Fixed when the contest opens.
		votes: integer("votes").notNull().default(1),
		label: text("label").notNull(),
		state: text("state", {
			enum: ["eligible", "contested", "excluded"],
		}).notNull(),
		designated: uuid("designated"),
		...by(),
	},
	(t) => [
		uniqueIndex("property_vote").on(t.contestId, t.propertyId),
		uniqueIndex("board_vote").on(t.contestId, t.boardUser),
		check("seat_votes", sql`${t.votes}>0`),
		check("seat_subject", sql`num_nonnulls(${t.propertyId},${t.boardUser})=1`),
	],
);
const seat = () =>
	uuid("seat_id")
		.notNull()
		.references(() => votingSeats.id);
export const votingAuthorities = pgTable(
	"voting_authority",
	{
		id: id(),
		seatId: seat(),
		name: text("name").notNull(),
		relationshipId: uuid("relationship_id").references(
			() => propertyRelationships.id,
		),
		personId: uuid("person_id").references(() => people.id),
		userId: who("user_id"),
		role: text("role").notNull(),
	},
	(t) => [
		index("authority_seat").on(t.seatId),
		index("authority_user").on(t.userId),
	],
);
export const votingDelegates = pgTable(
	"voting_delegate",
	{
		id: id(),
		contestId: contest(),
		userId: who("user_id").notNull(),
		createdAt: date("created_at").notNull().defaultNow(),
	},
	(t) => [uniqueIndex("vote_delegate").on(t.contestId, t.userId)],
);
export const proxies = pgTable(
	"vote_proxy",
	{
		id: id(),
		seatId: seat(),
		grantorId: uuid("grantor_id")
			.notNull()
			.references(() => votingAuthorities.id),
		delegateId: uuid("delegate_id").references(() => votingDelegates.id),
		// A paper proxy names its holder, who may have no account.
		holderName: text("holder_name"),
		receivedAt: date("received_at"),
		evidenceId: uuid("evidence_id").references(() => documentVersions.id),
		acceptedAt: date("accepted_at"),
		verifiedAt: date("verified_at"),
		verifiedBy: who("verified_by"),
		revokedAt: date("revoked_at"),
		revokedBy: who("revoked_by"),
		...by(),
	},
	(t) => [
		uniqueIndex("current_proxy")
			.on(t.seatId)
			.where(sql`${t.revokedAt} is null`),
		check(
			"proxy_holder",
			sql`num_nonnulls(${t.delegateId},${t.holderName})>0 and (${t.holderName} is null)=(${t.receivedAt} is null)`,
		),
	],
);
export const votingCheckins = pgTable("vote_checkin", {
	seatId: seat().primaryKey(),
	authorityId: uuid("authority_id").notNull(),
	...by(),
});
// One current exercise per entitlement across every channel. A voided entry
// keeps its choices and reason and frees the entitlement for one correct entry.
export const votingParticipation = pgTable(
	"vote_participation",
	{
		id: id(),
		seatId: seat(),
		authorityId: uuid("authority_id").notNull(),
		method: text("method").notNull().default("recorded"),
		channel: text("channel").notNull(),
		receivedAt: date("received_at"),
		voidedAt: date("voided_at"),
		voidedBy: who("voided_by"),
		voidReason: text("void_reason"),
		...by(),
	},
	(t) => [
		uniqueIndex("vote_exercise_once")
			.on(t.seatId)
			.where(sql`${t.voidedAt} is null`),
		index("vote_participation_seat").on(t.seatId),
		check("vote_participation_recorded", sql`${t.method}='recorded'`),
		check(
			"vote_entry_void",
			sql`num_nonnulls(${t.voidedAt},${t.voidedBy},${t.voidReason}) in (0,3) and (${t.voidedAt} is null or ${t.channel}<>'online')`,
		),
	],
);
// Recorded ballots only. A contest counted outside cannot have a participation,
// so it cannot have one of these either.
export const recordedVotes = pgTable("recorded_vote", {
	participationId: uuid("participation_id")
		.primaryKey()
		.references(() => votingParticipation.id),
	choices: integer("choices").array().notNull(),
});
// Who was given a secret ballot and who handed one back. Participation only:
// every column is a reference, a date, or a value from a fixed list.
export const ballotIssues = pgTable(
	"vote_ballot_issue",
	{
		id: id(),
		seatId: seat(),
		method: text("method").notNull().default("outside"),
		channel: text("channel", { enum: channels }).notNull(),
		// Set when the ballot went to a verified proxy holder.
		proxyId: uuid("proxy_id").references(() => proxies.id),
		replacesId: uuid("replaces_id").references(
			(): AnyPgColumn => ballotIssues.id,
		),
		// The day, not the time, so that the order of arrival is not kept.
		returnedOn: day("returned_on"),
		returnedBy: who("returned_by"),
		voidedAt: date("voided_at"),
		voidedBy: who("voided_by"),
		voidReason: text("void_reason", { enum: reasons }),
		...by(),
	},
	(t) => [
		uniqueIndex("vote_issue_once")
			.on(t.seatId)
			.where(sql`${t.voidedAt} is null`),
		uniqueIndex("vote_issue_replaces").on(t.replacesId),
		index("vote_issue_seat").on(t.seatId),
		check("vote_issue_outside", sql`${t.method}='outside'`),
		check("vote_issue_channel", oneOf(t.channel, channels)),
		check(
			"vote_issue_returned",
			sql`num_nonnulls(${t.returnedOn},${t.returnedBy}) in (0,2)`,
		),
		// A returned ballot is in the box and cannot be taken out again.
		check(
			"vote_issue_void",
			sql`num_nonnulls(${t.voidedAt},${t.voidedBy},${t.voidReason}) in (0,3) and (${t.voidReason} is null or ${oneOf(t.voidReason, reasons)})
 and (${t.voidedAt} is null or ${t.returnedOn} is null or ${t.voidReason}='marked by mistake')`,
		),
	],
);
// The result of a contest counted outside. Entered by one person and confirmed
// against the signed file by another. Never edited: a correction is a new one.
export const voteCertificates = pgTable(
	"vote_certificate",
	{
		id: id(),
		contestId: contest(),
		method: text("method").notNull().default("outside"),
		correctsId: uuid("corrects_id").references(
			(): AnyPgColumn => voteCertificates.id,
		),
		// In the order of the options of the question.
		totals: integer("totals").array().notNull(),
		issued: integer("issued").notNull(),
		returned: integer("returned").notNull(),
		spoiled: integer("spoiled").notNull(),
		abstained: integer("abstained").notNull(),
		tellers: jsonb("tellers")
			.$type<{ name: string; role: string }[]>()
			.notNull(),
		procedure: text("procedure").notNull(),
		countedAt: date("counted_at").notNull(),
		evidenceId: uuid("evidence_id")
			.notNull()
			.references(() => documentVersions.id),
		note: text("note"),
		confirmedAt: date("confirmed_at"),
		confirmedBy: who("confirmed_by"),
		rejectedAt: date("rejected_at"),
		rejectedBy: who("rejected_by"),
		rejection: text("rejection"),
		...by(),
	},
	(t) => [
		uniqueIndex("vote_certificate_pending")
			.on(t.contestId)
			.where(sql`${t.confirmedAt} is null and ${t.rejectedAt} is null`),
		uniqueIndex("vote_certificate_first")
			.on(t.contestId)
			.where(sql`${t.correctsId} is null and ${t.rejectedAt} is null`),
		uniqueIndex("vote_certificate_corrects")
			.on(t.correctsId)
			.where(sql`${t.rejectedAt} is null`),
		index("vote_certificate_contest").on(t.contestId, t.createdAt),
		check("vote_certificate_outside", sql`${t.method}='outside'`),
		check(
			"vote_certificate_sums",
			sql`0<=all(${t.totals}) and least(${t.spoiled},${t.abstained})>=0 and ${t.issued}>=${t.returned} and ${t.returned}>=${t.spoiled}+${t.abstained}`,
		),
		check(
			"vote_certificate_two_people",
			sql`num_nonnulls(${t.confirmedAt},${t.confirmedBy}) in (0,2) and ${t.confirmedBy} is distinct from ${t.createdBy}`,
		),
		check(
			"vote_certificate_rejected",
			sql`num_nonnulls(${t.rejectedAt},${t.rejectedBy},${t.rejection}) in (0,3) and num_nonnulls(${t.confirmedAt},${t.rejectedAt})<2`,
		),
	],
);
// Who took the tied positions, as the chair decided. The count never does it.
export const tieDecisions = pgTable(
	"vote_tie_decision",
	{
		id: id(),
		contestId: contest(),
		tied: text("tied").array().notNull(),
		chosen: text("chosen").array().notNull(),
		decidedBy: text("decided_by").notNull(),
		note: text("note").notNull(),
		...by(),
	},
	(t) => [index("vote_tie_contest").on(t.contestId, t.createdAt)],
);
export const voteHistory = pgTable(
	"vote_history",
	{
		id: id(),
		contestId: contest(),
		seatId: uuid("seat_id").references(() => votingSeats.id),
		action: text("action").notNull(),
		note: text("note").notNull(),
		// Takes the place of a note about one home in a contest counted outside.
		reason: text("reason", { enum: reasons }),
		...by(),
	},
	(t) => [
		index("vote_history_idx").on(t.contestId, t.createdAt),
		check("vote_history_reason", oneOf(t.reason, reasons)),
	],
);
export const voteTallies = pgTable(
	"vote_tally",
	{
		id: id(),
		contestId: contest(),
		// The confirmed certificate behind a result counted outside.
		certificateId: uuid("certificate_id").references(() => voteCertificates.id),
		result: jsonb("result").$type<Tally>().notNull(),
		...by(),
	},
	(t) => [index("vote_tally_idx").on(t.contestId, t.createdAt)],
);
