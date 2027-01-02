import { randomUUID } from "node:crypto";
import { and, eq, type SQL, sql } from "drizzle-orm";
import { invoices, propertyRelationships as owners, people } from "#/db/schema";
import { PublicError } from "#/lib/public-error";
import type { Actor } from "../access/access-sql.server";
import type { Tx } from "../billing/context.server";
import { createDraft, issueInvoice } from "../billing/invoices.server";
import { draftSchema } from "../billing/model";
import { publications as p } from "../site/schema";
import { type Fee, quote } from "./fee";
import type { Processing } from "./processing";
import { submissionInvoices as links, submissions as s } from "./schema";

export function check(value: unknown): asserts value {
	if (!value)
		throw new PublicError(
			"Check request, current access and configured settings.",
		);
}
// These expressions are always correlated to an authorized submission.
// A reversal changes the balance without ever changing the review decision. A
// late charge on the invoice is no part of the fee.
const paid = sql`coalesce((select sum(a.cents) from receipt_allocation a join billing_receipt r on a.receipt_id=r.id where r.reversal_id is null and a.invoice_id=i.id and a.position<jsonb_array_length(i.installments)),0)`;
export const settled = sql<boolean>`exists(select 1 from submission_invoice f join invoice i on f.invoice_id=i.id where f.submission_id=${s.id} and i.entry_id is not null and i.void_entry_id is null and ${paid}=i.total_cents)`;
export const mayApprove = sql<boolean>`(not exists(select 1 from ${p} where ${p.id}=${s.revisionId} and ${p.fee}->>'unlock' in ('approve','both')) or ${settled})`;
export const mayRelease = sql<boolean>`(not exists(select 1 from ${p} where ${p.id}=${s.revisionId} and ${p.fee}->>'unlock' in ('delivery','both')) or ${settled})`;
export const feeState = sql<
	string | null
>`(select case when i.void_entry_id is not null then 'Voided' when ${paid}=i.total_cents then 'Settled' when ${paid}>0 then 'Partial' else 'Unpaid' end from submission_invoice f join invoice i on f.invoice_id=i.id where f.submission_id=${s.id})`;
export async function invoiceFee(
	tx: Tx,
	a: Actor,
	allowed: SQL<boolean>,
	request: typeof s.$inferSelect,
	fee: Fee,
	closing: boolean,
	input: Extract<Processing, { kind: "issue" }>,
) {
	const [existing] = await tx
		.select({ id: invoices.id })
		.from(links)
		.innerJoin(invoices, eq(invoices.id, links.invoiceId))
		.where(and(allowed, eq(links.submissionId, request.id)));
	if (existing) return existing.id;
	const amount = quote(fee, request.answers);
	check(amount);
	const { payerId, propertyId, accountId, fundId, issue, due } = input;
	if (fee.payer === "owner") {
		check(propertyId);
		const [owner] = await tx
			.select({ id: owners.id })
			.from(owners)
			.where(
				and(
					allowed,
					eq(owners.personId, payerId),
					eq(owners.propertyId, propertyId),
					eq(owners.role, "owner"),
					sql`${owners.startsOn}<=${issue}::date and (${owners.endsOn} is null or ${owners.endsOn}>${issue}::date)`,
				),
			)
			.for("share");
		check(owner);
	} else if (fee.payer === "requester" && request.receiptEmail) {
		// Only a closing that the board recorded has no address. Its verified payer
		// is the one to bill, as the caller has checked.
		const [requester] = await tx
			.select({ id: people.id })
			.from(people)
			.where(
				and(
					allowed,
					eq(people.id, payerId),
					sql`lower(${people.email})=lower(${request.receiptEmail})`,
				),
			)
			.for("share");
		check(requester);
	}
	check(fee.due === "issue" || due);
	const draft = draftSchema.parse({
		payerId,
		propertyId: fee.payer === "owner" ? propertyId : undefined,
		fundId,
		issueDate: issue,
		dueDates: [fee.due === "issue" ? issue : due],
		items: [
			{
				kind: closing ? "closing" : "form",
				description: closing ? "Closing statement" : "Form submission",
				unitCents: fee.rate,
				quantity: amount.units * 1000,
				accountId,
			},
		],
	});
	const row = await createDraft(tx, a, randomUUID(), draft);
	check(row.totalCents === amount.total);
	await issueInvoice(tx, a, row.id);
	await tx
		.insert(links)
		.values({ submissionId: request.id, invoiceId: row.id });
	return row.id;
}
