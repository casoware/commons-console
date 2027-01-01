import {
	boolean,
	index,
	pgTable,
	text,
	timestamp,
	unique,
	uuid,
} from "drizzle-orm/pg-core";
import { mailboxes, user } from "#/db/schema";
import type { NoticeKey } from "./catalog";

const changed = () =>
	timestamp("updated_at", { withTimezone: true }).notNull().defaultNow();
const notice = () => text("notice").$type<NoticeKey>();

// What a person hears about. Without a row, the notice works as `catalog.ts`
// says. A row with a mailbox counts for that mailbox before the one without.
export const noticeChoices = pgTable(
	"notice_choice",
	{
		id: uuid("id").primaryKey().defaultRandom(),
		userId: text("user_id")
			.notNull()
			.references(() => user.id),
		notice: notice().notNull(),
		mailboxId: uuid("mailbox_id").references(() => mailboxes.id),
		app: boolean("app").notNull(),
		email: boolean("email").notNull(),
		updatedAt: changed(),
	},
	(t) => [
		unique("notice_choice_once")
			.on(t.userId, t.notice, t.mailboxId)
			.nullsNotDistinct(),
		index("notice_choice_mailbox_idx").on(t.mailboxId),
	],
);

// What a new account starts with. Copied once, when the account is made, so a
// change here reaches nobody who is there already.
export const noticeDefaults = pgTable(
	"notice_default",
	{
		notice: notice().primaryKey(),
		app: boolean("app").notNull(),
		email: boolean("email").notNull(),
		updatedAt: changed(),
		updatedBy: text("updated_by")
			.notNull()
			.references(() => user.id),
	},
	(t) => [index("notice_default_editor_idx").on(t.updatedBy)],
);
