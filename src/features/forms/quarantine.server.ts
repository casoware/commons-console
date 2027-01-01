import { and, desc, eq, lt, sql } from "drizzle-orm";
import { type Actor, can, under } from "#/features/access/access-sql.server";
import {
	appendAuditEvent,
	createAuditActor,
	createAuditSubject,
} from "#/integrations/audit-log/audit.server";
import { createPrivateFiles } from "#/lib/private-files.server";
import { PublicError } from "#/lib/public-error";
import { publications as p } from "../site/schema";
import type { Database } from "../site/site.server";
import { keepDays, mostWaiting } from "./abuse";
import {
	type Alert,
	alertReviewers,
	notify,
	type Queue,
	type Tx,
} from "./notice.server";
import { recipients } from "./routing.server";
import {
	formQuarantineFiles as files,
	formQuarantine as q,
	submissionFiles,
	submissions,
} from "./schema";
import { receives } from "./visibility.server";

type File = Omit<typeof files.$inferInsert, "quarantineId">;

/** Set a doubtful submission aside. Nobody is told. Null when too many wait. */
export async function quarantine(
	tx: Tx,
	sent: { familyId: string; row: typeof q.$inferInsert; files: File[] },
) {
	await tx.execute(
		sql`select pg_advisory_xact_lock(hashtextextended(${`quarantine:${sent.familyId}`},0))`,
	);
	const [{ waiting }] = await tx
		.select({ waiting: sql<number>`count(*)::int` })
		.from(q)
		.innerJoin(p, eq(p.id, q.revisionId))
		.where(eq(p.familyId, sent.familyId));
	if (waiting >= mostWaiting) return null;
	const [held] = await tx
		.insert(q)
		.values(sent.row)
		.returning({ id: q.id, createdAt: q.createdAt });
	if (sent.files.length)
		await tx
			.insert(files)
			.values(sent.files.map((file) => ({ ...file, quarantineId: held.id })));
	await appendAuditEvent(tx, {
		actor: createAuditActor("visitor"),
		action: "form.quarantine",
		subject: createAuditSubject("submission", held.id),
		metadata: {
			revisionId: sent.row.revisionId,
			reasons: sent.row.reasons.join(", "),
		},
	});
	return held;
}

// Whoever would receive the submission may read it. Whoever assigns submissions
// may decide about it without reading the answers.
const reads = (actor: Actor) =>
	sql<boolean>`coalesce(${receives(actor, p)},false)`;
const decides = (actor: Actor) =>
	sql`(${reads(actor)} or ${can(actor, "forms.assign")})`;

export function createQuarantine(
	db: Database,
	queue: Queue = notify,
	alert: Alert = alertReviewers,
	storage = createPrivateFiles(["forms"]),
) {
	const remove = (keys: { key: string }[]) =>
		Promise.allSettled(keys.map(({ key }) => storage.deleteObject(key)));
	const attached = (tx: Pick<Tx, "select">, id: string) =>
		tx.select().from(files).where(eq(files.quarantineId, id));

	async function list(actor: Actor) {
		const rows = await db
			.select({
				id: q.id,
				title: p.title,
				createdAt: q.createdAt,
				reasons: q.reasons,
				fields: p.fields,
				canRead: reads(actor),
				receiptEmail: sql<
					string | null
				>`case when ${reads(actor)} then ${q.receiptEmail} end`,
				answers: sql<
					(typeof q.$inferSelect)["answers"] | null
				>`case when ${reads(actor)} then ${q.answers} end`,
			})
			.from(q)
			.innerJoin(p, eq(p.id, q.revisionId))
			.where(decides(actor))
			.orderBy(desc(q.createdAt));
		return rows.map(({ fields, answers, ...row }) => ({
			...row,
			answers: (answers ?? [])
				.filter(({ value }) => value)
				.map(({ field, value }) => ({
					id: field,
					label: fields.find((f) => f.id === field)?.label ?? "Answer",
					value,
				})),
		}));
	}
	/** Make it the submission it claimed to be, or remove it for good. */
	async function decide(actor: Actor, id: string, action: Decision) {
		const removed = await db.transaction(async (tx) => {
			const [row] = await tx
				.select({
					held: q,
					route: {
						reviewerId: p.reviewerId,
						mailboxId: p.mailboxId,
						routeOfficeId: p.routeOfficeId,
						routeEveryone: p.routeEveryone,
					},
					notify: p.notify,
				})
				.from(q)
				.innerJoin(p, eq(p.id, q.revisionId))
				.where(and(eq(q.id, id), decides(actor)))
				.for("update", { of: q });
			if (!row) throw new PublicError("Submission unavailable");
			const attachments = await attached(tx, id);
			if (action === "release") {
				const { reasons: _, ...sent } = row.held;
				await tx.insert(submissions).values({ ...sent, ...row.route });
				if (attachments.length)
					await tx.insert(submissionFiles).values(
						attachments.map(({ quarantineId, ...file }) => ({
							...file,
							submissionId: quarantineId,
						})),
					);
			}
			await tx.delete(q).where(eq(q.id, id));
			await appendAuditEvent(tx, {
				actor: createAuditActor("user", actor.userId),
				action: `form.${action}`,
				subject: createAuditSubject("submission", id),
				metadata: {
					officeId:
						under(actor, ["forms.review", "forms.assign"]).officeId ?? null,
					revisionId: row.held.revisionId,
				},
			});
			if (action === "discard")
				return attachments.map(({ storageKey }) => ({ key: storageKey }));
			await queue(tx, id, 1);
			const told = await recipients(tx, row.route, row.notify);
			if (told.length) await alert(tx, id, told);
			return [];
		});
		await remove(removed);
	}
	/** Remove what nobody decided about in time. */
	async function expire() {
		const { keys, count } = await db.transaction(async (tx) => {
			const old = lt(
				q.createdAt,
				sql`statement_timestamp()-make_interval(days => ${keepDays})`,
			);
			const rows = await tx
				.select({ id: q.id })
				.from(q)
				.where(old)
				.for("update");
			const keys = [];
			for (const { id } of rows) {
				for (const { storageKey } of await attached(tx, id))
					keys.push({ key: storageKey });
				await tx.delete(q).where(eq(q.id, id));
				await appendAuditEvent(tx, {
					actor: createAuditActor("system"),
					action: "form.expire",
					subject: createAuditSubject("submission", id),
				});
			}
			return { keys, count: rows.length };
		});
		await remove(keys);
		return count;
	}
	return { list, decide, expire };
}
export type Decision = "release" | "discard";
