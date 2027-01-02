import { sql } from "drizzle-orm";
import {
	boolean,
	check,
	date,
	index,
	integer,
	jsonb,
	pgTable,
	text,
	timestamp,
	uniqueIndex,
	uuid,
} from "drizzle-orm/pg-core";
import {
	invoices,
	mailboxes,
	matters,
	offices,
	people,
	properties,
	user,
} from "#/db/schema";
import { publications } from "../site/schema";
import type { Doubt } from "./abuse";
import { closingSteps, type Reporter, reporters } from "./closing";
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
		// Empty for a closing that the board recorded while no form was open.
		revisionId: uuid("revision_id").references(() => publications.id),
		userId: text("user_id").references(() => user.id),
		originOfficeId: uuid("origin_office_id").references(() => offices.id),
		receiptEmail: text("receipt_email"),
		reviewerId: text("reviewer_id").references(() => user.id),
		mailboxId: uuid("mailbox_id").references(() => mailboxes.id),
		routeOfficeId: uuid("route_office_id").references(() => offices.id),
		routeEveryone: boolean("route_everyone").notNull().default(false),
		// Who took it on, when several people can. It changes nobody's access.
		handlerId: text("handler_id").references(() => user.id),
		handledAt: timestamp("handled_at", { withTimezone: true }),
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
			sql`num_nonnulls(${t.reviewerId},${t.mailboxId},${t.routeOfficeId})+${t.routeEveryone}::int<=1`,
		),
		index("submission_reviewer_idx").on(t.reviewerId, t.status),
		index("submission_mailbox_idx").on(t.mailboxId, t.status),
		index("submission_office_idx").on(t.routeOfficeId, t.status),
		check(
			"submission_handler",
			sql`(${t.handlerId} is null)=(${t.handledAt} is null)`,
		),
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

// What a visitor sent and the checks doubted. It is no submission: no list,
// review, receipt or link reads this table. A reviewer makes it one, under the
// same reference, or removes it.
export const formQuarantine = pgTable(
	"form_quarantine",
	{
		id: uuid("id").primaryKey().defaultRandom(),
		nonce: uuid("nonce").notNull().unique(),
		revisionId: uuid("revision_id")
			.notNull()
			.references(() => publications.id),
		receiptEmail: text("receipt_email").notNull(),
		answers: jsonb("answers").$type<Answer[]>().notNull(),
		reasons: text("reasons").array().$type<Doubt[]>().notNull(),
		createdAt: timestamp("created_at", { withTimezone: true })
			.notNull()
			.defaultNow(),
	},
	(t) => [
		index("form_quarantine_revision_idx").on(t.revisionId, t.createdAt),
		index("form_quarantine_age_idx").on(t.createdAt),
		check("form_quarantine_reasons", sql`cardinality(${t.reasons})>0`),
	],
);
export const formQuarantineFiles = pgTable(
	"form_quarantine_file",
	{
		id: uuid("id").primaryKey().defaultRandom(),
		quarantineId: uuid("quarantine_id")
			.notNull()
			.references(() => formQuarantine.id, { onDelete: "cascade" }),
		field: uuid("field").notNull(),
		name: text("name").notNull(),
		storageKey: text("storage_key").notNull().unique(),
		byteCount: integer("byte_count").notNull(),
		contentType: text("content_type").notNull(),
		sha256: text("sha256").notNull(),
	},
	(t) => [index("form_quarantine_file_idx").on(t.quarantineId)],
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
			enum: [
				"assign",
				"take",
				"release",
				"request",
				"reply",
				"approve",
				"deny",
				"resend",
				...closingSteps,
			],
		}).notNull(),
		message: text("message").notNull(),
		reviewerId: text("reviewer_id").references(() => user.id),
		mailboxId: uuid("mailbox_id").references(() => mailboxes.id),
		routeOfficeId: uuid("route_office_id").references(() => offices.id),
		routeEveryone: boolean("route_everyone").notNull().default(false),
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
			enum: [
				"pending",
				"sending",
				"accepted",
				"uncertain",
				"superseded",
				// Not sent while mail is limited to allowed addresses.
				"restricted",
				"discarded",
			],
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

// Tells one reviewer that a submission arrived. The right to review it is
// checked again when the message goes out.
export const formAlerts = pgTable(
	"form_alert",
	{
		id: uuid("id").primaryKey().defaultRandom(),
		submissionId: submitted(),
		userId: text("user_id")
			.notNull()
			.references(() => user.id),
		state: text("state", {
			enum: [
				"pending",
				"sending",
				"accepted",
				"uncertain",
				"skipped",
				"restricted",
				"discarded",
			],
		})
			.notNull()
			.default("pending"),
		createdAt: instant("created_at").notNull().defaultNow(),
		attemptedAt: instant("attempted_at"),
	},
	(t) => [uniqueIndex("form_alert_once").on(t.submissionId, t.userId)],
);

export const submissionInvoices = pgTable("submission_invoice", {
	submissionId: submitted().primaryKey(),
	invoiceId: uuid("invoice_id")
		.notNull()
		.unique()
		.references(() => invoices.id),
});
const actor = () => ({
	actorId: text("actor_id")
		.notNull()
		.references(() => user.id),
	officeId: uuid("office_id").references(() => offices.id),
	createdAt: instant("created_at").notNull().defaultNow(),
});
// The closing that a submission is about. The board records one without a form,
// and then everything here is its word. For a form that somebody sent there is no
// line until the board changes the date or says how it ended: what is empty here
// stands in the answers.
export const homeClosings = pgTable(
	"home_closing",
	{
		submissionId: submitted().primaryKey(),
		propertyId: uuid("property_id").references(() => properties.id),
		expectedOn: date("expected_on"),
		reporter: text("reporter").$type<Reporter>(),
		contact: text("contact"),
		phone: text("phone"),
		buyers: text("buyers"),
		notes: text("notes"),
		matterId: uuid("matter_id").references(() => matters.id),
		recordedBy: text("recorded_by").references(() => user.id),
		officeId: uuid("office_id").references(() => offices.id),
		outcome: text("outcome", { enum: ["closed", "off"] }),
		closedOn: date("closed_on"),
		// It has not closed yet. Nobody is asked again before this day.
		askOn: date("ask_on"),
		revision: integer("revision").notNull().default(1),
		createdAt: instant("created_at").notNull().defaultNow(),
	},
	(t) => [
		index("home_closing_property").on(t.propertyId),
		index("home_closing_matter").on(t.matterId),
		check(
			"home_closing_recorded",
			sql`${t.recordedBy} is null or num_nonnulls(${t.propertyId},${t.expectedOn},${t.reporter})=3`,
		),
		check(
			"home_closing_reporter",
			sql`${t.reporter} in (${sql.raw(
				Object.keys(reporters)
					.map((key) => `'${key}'`)
					.join(","),
			)})`,
		),
		check(
			"home_closing_outcome",
			sql`coalesce(${t.outcome} in ('closed','off'),true) and (${t.closedOn} is not null)=(${t.outcome} is not distinct from 'closed')`,
		),
	],
);
export const closingChecks = pgTable(
	"closing_check",
	{
		submissionId: submitted().primaryKey(),
		propertyId: uuid("property_id")
			.notNull()
			.references(() => properties.id),
		payerId: uuid("payer_id")
			.notNull()
			.references(() => people.id),
		authority: text("authority").notNull(),
		// What the board recorded itself comes without a file.
		evidenceId: uuid("evidence_id").references(() => submissionFiles.id),
		...actor(),
		revokedAt: instant("revoked_at"),
		revokedBy: text("revoked_by").references(() => user.id),
		reason: text("reason"),
	},
	(t) => [
		index("closing_check_property").on(t.propertyId),
		index("closing_check_payer").on(t.payerId),
	],
);
export type Statement = {
	lot: string;
	street: string;
	association: string;
	open: { ref: string; date: string; remaining: string }[];
	receivables: string;
	unapplied: string;
	notes: string;
	documents: { id: string; name: string; hash: string }[];
};
export const statements = pgTable(
	"closing_statement",
	{
		id: uuid("id").primaryKey().defaultRandom(),
		submissionId: uuid("submission_id")
			.notNull()
			.references(() => closingChecks.submissionId),
		asOf: date("as_of").notNull(),
		snapshot: jsonb("snapshot").$type<Statement>().notNull(),
		...actor(),
		releasedAt: instant("released_at"),
		releasedBy: text("released_by").references(() => user.id),
		releasedOfficeId: uuid("released_office_id").references(() => offices.id),
	},
	(t) => [
		index("closing_statement_history").on(t.submissionId, t.createdAt),
		check(
			"closing_release",
			sql`(${t.releasedAt} is null)=(${t.releasedBy} is null)`,
		),
	],
);
