import { type SQLWrapper, sql } from "drizzle-orm";
import type { db } from "#/db";
import { noticeChoices, noticeDefaults } from "#/db/schema";
import { builtIn, type Channel, type NoticeKey } from "./catalog";

/**
 * This person wants this notice this way, by their choice for the mailbox, by
 * their choice in general, or because the notice starts that way.
 */
export function wants(
	person: SQLWrapper,
	notice: NoticeKey,
	channel: Channel,
	mailboxId?: string | SQLWrapper,
) {
	const chosen = (scope: SQLWrapper) =>
		sql`(select choice.${sql.raw(channel)} from notice_choice choice where choice.user_id=${person} and choice.notice=${notice} and ${scope})`;
	const general = sql`coalesce(${chosen(sql`choice.mailbox_id is null`)},${sql.raw(String(builtIn(notice)[channel]))})`;
	return mailboxId
		? sql<boolean>`coalesce(${chosen(sql`choice.mailbox_id=${mailboxId}::uuid`)},${general})`
		: sql<boolean>`${general}`;
}

/**
 * Call this in the transaction that makes an account. It copies what the
 * installation starts people with, so a later change of that stays away from
 * this person.
 */
export async function startNotices(
	tx: Pick<typeof db, "insert" | "select">,
	userId: string,
) {
	const starts = await tx
		.select({
			notice: noticeDefaults.notice,
			app: noticeDefaults.app,
			email: noticeDefaults.email,
		})
		.from(noticeDefaults);
	if (starts.length)
		await tx
			.insert(noticeChoices)
			.values(starts.map((start) => ({ userId, ...start })))
			.onConflictDoNothing();
}
