import { and, eq, inArray, sql } from "drizzle-orm";
import {
	association,
	mailboxes as boxes,
	mailEvents as events,
	mailPeople,
	mailReads,
	offices,
	mailThreads as threads,
	user,
} from "#/db/schema";
import { PublicError } from "#/lib/public-error";
import type { Actor, JobActor } from "../access/access-sql.server";
import { under } from "../access/access-sql.server";
import { type Notify, tellAssigned } from "./notices.server";
import { mayWork } from "./people.server";
import { attribution, type Database, logMail, type Tx } from "./rights.server";
import { signatureBlock } from "./signature";

type Thread = Pick<
	typeof threads.$inferSelect,
	"id" | "mailboxId" | "assignedTo" | "state"
>;
export type State = Thread["state"];
export const touch = {
	updatedAt: sql`statement_timestamp()`,
	version: sql`${threads.version}+1`,
};
// Right after one change that is no news: who had read everything still has.
export const staysRead = (tx: Tx, ids: string[], userId?: string) =>
	tx
		.update(mailReads)
		.set({ version: sql`${mailReads.version}+1` })
		.where(
			and(
				inArray(mailReads.threadId, ids),
				userId ? eq(mailReads.userId, userId) : undefined,
				sql`${mailReads.version}=(select t.version-1 from mail_thread t where t.id=${mailReads.threadId})`,
			),
		);
export const record = (
	tx: Tx,
	a: JobActor | null,
	threadId: string,
	event: Omit<typeof events.$inferInsert, "threadId" | "actorId" | "officeId">,
) =>
	tx
		.insert(events)
		.values({ threadId, ...(a ? attribution(a) : {}), ...event });

/**
 * Changes who has these conversations, or where they stand. The caller locked
 * them and checked that the actor may. Everything that really changes goes into
 * the history of the conversation, and the person who gets one is told.
 */
export async function moveThreads(
	tx: Tx,
	actor: Actor,
	rows: Thread[],
	patch: { assignedTo?: string | null; state?: State },
	notify?: Notify,
) {
	const { assignedTo: to, state } = patch;
	for (const mailboxId of new Set(rows.map((t) => t.mailboxId))) {
		const a = under(actor, "mailbox.view", { mailboxId });
		const here = rows.filter((t) => t.mailboxId === mailboxId);
		const given =
			to === undefined ? [] : here.filter((t) => t.assignedTo !== to);
		if (given.length) {
			if (to) {
				const [person] = await tx
					.select({ id: user.id })
					.from(user)
					.where(and(eq(user.id, to), mayWork(sql`"user"."id"`, mailboxId)));
				if (!person)
					throw new PublicError(
						"Choose somebody who may read and answer this mailbox.",
					);
			}
			const ids = given.map((t) => t.id);
			await tx
				.update(threads)
				.set({ ...touch, assignedTo: to })
				.where(inArray(threads.id, ids));
			await staysRead(tx, ids);
			for (const id of ids) {
				await record(tx, a, id, { kind: "assign", personId: to });
				await logMail(tx, a, "assign", id, "mail_thread");
			}
			if (to)
				await tellAssigned(
					tx,
					{ to, by: a.userId, mailboxId, threadIds: ids },
					notify,
				);
		}
		const moved = state ? here.filter((t) => t.state !== state) : [];
		if (moved.length) {
			const ids = moved.map((t) => t.id);
			await tx
				.update(threads)
				.set({ ...touch, state })
				.where(inArray(threads.id, ids));
			await staysRead(tx, ids);
			for (const id of ids) {
				await record(tx, a, id, { kind: "state", state });
				await logMail(tx, a, "state", id, "mail_thread");
			}
		}
	}
}

/** The signature block of this person for a message from this mailbox. */
export async function signatureOf(
	database: Pick<Database, "select">,
	a: JobActor,
	mailboxId: string,
) {
	const [row] = await database
		.select({
			own: mailPeople.signature,
			template: boxes.signature,
			name: user.name,
			office: offices.title,
			mailbox: boxes.title,
			association: sql<
				string | null
			>`coalesce(${association.displayName},${association.legalName})`,
		})
		.from(user)
		.innerJoin(boxes, eq(boxes.id, mailboxId))
		.leftJoin(mailPeople, eq(mailPeople.userId, user.id))
		.leftJoin(
			offices,
			a.officeId ? eq(offices.id, a.officeId) : sql<boolean>`false`,
		)
		.leftJoin(association, sql<boolean>`${association.acceptedAt} is not null`)
		.where(eq(user.id, a.userId));
	const words = {
		name: row.name,
		office: row.office ?? "",
		mailbox: row.mailbox,
		association: row.association ?? "",
	};
	return {
		words,
		own: !!row.own,
		text: signatureBlock(row.own ?? "", row.template, words),
	};
}
