import { sql } from "drizzle-orm";
import {
	boolean,
	check,
	date,
	index,
	integer,
	pgTable,
	text,
	timestamp,
	uniqueIndex,
	uuid,
} from "drizzle-orm/pg-core";
import {
	documentVersions,
	matters,
	offices,
	properties,
	propertyRelationships,
	user,
} from "#/db/schema";

const id = () => uuid("id").primaryKey().defaultRandom();
const instant = (name: string) => timestamp(name, { withTimezone: true });
const who = (name: string) => text(name).references(() => user.id);
const evidence = () =>
	uuid("evidence_id").references(() => documentVersions.id);
const provenance = () => ({
	createdBy: who("created_by").notNull(),
	createdAt: instant("created_at").notNull().defaultNow(),
});
export const meetings = pgTable(
	"meeting",
	{
		id: id(),
		title: text("title").notNull(),
		kind: text("kind", {
			enum: ["annual", "special", "board", "committee"],
		}).notNull(),
		audience: text("audience", {
			enum: ["public", "members", "board", "officer", "committee"],
		}).notNull(),
		location: text("location").notNull(),
		remoteUrl: text("remote_url"),
		startsAt: instant("starts_at").notNull(),
		endsAt: instant("ends_at").notNull(),
		remindAt: instant("remind_at"),
		agenda: text("agenda").notNull(),
		// Owners get the notice of this meeting. Those of annual ones always do.
		sendNotice: boolean("send_notice").notNull().default(false),
		evidenceId: evidence(),
		revision: integer("revision").notNull().default(1),
		// Revision of the last change to time, type or audience. A vote drafted
		// at or after it still matches the meeting it was called for.
		termsRevision: integer("terms_revision").notNull().default(1),
		approvedAt: instant("approved_at"),
		approvedBy: who("approved_by"),
		cancelledAt: instant("cancelled_at"),
		cancelledBy: who("cancelled_by"),
		editedBy: who("edited_by"),
		recordRevision: integer("record_revision").notNull().default(0),
		minutes: text("minutes"),
		minutesBy: who("minutes_by"),
		minutesApprovedBy: who("minutes_approved_by"),
		minutesApprovedAt: instant("minutes_approved_at"),
		...provenance(),
	},
	(t) => [
		index("meeting_calendar_idx").on(t.startsAt, t.approvedAt),
		check(
			"meeting_window",
			sql`${t.endsAt}>${t.startsAt} and (${t.remindAt} is null or ${t.remindAt}<${t.startsAt})`,
		),
	],
);
const meeting = () => uuid("meeting_id").references(() => meetings.id);
export const meetingReminders = pgTable(
	"meeting_reminder",
	{
		id: id(),
		meetingId: meeting().notNull(),
		revision: integer("revision").notNull(),
		recipientId: who("recipient_id").notNull(),
		createdAt: instant("created_at").notNull().defaultNow(),
	},
	(t) => [
		uniqueIndex("meeting_reminder_once").on(
			t.meetingId,
			t.revision,
			t.recipientId,
		),
	],
);
export const meetingAttendance = pgTable(
	"meeting_attendance",
	{
		id: id(),
		meetingId: meeting().notNull(),
		name: text("name").notNull(),
		method: text("method", { enum: ["in person", "remote"] }).notNull(),
		// Set when the registrar checks in a property or board seat to vote.
		// A property or board member checks in once for the whole meeting.
		propertyId: uuid("property_id").references(() => properties.id),
		boardUser: who("board_user"),
		relationshipId: uuid("relationship_id").references(
			() => propertyRelationships.id,
		),
		holderId: who("holder_id"),
		...provenance(),
	},
	(t) => [
		index("meeting_attendance_idx").on(t.meetingId),
		uniqueIndex("property_attendance_once").on(t.meetingId, t.propertyId),
		uniqueIndex("board_attendance_once").on(t.meetingId, t.boardUser),
	],
);
export const meetingResolutions = pgTable(
	"meeting_resolution",
	{
		id: id(),
		meetingId: meeting().notNull(),
		title: text("title").notNull(),
		decision: text("decision", {
			enum: ["adopted", "rejected", "deferred"],
		}).notNull(),
		rationale: text("rationale").notNull(),
		...provenance(),
	},
	(t) => [index("meeting_resolution_idx").on(t.meetingId)],
);
export const meetingConflicts = pgTable(
	"meeting_conflict",
	{
		id: id(),
		meetingId: meeting().notNull(),
		attendanceId: uuid("attendance_id")
			.notNull()
			.references(() => meetingAttendance.id),
		resolutionId: uuid("resolution_id").references(() => meetingResolutions.id),
		reason: text("reason").notNull(),
		recused: boolean("recused").notNull(),
		...provenance(),
	},
	(t) => [index("meeting_conflict_idx").on(t.meetingId)],
);
export const workItems = pgTable(
	"office_task",
	{
		id: id(),
		meetingId: meeting(),
		year: integer("year"),
		// The next step of a matter. Only people who can open the matter see it.
		matterId: uuid("matter_id").references(() => matters.id),
		title: text("title").notNull(),
		officeId: uuid("office_id").references(() => offices.id),
		dueOn: date("due_on"),
		status: text("status", {
			enum: ["open", "in progress", "complete", "blocked"],
		})
			.notNull()
			.default("open"),
		revision: integer("revision").notNull().default(1),
		...provenance(),
	},
	(t) => [
		uniqueIndex("cycle_item_once").on(t.year, t.title),
		index("office_item_idx").on(t.officeId, t.status),
		index("meeting_item_idx").on(t.meetingId),
		index("matter_item_idx").on(t.matterId),
		check(
			"office_task_scope",
			sql`num_nonnulls(${t.meetingId},${t.year},${t.matterId})=1`,
		),
	],
);
export const workUpdates = pgTable(
	"office_task_update",
	{
		id: id(),
		taskId: uuid("task_id")
			.notNull()
			.references(() => workItems.id),
		status: text("status").notNull(),
		officeId: uuid("office_id").references(() => offices.id),
		dueOn: date("due_on"),
		note: text("note").notNull(),
		evidenceId: evidence(),
		...provenance(),
	},
	(t) => [index("office_update_task_idx").on(t.taskId, t.createdAt)],
);
