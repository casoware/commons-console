import { sql } from "drizzle-orm";
import {
	boolean,
	check,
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
import { type Question, type Rules, stages, type Tally } from "./model";

const id = () => uuid("id").defaultRandom().primaryKey();
const date = (key: string) => timestamp(key, { withTimezone: true });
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
		check(
			"vote_entry_void",
			sql`num_nonnulls(${t.voidedAt},${t.voidedBy},${t.voidReason}) in (0,3) and (${t.voidedAt} is null or ${t.channel}<>'online')`,
		),
	],
);
// Recorded ballots only. Secret ballots must never use this schema.
export const recordedVotes = pgTable("recorded_vote", {
	participationId: uuid("participation_id")
		.primaryKey()
		.references(() => votingParticipation.id),
	choices: integer("choices").array().notNull(),
});
export const voteHistory = pgTable(
	"vote_history",
	{
		id: id(),
		contestId: contest(),
		seatId: uuid("seat_id").references(() => votingSeats.id),
		action: text("action").notNull(),
		note: text("note").notNull(),
		...by(),
	},
	(t) => [index("vote_history_idx").on(t.contestId, t.createdAt)],
);
export const voteTallies = pgTable(
	"vote_tally",
	{
		id: id(),
		contestId: contest(),
		result: jsonb("result").$type<Tally>().notNull(),
		...by(),
	},
	(t) => [index("vote_tally_idx").on(t.contestId, t.createdAt)],
);
