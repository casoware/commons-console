import {
	index,
	integer,
	jsonb,
	pgTable,
	text,
	timestamp,
	uuid,
} from "drizzle-orm/pg-core";
import { user } from "#/db/schema";
import { publications } from "../site/schema";
export type Answer = {
	field: string;
	value: string;
	propertyId?: string;
	amountMinor?: number;
};
export const submissions = pgTable(
	"form_submission",
	{
		id: uuid("id").primaryKey().defaultRandom(),
		nonce: uuid("nonce").notNull().unique(),
		revisionId: uuid("revision_id")
			.notNull()
			.references(() => publications.id),
		userId: text("user_id").references(() => user.id),
		answers: jsonb("answers").$type<Answer[]>().notNull(),
		createdAt: timestamp("created_at", { withTimezone: true })
			.notNull()
			.defaultNow(),
	},
	(t) => [
		index("submission_revision_idx").on(t.revisionId, t.createdAt),
		index("submission_user_idx").on(t.userId, t.createdAt),
	],
);
export const submissionFiles = pgTable(
	"submission_file",
	{
		id: uuid("id").primaryKey().defaultRandom(),
		submissionId: uuid("submission_id")
			.notNull()
			.references(() => submissions.id),
		field: uuid("field").notNull(),
		name: text("name").notNull(),
		storageKey: text("storage_key").notNull().unique(),
		byteCount: integer("byte_count").notNull(),
		contentType: text("content_type").notNull(),
		sha256: text("sha256").notNull(),
	},
	(t) => [index("submission_file_idx").on(t.submissionId)],
);
