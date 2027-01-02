import { and, desc, eq, inArray, isNull, sql } from "drizzle-orm";
import { db } from "#/db";
import {
	archiveRecords as archive,
	association,
	journalEntries,
	propertyRelationships as links,
	people,
} from "#/db/schema";
import { type Actor, can, under } from "#/features/access/access.server";
import { shownCharges } from "../payments/late.server";
import {
	authorize,
	balances,
	lockBilling,
	logChange,
	recipient,
	type Tx,
} from "./context.server";
import { type Change, requireBilling, total } from "./model";
import { homePayers, importedPayments, ownReceipt } from "./read.server";
import { invoices, receipts } from "./schema";

// Says who made imported payments. Nothing posts: the journal keeps the home
// and the person billed, which do not change with the payer.
export async function assignPayments(
	tx: Tx,
	actor: Actor,
	{ ids, personId }: Extract<Change, { action: "assign" }>,
) {
	actor = under(actor, "accounting.correct");
	const allowed = authorize(actor, "correct");
	await lockBilling(tx, allowed);
	const rows = await tx
		.select({
			id: archive.id,
			propertyId: archive.propertyId,
			day: archive.day,
			personId: archive.personId,
			receiptId: archive.receiptId,
		})
		.from(archive)
		.where(
			and(
				allowed,
				inArray(archive.id, ids),
				eq(archive.category, "payment"),
				isNull(archive.undoneAt),
			),
		)
		.orderBy(archive.id)
		.for("update");
	requireBilling(
		rows.length === ids.length,
		"A payment is no longer on record. Refresh and choose again.",
	);
	const holders = await tx
		.selectDistinct({
			propertyId: links.propertyId,
			personId: links.personId,
			role: links.role,
			startsOn: links.startsOn,
			endsOn: links.endsOn,
		})
		.from(links)
		.where(
			and(
				allowed,
				inArray(
					links.propertyId,
					rows.flatMap((r) => r.propertyId ?? []),
				),
				inArray(links.role, ["owner", "representative"]),
			),
		);
	const chosen = rows.flatMap((row) => {
		const here = holders.filter((h) => h.propertyId === row.propertyId);
		if (personId) {
			requireBilling(
				here.some((h) => h.personId === personId),
				"Choose a present or past owner of the home. Add the relationship in Properties first.",
			);
			return [{ row, payer: personId }];
		}
		// An owner whose start was not recorded may have owned the home that day.
		// That keeps a payment from being given to anybody without a person's
		// choice, and never proves who paid it.
		const possible = here.filter(
			(h) =>
				h.role === "owner" &&
				(!h.startsOn || h.startsOn <= row.day) &&
				(!h.endsOn || h.endsOn > row.day),
		);
		const [payer, ...others] = new Set(possible.map((h) => h.personId));
		const proven = possible.some((h) => h.startsOn);
		return !row.personId && payer && proven && !others.length
			? [{ row, payer }]
			: [];
	});
	requireBilling(
		chosen.length,
		"No selected payment has exactly one owner on its date. Choose the person for each.",
	);
	for (const { row, payer } of chosen) {
		const person = await recipient(tx, allowed, payer);
		await tx
			.update(archive)
			.set({ personId: person.id })
			.where(and(allowed, eq(archive.id, row.id)));
		if (row.receiptId)
			await tx
				.update(receipts)
				.set({ payerId: person.id, payer: person })
				.where(
					and(
						allowed,
						eq(receipts.id, row.receiptId),
						receipts.imported,
						eq(receipts.creditDelta, 0),
					),
				);
		await logChange(tx, actor, "archive_record", row.id, "assign", {
			personId: person.id,
			previous: row.personId,
		});
	}
	const left = rows.length - chosen.length;
	return left
		? `Payer recorded for ${chosen.length}. ${left} had no single owner on that date.`
		: "Payer recorded.";
}

// What one home owes and has paid, for people who may see the books. Null for
// everyone else, so that the property page shows nothing.
export async function propertyMoney(
	actor: Actor,
	propertyId: string,
	database: Pick<typeof db, "transaction"> = db,
) {
	const view = can(actor, "accounting.view");
	return database.transaction(
		async (tx) => {
			const [access] = await tx
				.select({
					correct: can(actor, "accounting.correct"),
					approve: can(actor, "accounting.approve"),
				})
				.from(association)
				.where(view);
			if (!access) return null;
			const standing = await balances(
				tx,
				sql<boolean>`${view} and ${invoices.propertyId}=${propertyId} and ${invoices.entryId} is not null and ${invoices.voidEntryId} is null`,
			);
			const bills = [...standing]
				.sort((a, b) => b.issueDate.localeCompare(a.issueDate))
				.map((row) => ({
					id: row.id,
					number: row.displayNumber,
					date: row.issueDate,
					payer: row.snapshot.recipient.name,
					total: row.billedCents,
					remaining: row.remaining,
					charges: row.charges,
				}));
			const held = await tx
				.select({
					id: receipts.id,
					date: receipts.receivedOn,
					amount: receipts.amount,
					credit: receipts.creditDelta,
					kind: receipts.kind,
					payer: people.name,
					reference: receipts.reference,
					own: ownReceipt,
					postedOn: journalEntries.accountingDate,
				})
				.from(receipts)
				.innerJoin(journalEntries, eq(journalEntries.id, receipts.entryId))
				.innerJoin(people, eq(people.id, receipts.payerId))
				.where(
					and(
						view,
						eq(receipts.propertyId, propertyId),
						isNull(receipts.reversalId),
					),
				)
				.orderBy(desc(receipts.receivedOn), receipts.id);
			return {
				access,
				bills,
				lateCharges: await shownCharges(tx, view, standing),
				owed: total(bills.map((row) => row.remaining)),
				credit: total(held.map((row) => row.credit)),
				receipts: held.filter((row) => row.own),
				imported: await importedPayments(
					tx,
					and(view, eq(archive.propertyId, propertyId)),
				),
				payers: await homePayers(
					tx,
					sql<boolean>`${view} and ${can(actor, "accounting.correct")} and ${links.propertyId}=${propertyId}`,
				),
			};
		},
		{ isolationLevel: "repeatable read", accessMode: "read only" },
	);
}
