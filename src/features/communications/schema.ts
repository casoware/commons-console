import { sql } from "drizzle-orm";
import {
	boolean,
	check,
	date,
	index,
	integer,
	jsonb,
	pgTable,
	serial,
	text,
	timestamp,
	uniqueIndex,
	uuid,
} from "drizzle-orm/pg-core";
import { mailboxes, offices, user } from "#/db/schema";
import { meetings } from "../meetings/schema";
import { people, properties } from "../properties/schema";
import { channels } from "./channels";
import type { MailingKind, MailingSettings } from "./mailings";

const id = () => uuid("id").primaryKey().defaultRandom();
const instant = (key: string) => timestamp(key, { withTimezone: true });
const who = (key: string) => text(key).references(() => user.id);
const kind = () => text("kind", { enum: ["official", "news"] }).notNull();
/** When a mailing goes out by itself, and what it says. The last one counts. */
export const mailingRules = pgTable(
	"mailing_rule",
	{
		revision: serial("revision").primaryKey(),
		kind: text("kind").$type<MailingKind>().notNull(),
		settings: jsonb("settings").$type<MailingSettings>().notNull(),
		// Only days after this one count, so a new rule sends nothing for the past.
		since: date("since").notNull(),
		actorId: who("actor_id").notNull(),
		officeId: uuid("office_id").references(() => offices.id),
		createdAt: instant("created_at").notNull().defaultNow(),
	},
	(t) => [index("mailing_rule_kind").on(t.kind, t.revision)],
);
export const notices = pgTable(
	"announcement",
	{
		id: id(),
		kind: kind(),
		title: text("title").notNull(),
		body: text("body").notNull(),
		audience: text("audience", {
			enum: ["public", "homes", "owners", "residents", "meeting"],
		}).notNull(),
		section: text("section"),
		pinned: boolean("pinned").notNull(),
		urgent: boolean("urgent").notNull(),
		startsAt: instant("starts_at").notNull(),
		expiresAt: instant("expires_at").notNull(),
		mailboxId: uuid("mailbox_id").references(() => mailboxes.id),
		// The ways the sender picked at the release. A draft has none yet.
		channels: text("channels", { enum: channels })
			.array()
			.notNull()
			.default([]),
		meetingId: uuid("meeting_id").references(() => meetings.id),
		meetingRevision: integer("meeting_revision"),
		createdAt: instant("created_at").notNull().defaultNow(),
		createdBy: who("created_by").notNull(),
		approvedBy: who("approved_by"),
		approvedAt: instant("approved_at"),
		officeId: uuid("office_id").references(() => offices.id),
		withdrawnAt: instant("withdrawn_at"),
		withdrawnBy: who("withdrawn_by"),
		plannedAt: instant("planned_at"),
		// It went out by itself, under this revision of a mailing rule.
		ruleRevision: integer("rule_revision").references(
			() => mailingRules.revision,
		),
	},
	(t) => [
		index("notice_publication_idx").on(t.startsAt, t.expiresAt),
		check("notice_interval", sql`${t.startsAt}<${t.expiresAt}`),
	],
);
export const noticeDeliveries = pgTable(
	"notice_delivery",
	{
		id: id(),
		noticeId: uuid("notice_id")
			.notNull()
			.references(() => notices.id),
		personId: uuid("person_id")
			.notNull()
			.references(() => people.id),
		// The notice went to two records of one person, which are one record now.
		// This row was for the one that is gone.
		formerPersonId: uuid("former_person_id"),
		// A printed piece for a home. Without one it is the message to the person.
		propertyId: uuid("property_id").references(() => properties.id),
		revision: integer("revision").notNull(),
		status: text("status", {
			enum: [
				"queued",
				"sending",
				"held",
				// Not sent while mail is limited to allowed addresses.
				"restricted",
				"skipped",
				"postal",
				"mailed",
				"sent",
				"failed",
				"uncertain",
			],
		}).notNull(),
		reason: text("reason").notNull(),
		attempts: integer("attempts").notNull().default(0),
		updatedAt: instant("updated_at").notNull().defaultNow(),
		unsubscribeDigest: text("unsubscribe_digest").unique(),
		mailedBy: who("mailed_by"),
		retryBy: who("retry_by"),
	},
	(t) => [
		uniqueIndex("notice_delivery_once")
			.on(t.noticeId, t.personId)
			.where(sql`${t.formerPersonId} is null and ${t.propertyId} is null`),
		uniqueIndex("notice_delivery_home")
			.on(t.noticeId, t.propertyId, t.personId)
			.where(sql`${t.formerPersonId} is null`),
		index("notice_delivery_property").on(t.propertyId),
		index("notice_delivery_status_idx").on(t.status, t.updatedAt),
	],
);
export const newsOptOuts = pgTable(
	"news_opt_out",
	{
		id: id(),
		personId: uuid("person_id")
			.notNull()
			.references(() => people.id),
		deliveryId: uuid("delivery_id")
			.notNull()
			.unique()
			.references(() => noticeDeliveries.id),
		createdAt: instant("created_at").notNull().defaultNow(),
	},
	(t) => [index("news_optout_person_idx").on(t.personId)],
);
/** One notice of a meeting or one annual update, from its draft to the post. */
export const mailings = pgTable(
	"mailing",
	{
		id: id(),
		kind: text("kind").$type<MailingKind>().notNull(),
		// The meeting, or the year of the update.
		key: text("key").notNull(),
		// A corrected notice of the same meeting is the next issue.
		issue: integer("issue").notNull().default(1),
		revision: integer("revision")
			.notNull()
			.references(() => mailingRules.revision),
		state: text("state", { enum: ["draft", "made", "skipped"] }).notNull(),
		title: text("title").notNull(),
		// Written for this one. Empty is the text of the rule.
		text: text("text"),
		textBy: who("text_by"),
		meetingId: uuid("meeting_id").references(() => meetings.id),
		// What the notice said about the meeting.
		startsAt: instant("starts_at"),
		place: text("place"),
		noticeId: uuid("notice_id")
			.unique()
			.references(() => notices.id),
		madeOn: date("made_on"),
		// Who ran or skipped it, and why. Empty if it ran by itself.
		actorId: who("actor_id"),
		officeId: uuid("office_id").references(() => offices.id),
		reason: text("reason"),
		packKey: text("pack_key").unique(),
		packHash: text("pack_hash"),
		// What goes with each email.
		fileKey: text("file_key").unique(),
		fileHash: text("file_hash"),
		// Homes without an owner on record.
		ownerless: text("ownerless").array().notNull().default([]),
		askedOn: date("asked_on"),
		mailedOn: date("mailed_on"),
		mailedBy: who("mailed_by"),
		createdAt: instant("created_at").notNull().defaultNow(),
	},
	(t) => [
		uniqueIndex("mailing_once").on(t.kind, t.key, t.issue),
		check("mailing_made", sql`(${t.state}='made')=(${t.madeOn} is not null)`),
		check(
			"mailing_skipped",
			sql`${t.state}<>'skipped' or (${t.actorId} is not null and ${t.reason} is not null)`,
		),
		check(
			"mailing_files",
			sql`num_nonnulls(${t.packKey},${t.packHash}) in (0,2) and num_nonnulls(${t.fileKey},${t.fileHash}) in (0,2)`,
		),
		check(
			"mailing_mailed",
			sql`num_nonnulls(${t.mailedOn},${t.mailedBy}) in (0,2) and (${t.mailedOn} is null or ${t.packKey} is not null)`,
		),
	],
);
