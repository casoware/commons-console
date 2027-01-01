import { sql } from "drizzle-orm";
import {
	check,
	integer,
	pgTable,
	text,
	timestamp,
	uniqueIndex,
	uuid,
} from "drizzle-orm/pg-core";

// A named set of rights for an office. Applying one adds dated grants, and
// changing it later changes no grant.
export const officePresets = pgTable(
	"office_preset",
	{
		id: uuid("id").primaryKey().defaultRandom(),
		name: text("name").notNull(),
		kind: text("kind", { enum: ["officer", "committee"] }).notNull(),
		actions: text("actions").array().notNull(),
		revision: integer("revision").notNull().default(1),
		updatedAt: timestamp("updated_at", { withTimezone: true })
			.notNull()
			.defaultNow(),
	},
	(t) => [
		uniqueIndex("office_preset_name").on(sql`lower(${t.name})`),
		check("office_preset_kind", sql`${t.kind} in ('officer','committee')`),
		check("office_preset_actions", sql`cardinality(${t.actions})>0`),
	],
);
