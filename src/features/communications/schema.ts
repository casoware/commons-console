import { sql } from "drizzle-orm";
import {
	boolean,
	check,
	index,
	integer,
	pgTable,
	text,
	timestamp,
	uniqueIndex,
	uuid,
} from "drizzle-orm/pg-core";
import { mailboxes, offices, user } from "#/db/schema";
import { meetings } from "../meetings/schema";
import { people } from "../properties/schema";

const id = () => uuid("id").primaryKey().defaultRandom();
const instant = (key: string) => timestamp(key, { withTimezone: true });
const who = (key: string) => text(key).references(() => user.id);
const kind = () => text("kind", { enum: ["official", "news"] }).notNull();
export const noticeRules = pgTable(
	"notice_rule",
	{
		id: id(),
		kind: kind(),
		description: text("description").notNull(),
		email: boolean("email").notNull(),
		postal: boolean("postal").notNull(),
		createdAt: instant("created_at").notNull().defaultNow(),
		createdBy: who("created_by").notNull(),
		retiredAt: instant("retired_at"),
		retiredBy: who("retired_by"),
	},
	(t) => [
		uniqueIndex("current_notice_rule")
			.on(t.kind)
			.where(sql`${t.retiredAt} is null`),
	],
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
		ruleId: uuid("rule_id").references(() => noticeRules.id),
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
			.where(sql`${t.formerPersonId} is null`),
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
