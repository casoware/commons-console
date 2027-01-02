import {
	and,
	asc,
	eq,
	gt,
	inArray,
	isNotNull,
	isNull,
	notInArray,
	or,
	sql,
} from "drizzle-orm";
import {
	accessGrants,
	allocations,
	archiveRecords as archive,
	assessments,
	association,
	contactChoices,
	deliveryContacts,
	entityFilings,
	instrumentLinks,
	instruments,
	invoices,
	journalEntries,
	ledgerAccounts,
	ownershipNames,
	parcels,
	people,
	personMerges,
	properties,
	propertyRelationships,
	receipts,
	migrationRuns as runs,
	titleDecisionLinks,
	titleDecisions,
	titleSources,
	titleTransfers,
	vendors,
} from "#/db/schema";
import type { Actor } from "../access/access-sql.server";
import {
	releaseAutomatic,
	reliedOpening,
} from "../accounting/corrections.server";
import { reverseEntry } from "../accounting/journal.server";
import type { Tx } from "../billing/context.server";
import { voidInvoice } from "../billing/invoices.server";
import { reverseReceipt } from "../billing/settlement.server";
import { permission } from "./batch.server";
import { audit, check, MigrationError } from "./files.server";
import { declared } from "./opening.server";
import { retie } from "./payments.server";

const posted = ["archive_record", "invoice", "billing_receipt", "journal_line"];
const uses: Record<string, string> = {
	home_invitation: "an invitation to a resident",
	property_record: "a note or evidence in Properties",
	property_relationship: "another relationship",
	delivery_contact: "a billing contact",
	contact_choice: "a contact preference",
	contact_correction: "a contact correction",
	contact_issue: "a returned message",
	correspondence: "linked correspondence",
	title_change: "a transfer of ownership",
	title_participant: "a transfer of ownership",
	posting_mapping: "a posting rule",
	bank_account: "a bank account",
	budget_revision: "a budget",
	payable: "a vendor bill",
	vendor_record: "a vendor record",
	vendor_private: "vendor details",
	parcel: "a parcel number",
	title_transfer: "a recorded transfer",
	title_decision: "a roster change from a deed",
	title_decision_link: "a roster change from a deed",
	recorded_instrument: "a recorded document",
	recorded_instrument_link: "a recorded document that refers to it",
	ownership_name: "an answer about a name",
	matter_subject: "a matter",
	person_merge: "a merge of two records of one person",
};
// The database knows every reference to a record, including those of features
// written later. A delete it refuses means that something depends on the batch.
async function unused<T>(work: () => Promise<T>) {
	try {
		return await work();
	} catch (error) {
		const cause = error instanceof Error ? (error.cause ?? error) : error;
		const { code, table } = cause as { code?: string; table?: string };
		if (code !== "23503") throw error;
		throw new MigrationError(
			posted.includes(table ?? "")
				? "Posted records name a home, person or account from this batch. Posted history stays, even when reversed, so this batch stays too. Correct single records where they are kept."
				: `Something else now uses a record from this batch: ${uses[table ?? ""] ?? "a later record"}. Remove that first.`,
		);
	}
}

export async function undo(
	tx: Tx,
	a: Actor,
	{ id, reason }: { id: string; reason: string },
	allowed = permission(a, []),
) {
	const [run] = await tx
		.select()
		.from(runs)
		.where(and(allowed, eq(runs.id, id)))
		.for("update");
	check(run);
	if (run.undoneAt) return;
	const [latest] = await tx
		.select({ id: runs.id })
		.from(runs)
		.where(and(allowed, isNull(runs.undoneAt)))
		.orderBy(sql`${runs.createdAt} desc`)
		.limit(1);
	check(latest.id === id, "Undo the later batches first.");
	const { created } = run;
	check(
		created,
		"An earlier version applied this batch and did not record what it added. Correct its records one by one.",
	);
	const opening = await declared(tx, allowed);
	check(
		!run.financial || !opening,
		"The opening is declared complete, so its postings stay. Correct single records in Billing or Accounting.",
	);
	const rows = await tx
		.select()
		.from(archive)
		.where(and(allowed, eq(archive.runId, id)))
		.orderBy(asc(archive.row));
	check(
		rows.every((r) => !r.resolvedAt),
		"A request from this batch is already resolved.",
	);
	const gate = permission(a, [
		...(rows.some((r) => r.entryId)
			? ["accounting.view", "accounting.correct"]
			: []),
		...(created.homes.length ||
		created.people.length ||
		created.links.length ||
		!["roster", "records", "fees", "accounts"].includes(run.options.plan.type)
			? ["properties.correct"]
			: []),
		...(created.vendors.length ? ["vendors.view", "vendors.correct"] : []),
		...(created.accounts.length
			? ["accounting.view", "accounting.correct"]
			: []),
	]);
	const [grant] = await tx
		.select({ ok: association.singleton })
		.from(association)
		.where(gate)
		.for("update");
	check(grant, "Undo needs the right to correct the records of this batch.");

	const ids = rows.flatMap((r) => (r.entryId ? [r.entryId] : []));
	let reversed = 0;
	if (ids.length) {
		// A query on one table writes its columns without the table, and inside
		// these subqueries a bare id would be that of the inner table.
		const entryId = sql.raw("journal_entry.id");
		const entries = await tx
			.select({
				id: journalEntries.id,
				day: journalEntries.accountingDate,
				open: sql<boolean>`exists(select 1 from fiscal_period p where p.id=journal_entry.period_id and not p.locked) and not exists(select 1 from financial_close c where c.reopened_at is null and journal_entry.accounting_date between c.starts_on and c.ends_on)`,
				reversed: sql<boolean>`exists(select 1 from journal_entry r where r.reversal_of=${entryId})`,
				bank: sql<boolean>`exists(select 1 from journal_line l where l.entry_id=${entryId} and (
 exists(select 1 from bank_match m where m.line_id=l.id and m.released_at is null and m.automatic is null)
 or (select c.cleared_on from clearance_event c where c.line_id=l.id order by c.revision desc limit 1) is not null))`,
				relied: reliedOpening(entryId),
			})
			.from(journalEntries)
			.where(and(gate, inArray(journalEntries.id, ids)));
		const byId = new Map(entries.map((r) => [r.id, r]));
		check(
			entries.every((r) => r.open),
			"The accounting period of this batch is closed. Reopen it first.",
		);
		check(
			entries.every((r) => !r.bank),
			"An entry of this batch is matched to the bank or settled. Release the match, or reopen the reconciliation, first.",
		);
		check(
			entries.every((r) => !r.relied),
			"A completed reconciliation starts from a balance of this batch. Reopen that reconciliation first.",
		);
		const bills = rows.flatMap((r) => (r.invoiceId ? [r.invoiceId] : []));
		const [late] = await tx
			.select({ id: invoices.id })
			.from(invoices)
			.where(
				and(
					gate,
					inArray(invoices.id, bills),
					sql`(${invoices.lateFrom} is not null or exists(select 1 from invoice_charge c where c.carried_from=invoice.id))`,
				),
			)
			.limit(1);
		check(
			!late,
			"Balances of this batch came under the late charge rule since. This batch stays. Correct single invoices in Billing.",
		);
		const [paid] = await tx
			.select({ id: allocations.invoiceId })
			.from(allocations)
			.innerJoin(receipts, eq(receipts.id, allocations.receiptId))
			.where(
				and(
					gate,
					isNull(receipts.reversalId),
					inArray(allocations.invoiceId, bills),
				),
			)
			.limit(1);
		check(
			!paid,
			"A payment is applied to an invoice of this batch. Reverse that payment first.",
		);
		const held = rows.flatMap((r) => (r.receiptId ? [r.receiptId] : []));
		const [spent] = await tx
			.select({ id: receipts.id })
			.from(receipts)
			.where(
				and(
					gate,
					inArray(receipts.id, held),
					gt(receipts.creditDelta, 0),
					sql`exists(select 1 from billing_receipt s where s.credit_delta<0 and s.reversal_id is null and s.payer_id=${receipts.payerId} and s.fund_id=${receipts.fundId} and s.property_id is not distinct from ${receipts.propertyId})`,
				),
			)
			.limit(1);
		check(
			!spent,
			"A credit of this batch was applied or refunded. Reverse that first.",
		);
		await releaseAutomatic(tx, a, ids);
		const reference = `Undo import · ${reason}`.slice(0, 120);
		const handled = new Set<string>();
		for (const row of rows) {
			const entry = row.entryId && byId.get(row.entryId);
			// The rows of one invoice share its entry.
			if (!entry || entry.reversed || handled.has(entry.id)) continue;
			handled.add(entry.id);
			const correction = { accountingDate: entry.day, reason: reference };
			if (row.invoiceId)
				await voidInvoice(tx, a, {
					action: "void",
					id: row.invoiceId,
					...correction,
				});
			else if (row.receiptId)
				await reverseReceipt(tx, a, {
					action: "reverse",
					id: row.receiptId,
					...correction,
				});
			else
				await reverseEntry(
					tx,
					a,
					{ entryId: entry.id, accountingDate: entry.day, reference },
					"migration",
				);
			reversed++;
		}
	}

	if (created.people.length || created.links.length) {
		const [joined] = await tx
			.select({ name: personMerges.name })
			.from(personMerges)
			.where(
				and(
					gate,
					isNull(personMerges.undoneAt),
					or(
						inArray(personMerges.mergedId, created.people),
						inArray(personMerges.survivorId, created.people),
						sql`exists(select 1 from jsonb_array_elements(${personMerges.kept}->'folds') f where ${inArray(sql`(f->>'into')::uuid`, created.links)} or ${inArray(sql`(f->'duplicate'->>'id')::uuid`, created.links)})`,
					),
				),
			)
			.limit(1);
		check(
			!joined,
			`A person from this batch was merged with the record of ${joined?.name}. Undo the merge in Properties first.`,
		);
	}
	if (created.homes.length || created.people.length) {
		const [edited] = await tx
			.select({ id: properties.id })
			.from(properties)
			.where(
				and(
					gate,
					inArray(properties.id, created.homes),
					sql`(${properties.revision}>1 or exists(select 1 from ${accessGrants} where ${accessGrants.propertyId}=${properties.id}::text))`,
				),
			)
			.limit(1);
		const [changed] = await tx
			.select({ id: people.id })
			.from(people)
			.where(
				and(
					gate,
					inArray(people.id, created.people),
					sql`${people.revision}>1`,
				),
			)
			.limit(1);
		check(
			!edited && !changed,
			"A home or person from this batch was changed or given access since. Correct single records in Properties.",
		);
	}
	const [renamed] = await tx
		.select({ id: vendors.id })
		.from(vendors)
		.where(
			and(
				gate,
				inArray(vendors.id, created.vendors),
				sql`${vendors.revision}>1`,
			),
		)
		.union(
			tx
				.select({ id: ledgerAccounts.id })
				.from(ledgerAccounts)
				.where(
					and(
						gate,
						inArray(ledgerAccounts.id, created.accounts),
						sql`${ledgerAccounts.revision}>1`,
					),
				),
		);
	check(!renamed, "A vendor or account from this batch was changed since.");
	const [ended] = await tx
		.select({ id: propertyRelationships.id })
		.from(propertyRelationships)
		.where(
			and(
				gate,
				inArray(propertyRelationships.id, created.links),
				isNotNull(propertyRelationships.endsOn),
				notInArray(propertyRelationships.id, created.past ?? []),
			),
		)
		.limit(1);
	check(!ended, "A relationship from this batch has ended since.");
	if (ids.length)
		await tx
			.update(archive)
			.set({ undoneAt: new Date() })
			.where(and(gate, eq(archive.runId, id), isNotNull(archive.entryId)));
	await retie(tx, gate, created.tied ?? []);
	const removed = await tx
		.delete(archive)
		.where(and(gate, eq(archive.runId, id), isNull(archive.entryId)));
	const { lots = [], ended: restored = [], started = [] } = created;
	await unused(async () => {
		await tx
			.update(parcels)
			.set({ lot: null })
			.where(and(gate, inArray(parcels.id, lots)));
		const [touched] = await tx
			.select({ id: instruments.id })
			.from(instruments)
			.where(
				and(gate, eq(instruments.runId, id), sql`${instruments.revision}>1`),
			)
			.limit(1);
		const [judged] = await tx
			.select({ id: titleTransfers.id })
			.from(titleTransfers)
			.where(
				and(
					gate,
					eq(titleTransfers.runId, id),
					sql`${titleTransfers.revision}>1`,
				),
			)
			.limit(1);
		check(
			!touched && !judged,
			"A transfer or recorded document from this batch was corrected since. Correct single records in Ownership.",
		);
		const decided = sql`${titleDecisionLinks.decisionId} in (select ${titleDecisions.id} from ${titleDecisions} where ${titleDecisions.runId}=${id})`;
		await tx.delete(titleDecisionLinks).where(and(gate, decided));
		await tx
			.delete(titleDecisions)
			.where(and(gate, eq(titleDecisions.runId, id)));
		await tx.delete(titleSources).where(and(gate, eq(titleSources.runId, id)));
		await tx
			.delete(titleTransfers)
			.where(and(gate, eq(titleTransfers.runId, id)));
		await tx.delete(assessments).where(and(gate, eq(assessments.runId, id)));
		await tx
			.delete(ownershipNames)
			.where(and(gate, eq(ownershipNames.runId, id)));
		await tx
			.delete(instrumentLinks)
			.where(
				and(
					gate,
					sql`(${instrumentLinks.runId}=${id} or ${instrumentLinks.instrumentId} in (select ${instruments.id} from ${instruments} where ${instruments.runId}=${id}))`,
				),
			);
		// One statement, because documents of a batch can name each other.
		await tx.delete(instruments).where(and(gate, eq(instruments.runId, id)));
		await tx
			.delete(entityFilings)
			.where(and(gate, eq(entityFilings.runId, id)));
		await tx.delete(parcels).where(and(gate, eq(parcels.runId, id)));
		await tx
			.delete(contactChoices)
			.where(and(gate, inArray(contactChoices.id, created.choices)));
		await tx
			.delete(deliveryContacts)
			.where(
				and(gate, inArray(deliveryContacts.relationshipId, created.recipients)),
			);
		await tx
			.delete(propertyRelationships)
			.where(and(gate, inArray(propertyRelationships.id, created.links)));
		for (const { id: link, on, from } of started) {
			const [back] = await tx
				.update(propertyRelationships)
				.set({ startsOn: from })
				.where(
					and(
						gate,
						eq(propertyRelationships.id, link),
						eq(propertyRelationships.startsOn, on),
						sql`(property_relationship.ends_on is null or ${from}::date is null or property_relationship.ends_on>${from}::date or (property_relationship.role='owner' and property_relationship.ends_on=${from}::date))`,
						sql`not exists(select 1 from property_relationship r where r.property_id=property_relationship.property_id and r.person_id=property_relationship.person_id and r.role=property_relationship.role and r.represents_id is not distinct from property_relationship.represents_id and r.id<>property_relationship.id
 and (r.ends_on is null or ${from}::date is null or r.ends_on>${from}::date) and (property_relationship.ends_on is null or coalesce(r.starts_on,'-infinity')<property_relationship.ends_on))`,
					),
				)
				.returning({ id: propertyRelationships.id });
			check(back, "A relationship this batch corrected was changed since.");
		}
		// The ownership comes back with its billing recipient. Sign-in rights and
		// automatic payments do not: a person gives those.
		for (const { id: link, on, until, contact } of restored) {
			const [back] = await tx
				.update(propertyRelationships)
				.set({ endsOn: until })
				.where(
					and(
						gate,
						eq(propertyRelationships.id, link),
						eq(propertyRelationships.endsOn, on),
					),
				)
				.returning({ propertyId: propertyRelationships.propertyId });
			const [again] = await tx
				.select({ id: propertyRelationships.id })
				.from(propertyRelationships)
				.where(
					and(
						gate,
						sql`exists(select 1 from property_relationship r where r.id=${link} and r.property_id=property_relationship.property_id and r.person_id=property_relationship.person_id and r.role=property_relationship.role and r.represents_id is not distinct from property_relationship.represents_id and r.id<>property_relationship.id and (property_relationship.ends_on is null or property_relationship.ends_on>${on} or (property_relationship.ends_on=${on} and property_relationship.starts_on=${on})))`,
					),
				)
				.limit(1);
			check(
				back && !again,
				"A relationship this batch ended was changed since.",
			);
			if (!contact) continue;
			const [other] = await tx
				.select({ id: deliveryContacts.relationshipId })
				.from(deliveryContacts)
				.where(
					and(
						gate,
						eq(deliveryContacts.propertyId, back.propertyId),
						eq(deliveryContacts.primary, true),
					),
				);
			await tx.insert(deliveryContacts).values({
				relationshipId: link,
				propertyId: back.propertyId,
				primary: contact.primary && !other,
				createdBy: contact.createdBy,
				createdAt: new Date(contact.createdAt),
			});
		}
		await tx
			.delete(people)
			.where(and(gate, inArray(people.id, created.people)));
		await tx
			.delete(properties)
			.where(and(gate, inArray(properties.id, created.homes)));
		await tx
			.delete(vendors)
			.where(and(gate, inArray(vendors.id, created.vendors)));
		await tx
			.delete(ledgerAccounts)
			.where(and(gate, inArray(ledgerAccounts.id, created.accounts)));
	});
	await tx
		.update(runs)
		.set({ undoneAt: new Date(), undoneBy: a.userId, undoReason: reason })
		.where(and(allowed, eq(runs.id, id)));
	await audit(tx, a, "migration_run", id, "undo", {
		reversed,
		archived: removed.rowCount ?? 0,
		homes: created.homes.length,
		people: created.people.length,
		relationships: created.links.length,
		vendors: created.vendors.length,
		accounts: created.accounts.length,
	});
}
