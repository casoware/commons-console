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
import { offices, user } from "#/db/schema";
import type { Controls, Decision, Layout } from "./input";

const author = () => ({
	actorId: text("actor_id")
		.notNull()
		.references(() => user.id),
	officeId: uuid("office_id").references(() => offices.id),
	createdAt: timestamp("created_at", { withTimezone: true })
		.notNull()
		.defaultNow(),
});
const id = () => uuid("id").primaryKey().defaultRandom();
export const migrationSources = pgTable(
	"migration_source",
	{
		id: id(),
		...author(),
		name: text("name").notNull(),
		label: text("label").notNull(),
		kind: text("kind", { enum: ["csv", "xlsx", "reference"] }).notNull(),
		digest: text("digest").notNull(),
		bytes: integer("bytes").notNull(),
		storageKey: text("storage_key").notNull().unique(),
	},
	(t) => [
		uniqueIndex("migration_source_identity").on(t.digest, t.kind),
		index("migration_source_actor").on(t.actorId),
		check("source_bytes", sql`${t.bytes}>0`),
	],
);
export const rosterPreviews = pgTable(
	"roster_preview",
	{
		id: id(),
		...author(),
		sourceId: uuid("source_id")
			.notNull()
			.references(() => migrationSources.id),
		layout: jsonb("layout").$type<Layout>().notNull(),
		fingerprint: text("fingerprint").notNull(),
		revision: integer("revision").notNull().default(1),
		controls: jsonb("controls").$type<Controls>(),
		snapshot: text("snapshot"),
		confirmedBy: text("confirmed_by").references(() => user.id),
		confirmedAt: timestamp("confirmed_at", { withTimezone: true }),
	},
	(t) => [
		uniqueIndex("roster_layout").on(t.sourceId, t.fingerprint),
		index("roster_operator").on(t.actorId),
		index("roster_confirmation").on(t.confirmedBy),
	],
);
export const rosterDecisions = pgTable(
	"roster_decision",
	{
		id: id(),
		...author(),
		previewId: uuid("preview_id")
			.notNull()
			.references(() => rosterPreviews.id),
		revision: integer("revision").notNull(),
		row: integer("row_number").notNull(),
		decision: jsonb("decision").$type<Decision>().notNull(),
	},
	(t) => [
		uniqueIndex("roster_decision_revision").on(t.previewId, t.revision),
		index("roster_decision_actor").on(t.actorId),
	],
);
