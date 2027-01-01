import { sql } from "drizzle-orm";
import {
	check,
	index,
	pgTable,
	text,
	timestamp,
	uuid,
} from "drizzle-orm/pg-core";
import { mailboxes, offices, user } from "#/db/schema";
import type { Folder } from "../mail/folders";

// How a person starts. The name is on the account, the signature in
// `mail_person` and the notices in `notice_choice`.
export const personalSettings = pgTable(
	"personal_setting",
	{
		userId: text("user_id")
			.primaryKey()
			.references(() => user.id),
		// What a new session starts as: all offices, the home or the rights of the
		// person. It gives no right. "personal" means that nobody chose, and no
		// record has one office alone any more.
		actingAs: text("acting_as", {
			enum: ["personal", "every", "homeowner", "administrator", "office"],
		})
			.notNull()
			.default("personal"),
		officeId: uuid("office_id").references(() => offices.id),
		// Where the inbox opens. Empty for every mailbox.
		inboxMailboxId: uuid("inbox_mailbox_id").references(() => mailboxes.id),
		inboxFolder: text("inbox_folder").$type<Folder>().notNull().default("open"),
		updatedAt: timestamp("updated_at", { withTimezone: true })
			.notNull()
			.defaultNow(),
	},
	(t) => [
		index("personal_setting_office_idx").on(t.officeId),
		index("personal_setting_mailbox_idx").on(t.inboxMailboxId),
		check(
			"personal_setting_office",
			sql`(${t.actingAs}='office')=(${t.officeId} is not null)`,
		),
	],
);
