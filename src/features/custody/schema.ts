import { sql } from "drizzle-orm";
import {
	check,
	date,
	index,
	integer,
	pgTable,
	text,
	timestamp,
	uuid,
} from "drizzle-orm/pg-core";
import { mailboxes, offices, user } from "#/db/schema";
import type { Scope } from "./model";

const time = (name: string) => timestamp(name, { withTimezone: true });
const who = (name: string) => text(name).references(() => user.id);
const main = () => ({
	id: uuid("id").primaryKey().defaultRandom(),
	scope: text("scope").$type<Scope>().notNull(),
	actorId: who("actor_id").notNull(),
	officeId: uuid("office_id").references(() => offices.id),
	createdAt: time("created_at").notNull().defaultNow(),
});
export const custodyPolicies = pgTable(
	"custody_policy",
	{
		...main(),
		days: integer("days"),
		reason: text("reason").notNull(),
	},
	(t) => [
		index("custody_policy_scope").on(t.scope, t.createdAt),
		check("custody_policy_positive", sql`${t.days}>0`),
	],
);
export const custodyHolds = pgTable(
	"custody_hold",
	{
		...main(),
		reason: text("reason").notNull(),
		releasedBy: who("released_by"),
		releasedAt: time("released_at"),
		releaseReason: text("release_reason"),
	},
	(t) => [index("custody_hold_scope").on(t.scope, t.releasedAt)],
);
export const custodyPackages = pgTable(
	"custody_package",
	{
		...main(),
		mailboxId: uuid("mailbox_id").references(() => mailboxes.id),
		versions: uuid("versions").array().notNull(),
		// The matters inside. Only a person who can open each of them gets the copy.
		matters: uuid("matters").array().notNull().default([]),
		from: date("from_day").notNull(),
		through: date("through_day").notNull(),
		records: integer("records").notNull(),
		files: integer("files").notNull(),
		bytes: integer("bytes").notNull(),
		storageKey: text("storage_key").unique(),
		digest: text("digest").notNull(),
		disposedBy: who("disposed_by"),
		disposedAt: time("disposed_at"),
		disposition: text("disposition"),
	},
	(t) => [
		index("custody_scope").on(t.scope, t.createdAt),
		index("custody_mailbox").on(t.mailboxId),
		check("custody_dates", sql`${t.through}>=${t.from}`),
		check(
			"custody_mail",
			sql`(${t.scope}='mail')=(${t.mailboxId} is not null)`,
		),
	],
);
