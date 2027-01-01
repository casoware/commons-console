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
import { mailboxes, offices, user } from "#/db/schema";
import type { Fee } from "../forms/fee";
import type { Audience, Field, Section } from "./input";
import type { Layout, Page, PageContent } from "./pages";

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
		// The office that reviews it, or everyone who may review submissions.
		routeOfficeId: uuid("route_office_id").references(() => offices.id),
		routeEveryone: boolean("route_everyone").notNull().default(false),
		// Accounts to tell by email when a submission arrives.
		notify: text("notify").array().notNull().default([]),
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
			sql`num_nonnulls(${t.reviewerId},${t.mailboxId},${t.routeOfficeId})+${t.routeEveryone}::int<=1`,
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

// Each public page, and the menu with the footer, keeps its versions. The
// newest published one is live. At most one newer draft exists. A published
// version never changes: going back copies an earlier one.
export const siteRevisions = pgTable(
	"site_revision",
	{
		id: uuid("id").primaryKey().defaultRandom(),
		page: text("page").$type<Page | "layout">().notNull(),
		revision: integer("revision").notNull(),
		content: jsonb("content").$type<PageContent | Layout>().notNull(),
		createdAt: time("created_at").notNull().defaultNow(),
		createdBy: account("created_by").notNull(),
		publishedAt: time("published_at"),
		publishedBy: account("published_by"),
	},
	(t) => [
		uniqueIndex("site_revision_idx").on(t.page, t.revision),
		uniqueIndex("site_revision_draft_idx")
			.on(t.page)
			.where(sql`${t.publishedAt} is null`),
		check(
			"site_revision_page",
			sql`${t.page} in ('home','about','news','events','documents','resale','contact','layout')`,
		),
		check(
			"site_revision_published",
			sql`(${t.publishedAt} is null)=(${t.publishedBy} is null)`,
		),
	],
);
// Photos an editor added. Visitors can open one only while a live page shows it.
export const siteImages = pgTable("site_image", {
	id: uuid("id").primaryKey().defaultRandom(),
	storageKey: text("storage_key").notNull().unique(),
	name: text("name").notNull(),
	width: integer("width").notNull(),
	height: integer("height").notNull(),
	byteCount: integer("byte_count").notNull(),
	sha256: text("sha256").notNull(),
	createdAt: time("created_at").notNull().defaultNow(),
	createdBy: account("created_by").notNull(),
});
