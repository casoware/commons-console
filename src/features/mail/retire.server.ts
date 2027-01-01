import { and, eq, isNull, type SQL, sql } from "drizzle-orm";
import {
	accessGrants,
	mailboxes,
	mailCursors,
	mailTransports,
} from "#/db/schema";
import { PublicError } from "#/lib/public-error";
import type { Tx } from "./rights.server";

const some = (count: number, one: string, many: string) =>
	count ? [count === 1 ? `1 ${one}` : `${count} ${many}`] : [];

/**
 * Take a mailbox out of use. One that never received, sent or stored anything
 * is deleted. Any other keeps its messages for those who may read it, and
 * nobody can choose it, answer from it or connect it.
 */
export async function retireMailbox(tx: Tx, rights: SQL<unknown>, id: string) {
	const [box] = await tx
		.select({ title: mailboxes.title, retiredAt: mailboxes.retiredAt })
		.from(mailboxes)
		.where(and(rights, eq(mailboxes.id, id)))
		.for("update");
	if (!box || box.retiredAt) return null;
	const {
		rows: [open],
	} = await tx.execute<{
		forms: string[] | null;
		notices: string[] | null;
		answers: number;
		threads: number;
		sending: number;
		used: boolean;
	}>(sql`select
 (select array_agg(distinct p.title) from publication p where p.mailbox_id=${id} and p.withdrawn_at is null
 and (p.ends_at is null or p.ends_at>statement_timestamp())
 and not exists(select 1 from publication later where later.family_id=p.family_id and later.revision>p.revision
 and (p.published_at is null or later.published_at is not null))) as forms,
 (select array_agg(distinct n.title) from announcement n where n.mailbox_id=${id} and n.withdrawn_at is null and n.expires_at>statement_timestamp()
 and (n.approved_at is null or n.planned_at is null or exists(select 1 from notice_delivery d where d.notice_id=n.id and d.status in ('queued','sending')))) as notices,
 (select count(*)::int from form_submission f where f.mailbox_id=${id} and f.status not in ('approved','denied')) as answers,
 (select count(*)::int from mail_thread t where t.mailbox_id=${id} and t.state<>'resolved') as threads,
 (select count(*)::int from mail_message m where m.mailbox_id=${id} and m.status in ('queued','sending')) as sending,
 (exists(select 1 from mail_thread where mailbox_id=${id}) or exists(select 1 from mail_message where mailbox_id=${id})
 or exists(select 1 from mail_quarantine where mailbox_id=${id}) or exists(select 1 from mail_cursor where mailbox_id=${id})
 or exists(select 1 from mail_transport where mailbox_id=${id}) or exists(select 1 from publication where mailbox_id=${id})
 or exists(select 1 from form_submission where mailbox_id=${id}) or exists(select 1 from announcement where mailbox_id=${id})
 or exists(select 1 from custody_package where mailbox_id=${id})) as used`);
	const named = (kind: string, titles: string[] | null) =>
		(titles ?? []).map((title) => `the ${kind} “${title}”`);
	const reasons = [
		...named("form", open.forms),
		...named("announcement", open.notices),
		...some(open.answers, "open submission", "open submissions"),
		...some(open.threads, "open conversation", "open conversations"),
		...some(
			open.sending,
			"message still being sent",
			"messages still being sent",
		),
	];
	if (reasons.length)
		throw new PublicError(
			`${box.title} is still in use by ${new Intl.ListFormat("en").format(reasons)}. Send forms and submissions elsewhere, withdraw announcements and resolve conversations first.`,
		);
	if (open.used) {
		// The saved password has no more use. Connect it again after a restore.
		await tx
			.delete(mailTransports)
			.where(and(rights, eq(mailTransports.mailboxId, id)));
		await tx
			.delete(mailCursors)
			.where(and(rights, eq(mailCursors.mailboxId, id)));
		await tx
			.update(mailboxes)
			.set({
				retiredAt: sql`statement_timestamp()`,
				autoSync: false,
				syncState: "unconfigured",
				syncStarted: null,
				syncProblem: null,
				failingSince: null,
			})
			.where(and(rights, eq(mailboxes.id, id)));
	} else {
		// The record of who held which right stays, without an effect.
		await tx
			.update(accessGrants)
			.set({ revokedAt: sql`statement_timestamp()` })
			.where(
				and(
					rights,
					eq(accessGrants.mailboxId, id),
					isNull(accessGrants.revokedAt),
				),
			);
		await tx.delete(mailboxes).where(and(rights, eq(mailboxes.id, id)));
	}
	return { title: box.title, result: open.used ? "retired" : "deleted" };
}
export async function restoreMailbox(tx: Tx, rights: SQL<unknown>, id: string) {
	const [box] = await tx
		.update(mailboxes)
		.set({ retiredAt: null })
		.where(
			and(
				rights,
				eq(mailboxes.id, id),
				sql`${mailboxes.retiredAt} is not null`,
			),
		)
		.returning({ title: mailboxes.title });
	return box ? { title: box.title, result: "restored" } : null;
}
