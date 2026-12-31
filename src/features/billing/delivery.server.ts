import { and, eq, isNull, sql } from "drizzle-orm";
import { db } from "#/db";
import { contactIssues, people, propertyRelationships } from "#/db/schema";
import { env } from "#/env";
import { formatAmount } from "#/features/accounting/journal";
import { currentLink, today } from "#/features/properties/access.server";
import type { EmailMessage } from "#/integrations/email/email.server";
import { getApplicationEmail } from "#/lib/email.server";
import type { Poster as Actor } from "../accounting/poster.server";
import {
	authorize,
	emailConsent,
	lockBilling,
	logChange,
	numberOf,
	paymentTotal,
	type Tx,
} from "./context.server";
import { type Delivery, type Recipient, requireBilling } from "./model";
import { invoicePaper } from "./paper.server";
import { billingDeliveries, invoices, receipts } from "./schema";

async function prepare(tx: Tx, actor: Actor, input: Delivery) {
	const allowed = authorize(actor, "send");
	const settings = await lockBilling(tx, allowed);
	const target =
		input.target === "invoice"
			? eq(billingDeliveries.invoiceId, input.targetId)
			: eq(billingDeliveries.receiptId, input.targetId);
	const [existing] = await tx
		.select()
		.from(billingDeliveries)
		.where(and(allowed, eq(billingDeliveries.id, input.id)));
	if (existing) {
		requireBilling(
			existing.method === input.method &&
				(existing.invoiceId ?? existing.receiptId) === input.targetId,
		);
		return { status: existing.state };
	}
	const [uncertain] = await tx
		.select()
		.from(billingDeliveries)
		.where(and(allowed, target, eq(billingDeliveries.state, "uncertain")))
		.limit(1);
	requireBilling(
		input.method !== "email" || !uncertain || input.reviewed,
		"Check the prior uncertain send before resending.",
	);
	let person: Recipient,
		subject: string,
		body: string,
		propertyId: string | null;
	if (input.target === "invoice") {
		const [row] = await tx
			.select()
			.from(invoices)
			.where(
				and(
					allowed,
					eq(invoices.id, input.targetId),
					isNull(invoices.voidEntryId),
				),
			);
		requireBilling(row?.issuedAt);
		person = row.snapshot.recipient;
		propertyId = row.propertyId;
		subject = `Invoice ${numberOf(row)}`;
		const paper = invoicePaper(row, row.issuedAt);
		body = [
			paper.title,
			paper.reference,
			...paper.sections.map((section) => `${section.heading}\n${section.body}`),
		].join("\n\n");
	} else {
		const [row] = await tx
			.select()
			.from(receipts)
			.where(
				and(
					allowed,
					eq(receipts.id, input.targetId),
					isNull(receipts.reversalId),
				),
			);
		requireBilling(row);
		person = row.payer;
		propertyId = row.propertyId;
		subject = "Payment receipt";
		body = `Receipt ${row.id}\nReceived ${row.receivedOn} · ${await paymentTotal(tx, row.id, allowed)}\nReference ${row.reference}\nUnapplied ${formatAmount(Math.max(0, row.creditDelta))}`;
	}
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
				input.method === "email"
					? and(eq(people.email, destination), emailConsent())
					: and(
							eq(people.mailingAddress, destination),
							sql`not exists(select 1 from ${contactIssues} where ${contactIssues.personId}=${people.id} and ${contactIssues.channel}='postal' and ${contactIssues.resolvedAt} is null)`,
						),
				propertyId
					? sql`exists(select 1 from ${propertyRelationships} where ${propertyRelationships.personId}=${people.id} and ${propertyRelationships.propertyId}=${propertyId} and ${currentLink})`
					: undefined,
			),
		);
	requireBilling(
		current,
		"Check current billing contacts, delivery consent and address.",
	);
	const state = input.method === "postal" ? "recorded" : "uncertain";
	const result =
		await tx.execute(sql`insert into ${billingDeliveries} (id,invoice_id,receipt_id,method,destination,sent_on,state,actor_id,office_id)
 select ${input.id},${input.target === "invoice" ? input.targetId : null},${input.target === "receipt" ? input.targetId : null},${input.method},${destination},${input.sentOn ?? null},${state},${actor.userId},${actor.officeId ?? null}
 where ${allowed}`);
	requireBilling(result.rowCount);
	await logChange(tx, actor, "delivery", input.id, input.method, {
		targetId: input.targetId,
	});
	return {
		status: state,
		message:
			input.method === "email"
				? {
						subject,
						text: `${body}\n\nApproved residents can check their current balance at ${new URL("/app/resident#billing", env.APP_BASE_URL)}`,
						to: [{ address: destination }],
					}
				: undefined,
	};
}

// The attempt is durable before SMTP. No network retry follows a timeout or a
// process exit after acceptance. A human must review an uncertain attempt.
export async function deliver(
	actor: Actor,
	input: Delivery,
	send: (message: EmailMessage) => Promise<{ outcome: string }> = (message) =>
		getApplicationEmail().sendEmail(message),
) {
	const attempt = await db.transaction((tx) => prepare(tx, actor, input));
	if (!attempt.message) return attempt.status;
	let status: "accepted" | "rejected" | "uncertain" = "uncertain";
	try {
		const result = await send(attempt.message);
		if (result.outcome === "accepted" || result.outcome === "rejected")
			status = result.outcome;
	} catch {
		return status;
	}
	const [completed] = await db
		.update(billingDeliveries)
		.set({ state: status, sentOn: today })
		.where(and(authorize(actor, "send"), eq(billingDeliveries.id, input.id)))
		.returning({ id: billingDeliveries.id });
	return completed ? status : "uncertain";
}
