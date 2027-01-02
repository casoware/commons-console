// The open invoices with everything on them, for the receivables page and for the
// page of one home. Both show the same lines.

import { and, eq, inArray, isNull, type SQL, sql } from "drizzle-orm";
import { journalEntries, people } from "#/db/schema";
import { roll } from "../payments/collections.server";
import { lastReminder } from "../payments/model";
import type { Tx } from "./context.server";
import { isImportedLate, kindLabel, requireBilling } from "./model";
import { ownReceipt } from "./read.server";
import { allocations, receipts } from "./schema";

/** Received by hand and not part of a deposit yet. */
const notDeposited = and(
	isNull(receipts.depositId),
	isNull(receipts.reversalId),
	eq(receipts.imported, false),
	inArray(receipts.kind, ["check", "cash", "external"]),
);

export async function openInvoices(tx: Tx, view: SQL<boolean>, day: string) {
	const { list, bills } = await roll(tx, view, day);
	const standing = bills.filter((row) => row.entryId && !row.voidEntryId);
	const byId = new Map(standing.map((row) => [row.id, row]));
	const openIds = list.flatMap((row) => (row.remaining > 0 ? [row.id] : []));
	const held = await tx
		.select({
			id: receipts.id,
			kind: receipts.kind,
			on: receipts.receivedOn,
			cents: receipts.amount,
			credit: receipts.creditDelta,
			reference: receipts.reference,
			propertyId: receipts.propertyId,
			payerId: receipts.payerId,
			payer: people.name,
			waiting: sql<boolean>`(${notDeposited})`,
			// Not one that an imported payment shows already.
			own: ownReceipt,
			postedOn: journalEntries.accountingDate,
		})
		.from(receipts)
		.innerJoin(journalEntries, eq(journalEntries.id, receipts.entryId))
		.innerJoin(people, eq(people.id, receipts.payerId))
		.where(and(view, isNull(receipts.reversalId)))
		.orderBy(receipts.receivedOn, receipts.createdAt);
	const paid = openIds.length
		? await tx
				.select({
					invoiceId: allocations.invoiceId,
					receiptId: allocations.receiptId,
					cents: sql<number>`sum(${allocations.cents})`.mapWith(Number),
				})
				.from(allocations)
				.innerJoin(receipts, eq(receipts.id, allocations.receiptId))
				.where(
					and(
						view,
						isNull(receipts.reversalId),
						inArray(allocations.invoiceId, openIds),
					),
				)
				.groupBy(allocations.invoiceId, allocations.receiptId)
		: [];
	const receipt = new Map(held.map((row) => [row.id, row]));

	const open = list
		.filter((row) => row.remaining > 0)
		.map((row) => {
			const bill = byId.get(row.id);
			requireBilling(bill);
			const event = row.log.find((one) =>
				["waiver", "plan", "dispute", "release"].includes(one.kind),
			);
			return {
				id: row.id,
				propertyId: bill.propertyId,
				payerId: bill.payerId,
				number: row.number,
				what: bill.items.map((item) => item.description).join(", "),
				issued: row.issued,
				payer: bill.snapshot.recipient.name,
				email: bill.snapshot.recipient.email,
				cents: bill.billedCents,
				remaining: row.remaining,
				age: row.age,
				parts: row.parts,
				charges: bill.charges,
				onlyLate: isImportedLate(bill),
				next: row.next ?? null,
				excluded: row.excluded,
				// Why it is on hold, as it was written down.
				hold:
					event && event.kind === row.excluded
						? { on: event.day, reason: event.reason }
						: null,
				former: row.former,
				escalate: row.escalate,
				reminded: lastReminder(row.log),
				remindable: row.age > 0 && !row.excluded && row.reminderMode !== "none",
				payments: paid
					.filter((one) => one.invoiceId === row.id)
					.flatMap((one) => {
						const from = receipt.get(one.receiptId);
						return from
							? [
									{
										id: from.id,
										on: from.on,
										label: kindLabel(from.kind),
										reference: from.reference,
										cents: one.cents,
									},
								]
							: [];
					})
					.sort((a, b) => a.on.localeCompare(b.on)),
			};
		});
	return {
		list,
		standing,
		drafts: bills.filter((row) => !row.entryId).length,
		held,
		open,
	};
}
