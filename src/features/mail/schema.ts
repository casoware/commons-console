import { type SQLWrapper, sql } from "drizzle-orm";
import {
	bigint,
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
import { offices, user } from "#/db/schema";
import { weightedSearchVector } from "#/integrations/search/schema";
import type { Folder } from "./folders";

const id = () => uuid("id").primaryKey().defaultRandom();
const time = (name: string) =>
	timestamp(name, { withTimezone: true, precision: 3 });
const strings = (name: string) => text(name).array().notNull().default([]);
const author = () => ({
	actorId: text("actor_id").references(() => user.id),
	officeId: uuid("office_id").references(() => offices.id),
});

export const mailboxes = pgTable(
	"mailbox",
	{
		id: id(),
		title: text("title").notNull(),
		kind: text("kind").notNull(),
		address: text("address").unique().notNull(),
		aliases: strings("aliases"),
		// Goes around or below the signature of whoever sends. See signature.ts.
		signature: text("signature").notNull().default(""),
		templates: jsonb("templates")
			.$type<{ name: string; body: string }[]>()
			.notNull()
			.default([]),
		lastSync: time("last_sync"),
		syncState: text("sync_state").notNull().default("unconfigured"),
		syncStarted: time("sync_started"),
		autoSync: boolean("auto_sync").notNull().default(false),
		syncProblem: text("sync_problem"),
		failingSince: time("failing_since"),
		// Out of use, and kept for the messages it holds.
		retiredAt: time("retired_at"),
		...author(),
	},
	(t) => [
		index("mailbox_actor_idx").on(t.actorId),
		index("mailbox_office_idx").on(t.officeId),
	],
);
const box = () =>
	uuid("mailbox_id")
		.notNull()
		.references(() => mailboxes.id);
export const mailTransports = pgTable("mail_transport", {
	mailboxId: box().primaryKey(),
	encrypted: text("encrypted").notNull(),
	updatedAt: time("updated_at").notNull().defaultNow(),
});
export const mailCursors = pgTable(
	"mail_cursor",
	{
		id: id(),
		mailboxId: box(),
		folder: text("folder").notNull(),
		validity: text("validity").notNull(),
		lastUid: bigint("last_uid", { mode: "number" }).notNull(),
	},
	(t) => [uniqueIndex("mail_cursor_box_folder_idx").on(t.mailboxId, t.folder)],
);

// One message the sync could not import. It never holds message text.
export const mailQuarantine = pgTable(
	"mail_quarantine",
	{
		id: id(),
		mailboxId: box(),
		folder: text("folder", { enum: ["inbox", "sent"] }).notNull(),
		validity: text("validity").notNull(),
		uid: bigint("uid", { mode: "number" }).notNull(),
		bytes: bigint("bytes", { mode: "number" }),
		receivedAt: time("received_at"),
		sender: text("sender"),
		subject: text("subject"),
		reason: text("reason").notNull(),
		state: text("state", {
			enum: ["waiting", "retry", "imported", "dismissed", "replaced"],
		})
			.notNull()
			.default("waiting"),
		attempts: integer("attempts").notNull().default(1),
		createdAt: time("created_at").notNull().defaultNow(),
		resolvedAt: time("resolved_at"),
		resolvedBy: text("resolved_by").references(() => user.id),
		note: text("note"),
	},
	(t) => [
		uniqueIndex("mail_quarantine_uid_idx").on(
			t.mailboxId,
			t.folder,
			t.validity,
			t.uid,
		),
		index("mail_quarantine_state_idx").on(t.mailboxId, t.state),
	],
);

export const mailThreads = pgTable(
	"mail_thread",
	{
		id: id(),
		mailboxId: box(),
		subject: text("subject").notNull(),
		state: text("state", { enum: ["open", "waiting", "resolved"] })
			.notNull()
			.default("open"),
		assignedTo: text("assigned_to").references(() => user.id),
		priority: boolean("priority").notNull().default(false),
		tags: strings("tags"),
		followUp: time("follow_up"),
		updatedAt: time("updated_at").notNull().defaultNow(),
		version: integer("version").notNull().default(1),
		// Counts only messages that arrived or left. A reply is written against
		// this number, so a note or an assignment does not hold it up.
		messageVersion: integer("message_version").notNull().default(1),
		lastMessageAt: time("last_message_at").notNull().defaultNow(),
	},
	(t) => [
		index("mail_queue_idx").on(t.mailboxId, t.state, t.updatedAt),
		index("mail_assignment_idx").on(t.assignedTo, t.followUp),
		index("mail_thread_recent_idx").on(t.mailboxId, t.state, t.lastMessageAt),
		check(
			"mail_thread_state",
			sql`${t.state} in ('open','waiting','resolved')`,
		),
	],
);
const thread = () =>
	uuid("thread_id")
		.notNull()
		.references(() => mailThreads.id);

// The words of a message. PostgreSQL limits the size of one entry, so the end of
// a very long text is not searched.
export const mailWords = (subject: SQLWrapper, body: SQLWrapper) =>
	sql`(${weightedSearchVector(subject, sql`left(${body}, 100000)`)})`;

export const mailMessages = pgTable(
	"mail_message",
	{
		id: id(),
		mailboxId: box(),
		threadId: thread(),
		...author(),
		status: text("status", {
			enum: [
				"received",
				"sent",
				"draft",
				"queued",
				"sending",
				"failed",
				"uncertain",
				"partial",
				"held",
				// Not sent while mail is limited to allowed addresses.
				"restricted",
				"cancelled",
			],
		}).notNull(),
		headerId: text("header_id").notNull(),
		references: strings("header_references"),
		sender: text("sender").notNull(),
		replyTo: strings("reply_to"),
		recipients: strings("recipients"),
		cc: strings("cc"),
		bcc: strings("bcc"),
		subject: text("subject").notNull(),
		body: text("body").notNull(),
		receivedAt: time("received_at").notNull().defaultNow(),
		replyToId: uuid("reply_to_id"),
		bounce: boolean("bounce").notNull().default(false),
		// Recipients a later delivery report named as undeliverable.
		bounced: strings("bounced"),
		// Only the headers were imported; the body is a placeholder.
		incomplete: boolean("incomplete").notNull().default(false),
		// Progress of the copy in the provider's Sent folder.
		sentCopy: text("sent_copy", { enum: ["pending", "stored", "failed"] }),
		sentCopyAt: time("sent_copy_at"),
		source: text("source"),
		draftVersion: integer("draft_version").notNull().default(1),
		// The message version of the conversation its author had read.
		threadVersion: integer("thread_version").notNull().default(1),
		// The signature as it went out, recorded when the sender pressed Send.
		signature: text("signature"),
		// The text uses the light formatting of the editor.
		formatted: boolean("formatted").notNull().default(false),
	},
	(t) => [
		uniqueIndex("mail_source_idx").on(t.mailboxId, t.source),
		index("mail_message_header_idx").on(t.mailboxId, t.headerId),
		index("mail_message_thread_idx").on(t.threadId, t.receivedAt),
		index("mail_message_actor_idx").on(t.actorId),
		index("mail_message_office_idx").on(t.officeId),
		index("mail_sent_copy_idx")
			.on(t.mailboxId)
			.where(sql`${t.sentCopy}='pending'`),
		index("mail_message_search_idx").using("gin", mailWords(t.subject, t.body)),
	],
);
const message = () =>
	uuid("message_id")
		.notNull()
		.references(() => mailMessages.id);
export const mailFiles = pgTable(
	"mail_attachment",
	{
		id: id(),
		messageId: message(),
		storageKey: text("storage_key").notNull().unique(),
		bytes: integer("bytes").notNull(),
		digest: text("digest").notNull(),
		name: text("name").notNull(),
		contentType: text("content_type").notNull(),
	},
	(t) => [index("mail_attachment_message_idx").on(t.messageId)],
);
export const mailAttempts = pgTable(
	"mail_attempt",
	{
		id: id(),
		messageId: message(),
		...author(),
		createdAt: time("created_at").notNull().defaultNow(),
		changedAt: time("changed_at").notNull().defaultNow(),
		outcome: text("outcome").notNull(),
		accepted: integer("accepted").notNull().default(0),
	},
	(t) => [
		index("mail_attempt_message_idx").on(t.messageId, t.createdAt),
		index("mail_attempt_actor_idx").on(t.actorId),
		index("mail_attempt_office_idx").on(t.officeId),
	],
);
export const mailNotes = pgTable(
	"mail_note",
	{
		id: id(),
		threadId: thread(),
		...author(),
		body: text("body").notNull(),
		createdAt: time("created_at").notNull().defaultNow(),
	},
	(t) => [
		index("mail_notes_thread_idx").on(t.threadId, t.createdAt),
		index("mail_notes_actor_idx").on(t.actorId),
		index("mail_notes_office_idx").on(t.officeId),
	],
);
export const mailReads = pgTable(
	"mail_read",
	{
		id: id(),
		threadId: thread(),
		userId: text("user_id")
			.notNull()
			.references(() => user.id),
		version: integer("version").notNull(),
		// Chosen by the person. Empty means that their part in it decides.
		following: boolean("following"),
	},
	(t) => [
		uniqueIndex("mail_read_user_idx").on(t.userId, t.threadId),
		index("mail_read_thread_idx").on(t.threadId),
	],
);
// What happened to a conversation beside its messages and notes. Without an
// actor, the application did it. It never holds message text.
export const mailEvents = pgTable(
	"mail_event",
	{
		id: id(),
		threadId: thread(),
		...author(),
		kind: text("kind", { enum: ["assign", "state", "details"] }).notNull(),
		// The person a conversation was assigned to.
		personId: text("person_id").references(() => user.id),
		state: text("state", { enum: ["open", "waiting", "resolved"] }),
		reason: text("reason", { enum: ["message", "unsent"] }),
		createdAt: time("created_at").notNull().defaultNow(),
	},
	(t) => [
		index("mail_event_thread_idx").on(t.threadId, t.createdAt),
		index("mail_event_actor_idx").on(t.actorId),
		index("mail_event_office_idx").on(t.officeId),
		index("mail_event_person_idx").on(t.personId),
	],
);
// The signature of a person, for every shared mailbox.
export const mailPeople = pgTable("mail_person", {
	userId: text("user_id")
		.primaryKey()
		.references(() => user.id),
	signature: text("signature").notNull().default(""),
	// Before `notice_choice`, which the upgrade filled from these. Nothing reads them.
	notifyNew: boolean("notify_new").notNull().default(true),
	notifyAssigned: boolean("notify_assigned").notNull().default(true),
	notifyFollowed: boolean("notify_followed").notNull().default(true),
	updatedAt: time("updated_at").notNull().defaultNow(),
});
// A search somebody keeps in the sidebar of the inbox. Only they see it.
export const mailSearches = pgTable(
	"mail_search",
	{
		id: id(),
		userId: text("user_id")
			.notNull()
			.references(() => user.id),
		name: text("name").notNull(),
		words: text("words").notNull(),
		folder: text("folder").$type<Folder>().notNull(),
		tag: text("tag"),
		mailboxId: uuid("mailbox_id").references(() => mailboxes.id),
		createdAt: time("created_at").notNull().defaultNow(),
	},
	(t) => [
		uniqueIndex("mail_search_name_idx").on(t.userId, t.name),
		index("mail_search_mailbox_idx").on(t.mailboxId),
	],
);
