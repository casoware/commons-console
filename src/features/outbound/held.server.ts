import { and, asc, desc, eq, inArray, sql } from "drizzle-orm";
import type { z } from "zod";
import {
	billingDeliveries,
	cycleItems,
	formAlerts,
	formNotices,
	mailAttempts,
	mailMessages,
	mandateNotices,
	noticeDeliveries,
} from "#/db/schema";
import {
	appendAuditEvent,
	createAuditActor,
	createAuditSubject,
} from "#/integrations/audit-log/audit.server";
import type { JobName, JobPayload } from "#/integrations/jobs/registry";
import { type Actor, can } from "../access/access-sql.server";
import {
	currentPerson,
	type Database,
	today,
} from "../properties/access.server";
import { heldAction, heldPage, heldQuery, neverSent } from "./model";
import { heldMail as held } from "./schema";

export type Tx = Parameters<Parameters<Database["transaction"]>[0]>[0];
type Row = typeof held.$inferSelect;
export type Queue = <Name extends JobName>(
	tx: Tx,
	name: Name,
	payload: JobPayload<Name>,
) => Promise<unknown>;
const enqueue: Queue = async (tx, name, payload) => {
	const { sendJobInTransaction } = await import(
		"#/integrations/jobs/client.server"
	);
	return sendJobInTransaction(tx, name, payload);
};
export const administers = (a: Actor) => can(a, "access.manage");

export async function listHeld(
	database: Database,
	a: Actor,
	raw: z.input<typeof heldQuery>,
) {
	const { kind, q } = heldQuery.parse(raw);
	const open = and(administers(a), eq(held.state, "held"));
	const matching = and(
		open,
		kind ? eq(held.kind, kind) : undefined,
		q
			? sql`position(lower(${q}) in lower(concat_ws(' ',${held.subject},array_to_string(${held.recipients},' '))))>0`
			: undefined,
	);
	const count = sql<number>`count(*)::int`;
	const [total] = await database
		.select({ count, allowed: administers(a) })
		.from(held)
		.where(matching);
	return {
		allowed: !!total.allowed,
		matching: total.count,
		kinds: await database
			.select({ kind: held.kind, count })
			.from(held)
			.where(open)
			.groupBy(held.kind)
			.orderBy(asc(held.kind)),
		rows: await database
			.select({
				id: held.id,
				kind: held.kind,
				recipients: held.recipients,
				blocked: held.blocked,
				subject: held.subject,
				attempts: held.attempts,
				createdAt: held.createdAt,
				updatedAt: held.updatedAt,
			})
			.from(held)
			.where(matching)
			.orderBy(desc(held.updatedAt), desc(held.id))
			.limit(heldPage),
	};
}

// An invitation has no delivery record, so look at what it invites to.
const invited = (address: string) =>
	sql<boolean>`exists(select 1 from "user" u where lower(u.email)=${address} and (
 exists(select 1 from home_invitation i join property_relationship r on r.id=i.relationship_id where i.user_id=u.id and i.revoked_at is null and i.claimed_at is null and i.expires_on>${today} and ${currentPerson(sql`r.person_id`)})
 or (not u.email_verified and (
 exists(select 1 from office_term t where t.user_id=u.id and t.revoked_at is null and (t.ends_at is null or t.ends_at>statement_timestamp()))
 or exists(select 1 from access_grant g where g.user_id=u.id and g.revoked_at is null and (g.ends_at is null or g.ends_at>statement_timestamp()))))))`;

// Hands the message back to its own feature, which checks the sender's rights,
// the recipient and the record again, exactly as for a first delivery. False
// when the record no longer waits for this message.
async function resume(tx: Tx, { kind, ref, sealed }: Row, queue: Queue) {
	switch (kind) {
		case "billing.invoice":
		case "billing.receipt":
		case "billing.reminder": {
			const rows = await tx
				.update(billingDeliveries)
				.set({ state: "queued" })
				.where(
					and(
						eq(billingDeliveries.id, ref),
						eq(billingDeliveries.state, "restricted"),
					),
				)
				.returning({ id: billingDeliveries.id });
			if (rows.length) await queue(tx, "billing.send", { id: ref });
			return !!rows.length;
		}
		case "billing.cycle": {
			const rows = await tx
				.update(cycleItems)
				.set({ state: "queued" })
				.where(and(eq(cycleItems.id, ref), eq(cycleItems.state, "restricted")))
				.returning({ id: cycleItems.id });
			if (rows.length) await queue(tx, "billing.send", { id: ref });
			return !!rows.length;
		}
		case "announcement": {
			// The announcement queue is read every minute.
			const rows = await tx
				.update(noticeDeliveries)
				.set({
					status: "queued",
					reason: "Released by an administrator",
					updatedAt: new Date(),
				})
				.where(
					and(
						eq(noticeDeliveries.id, ref),
						eq(noticeDeliveries.status, "restricted"),
					),
				)
				.returning({ id: noticeDeliveries.id });
			return !!rows.length;
		}
		case "mailbox": {
			const [attempt] = await tx
				.update(mailAttempts)
				.set({ outcome: "queued", changedAt: new Date() })
				.where(
					and(eq(mailAttempts.id, ref), eq(mailAttempts.outcome, "restricted")),
				)
				.returning({ messageId: mailAttempts.messageId });
			if (!attempt) return false;
			// A message that arrived or left since then still stops this one.
			const rows = await tx
				.update(mailMessages)
				.set({ status: "queued" })
				.where(
					and(
						eq(mailMessages.id, attempt.messageId),
						eq(mailMessages.status, "restricted"),
					),
				)
				.returning({ id: mailMessages.id });
			if (rows.length) await queue(tx, "mail.deliver", { attemptId: ref });
			return !!rows.length;
		}
		case "form.receipt": {
			const rows = await tx
				.update(formNotices)
				.set({ state: "pending" })
				.where(
					and(eq(formNotices.id, ref), eq(formNotices.state, "restricted")),
				)
				.returning({ id: formNotices.id });
			if (rows.length) await queue(tx, "forms.notify", { id: ref });
			return !!rows.length;
		}
		case "form.review": {
			const rows = await tx
				.update(formAlerts)
				.set({ state: "pending" })
				.where(and(eq(formAlerts.id, ref), eq(formAlerts.state, "restricted")))
				.returning({ id: formAlerts.id });
			if (rows.length)
				await queue(tx, "forms.notify", { id: ref, reviewer: true });
			return !!rows.length;
		}
		case "account.invitation": {
			const [row] = await tx
				.select({ current: invited(ref) })
				.from(sql`(values(1)) as invitation`);
			if (!sealed || !row.current) return false;
			await queue(tx, "account.email", { sealed });
			return true;
		}
		case "notification":
			await queue(tx, "notifications.deliver", {
				notificationId: ref,
				channel: "email",
			});
			return true;
		default:
			return false;
	}
}
// The record says that the message was not sent, so its feature can offer to
// send it again.
async function drop(tx: Tx, { kind, ref }: Row) {
	switch (kind) {
		case "billing.invoice":
		case "billing.receipt":
		case "billing.reminder":
			await tx
				.update(billingDeliveries)
				.set({ state: "rejected" })
				.where(
					and(
						eq(billingDeliveries.id, ref),
						eq(billingDeliveries.state, "restricted"),
					),
				);
			return;
		case "billing.cycle":
			await tx
				.update(cycleItems)
				.set({ state: "rejected" })
				.where(and(eq(cycleItems.id, ref), eq(cycleItems.state, "restricted")));
			return;
		case "billing.payment":
			await tx
				.update(mandateNotices)
				.set({ state: "discarded" })
				.where(
					and(
						eq(mandateNotices.id, ref),
						eq(mandateNotices.state, "restricted"),
					),
				);
			return;
		case "announcement":
			await tx
				.update(noticeDeliveries)
				.set({
					status: "skipped",
					reason: "Discarded while mail was limited",
					updatedAt: new Date(),
				})
				.where(
					and(
						eq(noticeDeliveries.id, ref),
						eq(noticeDeliveries.status, "restricted"),
					),
				);
			return;
		case "mailbox": {
			const [attempt] = await tx
				.update(mailAttempts)
				.set({ outcome: "cancelled", changedAt: new Date() })
				.where(
					and(eq(mailAttempts.id, ref), eq(mailAttempts.outcome, "restricted")),
				)
				.returning({ messageId: mailAttempts.messageId });
			if (attempt)
				await tx
					.update(mailMessages)
					.set({ status: "cancelled" })
					.where(
						and(
							eq(mailMessages.id, attempt.messageId),
							eq(mailMessages.status, "restricted"),
						),
					);
			return;
		}
		case "form.receipt":
			await tx
				.update(formNotices)
				.set({ state: "discarded" })
				.where(
					and(eq(formNotices.id, ref), eq(formNotices.state, "restricted")),
				);
			return;
		case "form.review":
			await tx
				.update(formAlerts)
				.set({ state: "discarded" })
				.where(and(eq(formAlerts.id, ref), eq(formAlerts.state, "restricted")));
	}
}

export async function changeHeld(
	database: Database,
	a: Actor,
	raw: unknown,
	queue = enqueue,
) {
	const { action, ids } = heldAction.parse(raw);
	return database.transaction(async (tx) => {
		const rows = await tx
			.select()
			.from(held)
			.where(and(administers(a), eq(held.state, "held"), inArray(held.id, ids)))
			.orderBy(asc(held.createdAt), asc(held.id))
			.for("update");
		let done = 0;
		for (const row of rows) {
			if (action === "discard") await drop(tx, row);
			else if (neverSent(row.kind) || !(await resume(tx, row, queue))) continue;
			await tx
				.update(held)
				.set({
					state: action === "discard" ? "discarded" : "released",
					sealed: null,
					resolvedBy: a.userId,
					updatedAt: new Date(),
				})
				.where(eq(held.id, row.id));
			await appendAuditEvent(tx, {
				actor: createAuditActor("user", a.userId),
				action: `mail.held.${action}`,
				subject: createAuditSubject("held_mail", row.id),
				metadata: {
					officeId: a.officeId ?? null,
					kind: row.kind,
					recipients: row.recipients.length,
				},
			});
			done++;
		}
		return { done, left: ids.length - done };
	});
}
