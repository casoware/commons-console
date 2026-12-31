import { sql } from "drizzle-orm";
import {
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
import { mailboxes, user } from "#/db/schema";
import type { Fee } from "../forms/fee";
import type { Audience, Field, Section } from "./input";

const time = (key: string) => timestamp(key, { withTimezone: true });
const account = (key: string) => text(key).references(() => user.id);
// A saved revision never changes its wording. Only its release state can change.
export const publications = pgTable(
	"publication",
	{
		id: uuid("id").primaryKey().defaultRandom(),
		familyId: uuid("family_id").notNull(),
		revision: integer("revision").notNull(),
		section: text("section").$type<Section>().notNull(),
		title: text("title").notNull(),
		body: text("body").notNull(),
		email: text("email").notNull(),
		audience: text("audience").$type<Audience>().notNull(),
		reviewerId: account("reviewer_id"),
		mailboxId: uuid("mailbox_id").references(() => mailboxes.id),
		template: text("template"),
		fee: jsonb("fee").$type<Fee>(),
		fields: jsonb("fields").$type<Field[]>().notNull(),
		startsAt: time("starts_at"),
		endsAt: time("ends_at"),
		createdAt: time("created_at").notNull().defaultNow(),
		createdBy: account("created_by").notNull(),
		reviewedAt: time("reviewed_at"),
		reviewedBy: account("reviewed_by"),
		publishedAt: time("published_at"),
		publishedBy: account("published_by"),
		withdrawnAt: time("withdrawn_at"),
		withdrawnBy: account("withdrawn_by"),
	},
	(t) => [
		check(
			"publication_route",
			sql`num_nonnulls(${t.reviewerId},${t.mailboxId})<=1`,
		),
		uniqueIndex("publication_revision_idx").on(t.familyId, t.revision),
		index("publication_visible_idx")
			.on(t.section, t.audience, t.publishedAt)
			.where(sql`${t.withdrawnAt} is null`),
		check(
			"publication_window",
			sql`${t.endsAt} is null or ${t.startsAt} is null or ${t.startsAt}<${t.endsAt}`,
		),
		check(
			"publication_urgent",
			sql`${t.section}!='urgent' or ${t.endsAt} is not null`,
		),
		check(
			"publication_review",
			sql`${t.publishedAt} is null or ${t.reviewedAt} is not null`,
		),
		check(
			"publication_audience",
			sql`${t.section}='form' or ${t.audience}='public'`,
		),
	],
);
