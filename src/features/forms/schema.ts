import { sql } from "drizzle-orm";
import {
	check,
	date,
	index,
	integer,
	jsonb,
	pgTable,
	text,
	timestamp,
	uuid,
} from "drizzle-orm/pg-core";
import { mailboxes, offices, user } from "#/db/schema";
import { publications } from "../site/schema";
export type Answer = {
	field: string;
	value: string;
	propertyId?: string;
	amountMinor?: number;
};
export const submissions = pgTable(
	"form_submission",
	{
		id: uuid("id").primaryKey().defaultRandom(),
		nonce: uuid("nonce").notNull().unique(),
		revisionId: uuid("revision_id")
			.notNull()
			.references(() => publications.id),
		userId: text("user_id").references(() => user.id),
		originOfficeId: uuid("origin_office_id").references(() => offices.id),
		receiptEmail: text("receipt_email"),
		reviewerId: text("reviewer_id").references(() => user.id),
		mailboxId: uuid("mailbox_id").references(() => mailboxes.id),
		dueOn: date("due_on"),
		version: integer("version").notNull().default(1),
		status: text("status", {
			enum: ["submitted", "requested", "answered", "approved", "denied"],
		})
			.notNull()
			.default("submitted"),
		answers: jsonb("answers").$type<Answer[]>().notNull(),
		createdAt: timestamp("created_at", { withTimezone: true })
			.notNull()
			.defaultNow(),
	},
	(t) => [
		index("submission_revision_idx").on(t.revisionId, t.createdAt),
		check(
			"submission_status",
			sql`${t.status} in ('submitted','requested','answered','approved','denied')`,
		),
		check(
			"submission_route",
			sql`num_nonnulls(${t.reviewerId},${t.mailboxId})<=1`,
		),
		index("submission_reviewer_idx").on(t.reviewerId, t.status),
		index("submission_mailbox_idx").on(t.mailboxId, t.status),
		index("submission_user_idx").on(t.userId, t.createdAt),
	],
);
export const submissionFiles = pgTable(
	"submission_file",
	{
		id: uuid("id").primaryKey().defaultRandom(),
		submissionId: uuid("submission_id")
			.notNull()
			.references(() => submissions.id),
		field: uuid("field").notNull(),
		name: text("name").notNull(),
		storageKey: text("storage_key").notNull().unique(),
		byteCount: integer("byte_count").notNull(),
		contentType: text("content_type").notNull(),
		sha256: text("sha256").notNull(),
	},
	(t) => [index("submission_file_idx").on(t.submissionId)],
);

const submitted = () =>
	uuid("submission_id")
		.notNull()
		.references(() => submissions.id);
const instant = (name: string) => timestamp(name, { withTimezone: true });
export const formEvents = pgTable(
	"form_event",
	{
		id: uuid("id").primaryKey().defaultRandom(),
		submissionId: submitted(),
		userId: text("user_id").references(() => user.id),
		officeId: uuid("office_id").references(() => offices.id),
		kind: text("kind", {
			enum: ["assign", "request", "reply", "approve", "deny", "resend"],
		}).notNull(),
		message: text("message").notNull(),
		reviewerId: text("reviewer_id").references(() => user.id),
		mailboxId: uuid("mailbox_id").references(() => mailboxes.id),
		dueOn: date("due_on"),
		createdAt: instant("created_at").notNull().defaultNow(),
	},
	(t) => [index("form_event_submission_idx").on(t.submissionId, t.createdAt)],
);
export const formNotices = pgTable(
	"form_notice",
	{
		id: uuid("id").primaryKey().defaultRandom(),
		submissionId: submitted(),
		version: integer("version").notNull(),
		state: text("state", {
			enum: ["pending", "sending", "accepted", "uncertain", "superseded"],
		})
			.notNull()
			.default("pending"),
		createdAt: instant("created_at").notNull().defaultNow(),
		attemptedAt: instant("attempted_at"),
		followupDigest: text("followup_digest").unique(),
		expiresAt: instant("expires_at"),
	},
	(t) => [index("form_notice_submission_idx").on(t.submissionId, t.createdAt)],
);
