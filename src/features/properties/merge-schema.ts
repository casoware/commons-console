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
import { people } from "./schema";

type Row = Record<string, unknown>;
/** One relationship of both records that became a single one. */
export type Fold = {
	into: string;
	// Both rows as they were, and the one that stays as it became.
	duplicate: Row;
	before: Row;
	after: Row;
	// What named the duplicate and names the other one now, by table.
	moved: Record<string, string[]>;
	// Links that a relationship has once, as they were and as they became.
	dropped: Record<string, Row[]>;
	joined: Record<string, Row[]>;
};
/** What a merge changed, so that it can be undone exactly. */
export type Kept = {
	person: Row;
	survivor: { before: Row; revision: number };
	choices: Row[];
	// The record of their refusal of electronic communication, kept for the one
	// that stays.
	refusal?: number;
	folds: Fold[];
	// A matter or a thread that both records were linked to.
	hidden: Record<string, string[]>;
	// A notice that went to both records.
	doubled: string[];
	// How many rows named the record that stays, right after the merge.
	totals: Record<string, number>;
};
// Two records of one human made into one. Every row that named the second
// record names the first, and the second is gone from the roster. `kept` holds
// what it was.
export const personMerges = pgTable(
	"person_merge",
	{
		id: uuid("id").primaryKey().defaultRandom(),
		survivorId: uuid("survivor_id")
			.notNull()
			.references(() => people.id),
		// No reference: the record is gone until the merge is undone.
		mergedId: uuid("merged_id").notNull(),
		name: text("name").notNull(),
		reason: text("reason").notNull(),
		// Ids of the rows that were pointed at the other record, by column. A
		// trigger lets a posted line change its payer only through this row.
		moved: jsonb("moved").$type<Record<string, string[]>>().notNull(),
		kept: jsonb("kept").$type<Kept>(),
		actorId: text("actor_id")
			.notNull()
			.references(() => user.id),
		officeId: uuid("office_id").references(() => offices.id),
		// The start of the transaction, which the trigger relies on.
		createdAt: timestamp("created_at", { withTimezone: true })
			.notNull()
			.defaultNow(),
		position: integer("position").generatedAlwaysAsIdentity().notNull(),
		undoneAt: timestamp("undone_at", { withTimezone: true }),
		undoneBy: text("undone_by").references(() => user.id),
		undoneOffice: uuid("undone_office_id").references(() => offices.id),
		undoReason: text("undo_reason"),
	},
	(t) => [
		index("person_merge_survivor").on(t.survivorId, t.position),
		uniqueIndex("person_merge_once")
			.on(t.mergedId)
			.where(sql`${t.undoneAt} is null`),
		check("person_merge_two", sql`${t.survivorId}<>${t.mergedId}`),
		check(
			"person_merge_undone",
			sql`num_nonnulls(${t.undoneAt},${t.undoneBy},${t.undoReason}) in (0,3)`,
		),
	],
);
