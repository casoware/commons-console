import { index, integer, pgTable, text, timestamp } from "drizzle-orm/pg-core";

// Attempts per account or address in the current period. The key is a digest.
export const accountAttempts = pgTable(
	"account_attempt",
	{
		key: text("key").primaryKey(),
		count: integer("count").notNull(),
		resetsAt: timestamp("resets_at", { withTimezone: true }).notNull(),
	},
	(t) => [index("account_attempt_reset").on(t.resetsAt)],
);
