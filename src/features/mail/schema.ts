import { sql } from "drizzle-orm";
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
		signature: text("signature").notNull().default(""),
		templates: jsonb("templates")
			.$type<{ name: string; body: string }[]>()
			.notNull()
			.default([]),
		lastSync: time("last_sync"),
		syncState: text("sync_state").notNull().default("unconfigured"),
		syncStarted: time("sync_started"),
		autoSync: boolean("auto_sync").notNull().default(false),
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
	},
	(t) => [
		index("mail_queue_idx").on(t.mailboxId, t.state, t.updatedAt),
		index("mail_assignment_idx").on(t.assignedTo, t.followUp),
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
				"cancelled",
			],
		}).notNull(),
		headerId: text("header_id").notNull(),
		references: strings("header_references"),
		sender: text("sender").notNull(),
		replyTo: strings("reply_to"),
		recipients: strings("recipients"),
		cc: strings("cc"),
		subject: text("subject").notNull(),
		body: text("body").notNull(),
		receivedAt: time("received_at").notNull().defaultNow(),
		replyToId: uuid("reply_to_id"),
		bounce: boolean("bounce").notNull().default(false),
		source: text("source"),
		draftVersion: integer("draft_version").notNull().default(1),
		threadVersion: integer("thread_version").notNull().default(1),
	},
	(t) => [
		uniqueIndex("mail_source_idx").on(t.mailboxId, t.source),
		index("mail_message_header_idx").on(t.mailboxId, t.headerId),
		index("mail_message_thread_idx").on(t.threadId, t.receivedAt),
		index("mail_message_actor_idx").on(t.actorId),
		index("mail_message_office_idx").on(t.officeId),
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
	},
	(t) => [uniqueIndex("mail_read_user_idx").on(t.userId, t.threadId)],
);
