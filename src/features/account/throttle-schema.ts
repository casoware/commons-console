import { index, integer, pgTable, text, timestamp } from "drizzle-orm/pg-core";

// Requests counted in the current period, for an account, an email address, a
// form or the network a request came from. The key is a digest of the limit and
// its subject.
export const accountAttempts = pgTable(
	"account_attempt",
	{
		key: text("key").primaryKey(),
		count: integer("count").notNull(),
		resetsAt: timestamp("resets_at", { withTimezone: true }).notNull(),
	},
	(t) => [index("account_attempt_reset").on(t.resetsAt)],
);
