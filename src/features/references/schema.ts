import { sql } from "drizzle-orm";
import { check, pgTable, text } from "drizzle-orm/pg-core";

// What people call a record: in an address, on the screen and on the phone. A
// trigger on each table of records gives the reference when a record is added,
// see `give_reference` in drizzle/0000_baseline.sql. The row stays when the
// record is removed, so that the reference never names another one.
export const recordReferences = pgTable(
	"record_reference",
	{
		recordId: text("record_id").primaryKey(),
		reference: text("reference").notNull().unique(),
	},
	(t) => [
		check(
			"record_reference_form",
			sql`${t.reference} ~ '^[A-Z]{2,5}-([A-Z][2-9A-Z]{4}|[0-9]{5,})$'`,
		),
	],
);
