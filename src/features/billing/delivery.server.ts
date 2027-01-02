import { randomUUID } from "node:crypto";
import {
	and,
	desc,
	eq,
	getTableColumns,
	inArray,
	isNull,
	type SQL,
	sql,
} from "drizzle-orm";
import { db } from "#/db";
import { journalEntries, people } from "#/db/schema";
import { env } from "#/env";
import { under } from "#/features/access/access-sql.server";
import { formatAmount } from "#/features/accounting/journal";
import { today } from "#/features/properties/access.server";
import { referenceFor } from "#/features/references/references.server";
import type { EmailMessage } from "#/integrations/email/email.server";
import { getApplicationEmail, neverTaken } from "#/lib/email.server";
import type { Poster as Actor } from "../accounting/poster.server";
import { type Item, withheld } from "../outbound/gate.server";
import { willHold } from "../outbound/model";
import { heldMail } from "../outbound/schema";
import { actorOf, pending } from "../payments/authorization.server";
import { mailName, sentBy } from "../site/name.server";
import {
	appliedTo,
	authorize,
	balances,
	lockBilling,
	logChange,
	paymentTotal,
	reachable,
	type Tx,
} from "./context.server";
import {
	BillingError,
	type Change,
	type Delivery,
	type DeliveryState,
	type Recipient,
	requireBilling,
	total,
} from "./model";
import { invoicePaper } from "./paper.server";
import { billingDeliveries, invoices, receipts } from "./schema";

type Content = {
	person: Recipient;
	propertyId: string | null;
	subject: string;
	body: string;
};

// The issued text never changes. A reminder, or an invoice with payments
// against it, states what is open now instead of asking for the full total.
async function invoiceContent(
	tx: Tx,
	allowed: SQL<boolean>,
	id: string,
	day: string,
	reminder: boolean,
): Promise<Content> {
	const [row] = await balances(tx, allowed, [id]);
	requireBilling(row?.issuedAt && !row.voidEntryId);
	const [held] = await tx
		.select({ processing: pending() })
		.from(invoices)
		.where(and(allowed, eq(invoices.id, id)));
	requireBilling(held);
	const { snapshot, displayNumber: number } = row;
	const open = row.parts.filter((part) => part.remaining > 0);
	const late = total(
		open.filter((part) => part.dueOn < day).map((part) => part.remaining),
	);
	const balance = [
		`Balance as of ${day} · ${formatAmount(row.remaining)} USD`,
		...(late ? [`Past due · ${formatAmount(late)}`] : []),
		...open.map(
			(part) =>
				`${part.late ? "Late charge of" : "Due"} ${part.dueOn} · ${formatAmount(part.remaining)}`,
		),
		[
			`Original total ${formatAmount(row.totalCents)}`,
			...(row.billedCents > row.totalCents
				? [`late charges ${formatAmount(row.billedCents - row.totalCents)}`]
				: []),
			`payments and credits ${formatAmount(row.billedCents - row.remaining)}`,
		].join(" · "),
		...(held.processing
			? [
					`Payment processing · ${formatAmount(held.processing)}. It stays in the balance until it clears. Do not pay it again.`,
				]
			: []),
	].join("\n");
	const common = { person: snapshot.recipient, propertyId: row.propertyId };
	if (reminder) {
		requireBilling(row.remaining, "This invoice has no open balance.");
		return {
			...common,
			subject: `Payment reminder · Invoice ${number}`,
			body: [
				`${snapshot.association} · Payment reminder`,
				[`Invoice ${number}`, `Issue date ${row.issueDate}`, snapshot.property]
					.filter(Boolean)
					.join(" · "),
				balance,
				`Remit payment\n${snapshot.remittance}\n${snapshot.policy.instructions}`,
			].join("\n\n"),
		};
	}
	const paper = invoicePaper(row, row.issuedAt);
	return {
		...common,
		subject: `Invoice ${number}`,
		body: [
			...(row.remaining !== row.totalCents ||
			row.billedCents !== row.totalCents ||
			held.processing
				? [balance, "The original invoice follows."]
				: []),
			paper.title,
			paper.reference,
			...paper.sections.map((section) => `${section.heading}\n${section.body}`),
		].join("\n\n"),
	};
}
async function receiptContent(
	tx: Tx,
	allowed: SQL<boolean>,
	id: string,
): Promise<Content> {
	const [row] = await tx
		.select({
			...getTableColumns(receipts),
			postedOn: journalEntries.accountingDate,
		})
		.from(receipts)
		.innerJoin(journalEntries, eq(journalEntries.id, receipts.entryId))
		.where(and(allowed, eq(receipts.id, id), isNull(receipts.reversalId)));
	requireBilling(row);
	return {
		person: row.payer,
		propertyId: row.propertyId,
		subject: "Payment receipt",
		body: [
			`Receipt ${await referenceFor(tx, row.id)}`,
			`Received ${row.receivedOn}${row.postedOn === row.receivedOn ? "" : `, posted ${row.postedOn}`} · ${await paymentTotal(tx, row.id, allowed)}`,
			`Reference ${row.reference}`,
			...(await appliedTo(tx, allowed, row.id)),
			`Unapplied ${formatAmount(Math.max(0, row.creditDelta))}`,
		].join("\n"),
	};
}

type Options = {
	reminder?: boolean;
	// Runs in the transaction that records the attempt. Returning false stops it.
	gate?: (tx: Tx) => Promise<boolean>;
	// "hold" records the attempt for the worker. "claim" sends a held attempt.
	queue?: "hold" | "claim";
};
async function prepare(
	tx: Tx,
	actor: Actor,
	input: Delivery,
	{ reminder = false, gate, queue }: Options = {},
): Promise<{ status: DeliveryState | "skipped"; message?: EmailMessage }> {
	actor = under(actor, "accounting.send");
	const allowed = authorize(actor, "send");
	const settings = await lockBilling(tx, allowed);
	const [existing] = await tx
		.select()
		.from(billingDeliveries)
		.where(and(allowed, eq(billingDeliveries.id, input.id)));
	const claimed = queue === "claim" && existing?.state === "queued";
	if (existing && !claimed) {
		requireBilling(
			existing.method === input.method &&
				(existing.invoiceId ?? existing.receiptId) === input.targetId,
		);
		return { status: existing.state };
	}
	if (gate && !(await gate(tx))) return { status: "skipped" };
	if (input.method === "email" && !claimed) {
		const [latest] = await tx
			.select({ state: billingDeliveries.state })
			.from(billingDeliveries)
			.where(
				and(
					allowed,
					eq(billingDeliveries.method, "email"),
					input.target === "invoice"
						? eq(billingDeliveries.invoiceId, input.targetId)
						: eq(billingDeliveries.receiptId, input.targetId),
				),
			)
			.orderBy(desc(billingDeliveries.createdAt))
			.limit(1);
		requireBilling(
			latest?.state !== "uncertain" || input.reviewed,
			"Check the prior uncertain send before resending.",
		);
		requireBilling(
			latest?.state !== "queued",
			"An email for this record is already waiting to be sent.",
		);
		// One at a time, also for automatic reminders. Releasing a pile of them
		// would send the same balance again and again.
		requireBilling(
			latest?.state !== "restricted",
			"An email for this record is held, because mail is limited. A superuser can release or discard it under Operations.",
		);
	}
	const { person, propertyId, subject, body } =
		input.target === "invoice"
			? await invoiceContent(
					tx,
					allowed,
					input.targetId,
					settings.today,
					reminder,
				)
			: await receiptContent(tx, allowed, input.targetId);
	const destination = input.method === "email" ? person.email : person.address;
	requireBilling(destination, "The issued record lacks this delivery address.");
	if (input.method === "postal")
		requireBilling(
			input.sentOn && input.sentOn <= settings.today,
			"Confirm the actual mailing date.",
		);
	const [current] = await tx
		.select({ id: people.id })
		.from(people)
		.where(
			and(
				allowed,
				eq(people.id, person.id),
				reachable(input.method, destination, propertyId),
			),
		);
	requireBilling(
		current,
		"Check current billing contacts, delivery consent and address.",
	);
	const state =
		input.method === "postal"
			? "recorded"
			: queue === "hold"
				? "queued"
				: "uncertain";
	const result = claimed
		? await tx
				.update(billingDeliveries)
				.set({ state })
				.where(
					and(
						allowed,
						eq(billingDeliveries.id, input.id),
						eq(billingDeliveries.state, "queued"),
					),
				)
		: await tx.execute(sql`insert into ${billingDeliveries} (id,invoice_id,receipt_id,method,destination,sent_on,state,actor_id,office_id)
 select ${input.id},${input.target === "invoice" ? input.targetId : null},${input.target === "receipt" ? input.targetId : null},${input.method},${destination},${input.sentOn ?? null},${state},${actor.userId},${actor.officeId ?? null}
 where ${allowed}`);
	requireBilling(result.rowCount);
	if (!claimed)
		await logChange(tx, actor, "delivery", input.id, input.method, {
			targetId: input.targetId,
		});
	const name = await mailName(tx);
	return {
		status: state,
		message:
			state === "uncertain"
				? {
						subject: `${subject} · ${name}`,
						text: [
							body,
							`Approved residents can check their current balance at ${new URL("/app/resident#billing", env.APP_BASE_URL)}`,
							sentBy(
								name,
								`you are the billing contact on this ${input.target}`,
							),
						].join("\n\n"),
						to: [{ address: destination }],
					}
				: undefined,
	};
}

type Send = (message: EmailMessage, item: Item) => Promise<{ outcome: string }>;
const smtp: Send = (message, item) =>
	getApplicationEmail().sendEmail(message, item);

// The attempt is durable before SMTP. No network retry follows a timeout or a
// process exit after acceptance. A human must review an uncertain attempt.
export async function deliver(
	actor: Actor,
	input: Delivery,
	{
		send = smtp,
		database = db,
		...options
	}: Options & { send?: Send; database?: typeof db } = {},
) {
	const attempt = await database.transaction((tx) =>
		prepare(tx, actor, input, options),
	);
	if (!attempt.message) return attempt.status;
	let status: "accepted" | "rejected" | "uncertain" = "uncertain";
	try {
		const result = await send(attempt.message, {
			kind: options.reminder
				? "billing.reminder"
				: input.target === "invoice"
					? "billing.invoice"
					: "billing.receipt",
			ref: input.id,
			database,
		});
		if (result.outcome === "held") {
			await database
				.update(billingDeliveries)
				.set({ state: "restricted" })
				.where(eq(billingDeliveries.id, input.id));
			return "restricted";
		}
		if (result.outcome === "accepted" || result.outcome === "rejected")
			status = result.outcome;
	} catch (error) {
		if (!neverTaken(error)) return status;
		status = "rejected";
	}
	const [completed] = await database
		.update(billingDeliveries)
		.set({ state: status, sentOn: status === "accepted" ? today : null })
		.where(and(authorize(actor, "send"), eq(billingDeliveries.id, input.id)))
		.returning({ id: billingDeliveries.id });
	return completed ? status : "uncertain";
}

// Issued invoices with an open balance and no delivery so far. A failed email
// does not count as a delivery. Anything queued or uncertain does.
export function undelivered(tx: Tx, allowed: SQL<boolean>, ids?: string[]) {
	const emailable = reachable(
		"email",
		sql`${invoices.snapshot}#>>'{recipient,email}'`,
		invoices.propertyId,
	);
	return tx
		.select({
			id: invoices.id,
			runId: invoices.runId,
			method: sql<
				Delivery["method"]
			>`case when ${invoices.snapshot}->>'delivery'<>'postal' and ${emailable} then 'email' else 'postal' end`,
			withheld: withheld(sql`${invoices.snapshot}#>>'{recipient,email}'`),
			emailable,
			mailable: reachable(
				"postal",
				sql`${invoices.snapshot}#>>'{recipient,address}'`,
				invoices.propertyId,
			),
		})
		.from(invoices)
		.innerJoin(people, eq(people.id, invoices.payerId))
		.where(
			and(
				allowed,
				ids ? inArray(invoices.id, ids) : undefined,
				sql`${invoices.entryId} is not null and ${invoices.voidEntryId} is null and not ${invoices.imported}`,
				sql`not exists(select 1 from ${billingDeliveries} where ${billingDeliveries.invoiceId}=${invoices.id} and ${billingDeliveries.state}<>'rejected')`,
				sql`${invoices.totalCents}+(select coalesce(sum(c.cents),0) from invoice_charge c where c.removal_id is null and c.invoice_id=${invoices.id})>(select coalesce(sum(a.cents),0) from receipt_allocation a join billing_receipt r on r.id=a.receipt_id where r.reversal_id is null and a.invoice_id=${invoices.id})`,
			),
		)
		.orderBy(invoices.number);
}

export type Enqueue = (tx: Tx, id: string) => Promise<unknown>;
const enqueue: Enqueue = async (tx, id) => {
	const { sendJobInTransaction } = await import(
		"#/integrations/jobs/client.server"
	);
	return sendJobInTransaction(tx, "billing.send", { id });
};

// The billing lock covers both the check and the new records, so a second
// request finds nothing left to send.
export async function sendInvoices(
	tx: Tx,
	actor: Actor,
	input: Extract<Change, { action: "send" }>,
	queue = enqueue,
) {
	actor = under(actor, "accounting.send");
	const allowed = authorize(actor, "send");
	await lockBilling(tx, allowed);
	const open = await undelivered(tx, allowed, input.ids);
	const chosen = open.filter(
		(row) =>
			row.method === input.method && (row.method === "email" || row.mailable),
	);
	const held =
		input.method === "email" ? chosen.filter((row) => row.withheld).length : 0;
	for (const row of chosen) {
		const id = randomUUID();
		await prepare(
			tx,
			actor,
			{
				id,
				target: "invoice",
				targetId: row.id,
				method: input.method,
				sentOn: input.sentOn,
				reviewed: false,
			},
			{ queue: "hold" },
		);
		if (input.method === "email") await queue(tx, id);
	}
	const rest = open.length - chosen.length;
	return [
		input.method === "email"
			? `${chosen.length} waiting to send by email`
			: `${chosen.length} recorded as mailed`,
		...(held ? [willHold(held)] : []),
		...(rest
			? [
					input.method === "email"
						? `${rest} need paper delivery`
						: `${rest} not recorded`,
				]
			: []),
		...(open.length < input.ids.length
			? [`${input.ids.length - open.length} already sent, paid or void`]
			: []),
	].join(" · ");
}

// Claiming the held record happens once, so repeated jobs send one message.
export async function sendQueued(id: string, send = smtp, database = db) {
	const [row] = await database
		.select()
		.from(billingDeliveries)
		.where(
			and(eq(billingDeliveries.id, id), eq(billingDeliveries.state, "queued")),
		);
	const targetId = row?.invoiceId ?? row?.receiptId;
	if (!targetId) return;
	// A released reminder goes out as a reminder.
	const [reminder] = await database
		.select({ id: heldMail.id })
		.from(heldMail)
		.where(and(eq(heldMail.ref, id), eq(heldMail.kind, "billing.reminder")))
		.limit(1);
	try {
		return await deliver(
			actorOf(row),
			{
				id,
				target: row.invoiceId ? "invoice" : "receipt",
				targetId,
				method: "email",
				reviewed: false,
			},
			{ send, database, queue: "claim", reminder: !!reminder },
		);
	} catch (error) {
		// Authority, contact details or the invoice changed while it waited.
		if (!(error instanceof BillingError)) throw error;
		await database
			.update(billingDeliveries)
			.set({ state: "rejected" })
			.where(
				and(
					eq(billingDeliveries.id, id),
					eq(billingDeliveries.state, "queued"),
				),
			);
		return "rejected" as const;
	}
}

// Picks up held emails whose job was lost.
export async function sendOverdueQueue() {
	const rows = await db
		.select({ id: billingDeliveries.id })
		.from(billingDeliveries)
		.where(
			and(
				eq(billingDeliveries.state, "queued"),
				sql`${billingDeliveries.createdAt}<now()-interval '30 minutes'`,
			),
		)
		.limit(50);
	for (const row of rows) await sendQueued(row.id).catch(() => undefined);
}
