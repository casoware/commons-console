import { sql } from "drizzle-orm";
import {
	boolean,
	check,
	integer,
	jsonb,
	pgTable,
	text,
	timestamp,
} from "drizzle-orm/pg-core";
import { user } from "#/db/schema";

// One row for the installation. It holds only what an administrator changed.
// Without it every limit has its starting value.
export const protectionSettings = pgTable(
	"protection_setting",
	{
		singleton: boolean("singleton").primaryKey().default(true),
		limits: jsonb("limits")
			.$type<Partial<Record<string, number>>>()
			.notNull()
			.default({}),
		revision: integer("revision").notNull().default(0),
		changedAt: timestamp("changed_at", { withTimezone: true })
			.notNull()
			.defaultNow(),
		changedBy: text("changed_by").references(() => user.id),
	},
	(t) => [check("protection_setting_singleton", sql`${t.singleton}`)],
);
