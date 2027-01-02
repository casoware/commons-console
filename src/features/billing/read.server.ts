import {
	and,
	asc,
	desc,
	eq,
	getTableColumns,
	inArray,
	isNotNull,
	isNull,
	or,
	type SQL,
	type SQLWrapper,
	sql,
} from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { db } from "#/db";
import {
	archiveRecords,
	association,
	bankAccounts,
	documentVersions,
	funds,
	journalEntries,
	ledgerAccounts,
	propertyRelationships as links,
	migrationRuns,
	people,
	user,
} from "#/db/schema";
import { type Actor, can } from "#/features/access/access.server";
import { needsRight } from "#/features/access/rights";
import {
	canViewHome,
	dayOf,
	ownsProfile,
	today,
} from "#/features/properties/access.server";
import { closedRanges } from "../accounting/setup.server";
import { attachable } from "../documents/publications.server";
import { pending } from "../payments/authorization.server";
import { lateCharges } from "../payments/late.server";
import { collectionEvents } from "../payments/schema";
import { balances, policy, roster, type Tx } from "./context.server";
import { undelivered } from "./delivery.server";
import { isPayment, requireBilling, total } from "./model";
import {
	allocations,
	assessmentRuns,
	billingDeliveries,
	deposits,
	invoices,
	receipts,
} from "./schema";

// Today’s household approval does not authorize pre-transfer invoices.
// Joint owners see their shared obligations without another payer's details.
export function homeBilling(
	actor: Actor,
	property: SQLWrapper,
	issue: SQLWrapper,
	recorded: SQLWrapper = invoices.createdAt,
	// Who the record names. They see it even if it is older than their
	// ownership, because they are the one asked to pay it.
	named?: SQLWrapper,
) {
	return sql<boolean>`${canViewHome(actor, property)} and exists(
 select 1 from home_invitation consent
 join property_relationship holder on consent.relationship_id=holder.id
 join access_grant permission on permission.id=consent.grant_id
 where consent.user_id=${actor.userId} and consent.approved_at is not null and consent.revoked_at is null
 and permission.user_id=consent.user_id and permission.action='home.view' and permission.revoked_at is null
 and permission.starts_at<=statement_timestamp() and (permission.ends_at is null or permission.ends_at>statement_timestamp())
 and holder.role in ('owner','representative') and holder.property_id=${property}
 and not exists(select 1 from title_participant t join title_change sale on sale.id=t.transfer_id where t.relationship_id=holder.id and t.role='incoming' and sale.created_at>${recorded})
 and (holder.starts_on<=${issue} or ${named ? sql`holder.person_id=${named}` : sql`false`}) and holder.starts_on<=${today} and (holder.ends_on is null or holder.ends_on>${today}))`;
}

// An invoice of a home, for the residents who share it and for the person billed.
export const homeInvoice = (actor: Actor) =>
	homeBilling(
		actor,
		invoices.propertyId,
		invoices.issueDate,
		invoices.createdAt,
		invoices.payerId,
	);

// Payments taken before the move to this application. They are
// history. Under full history one may also settle imported charges through a
// receipt, while the cash stays with the imported ledger row it is matched to.
const ledgerRows = alias(archiveRecords, "ledger_row");
export function importedPayments(
	tx: Pick<Tx, "select">,
	visible: SQL | undefined,
) {
	return tx
		.select({
			id: archiveRecords.id,
			propertyId: archiveRecords.propertyId,
			lot: archiveRecords.lot,
			date: archiveRecords.day,
			amount: archiveRecords.cents,
			label: archiveRecords.label,
			// Empty when the file gave no ID of its own.
			reference: sql<string>`case when ${migrationRuns.options}->'plan'->'mapping' ? 'id' then ${archiveRecords.external} else '' end`,
			details: archiveRecords.details,
			personId: archiveRecords.personId,
			payer: people.name,
			// A payer the source names and no record here matches.
			payerName: archiveRecords.payerName,
			receiptId: receipts.id,
			applied: receipts.amount,
			ledger: {
				date: ledgerRows.day,
				label: ledgerRows.label,
				amount: ledgerRows.cents,
				reference: ledgerRows.external,
			},
			ledgerBasis: archiveRecords.ledgerBasis,
			fee: archiveRecords.feeCents,
			// Only full history has a ledger to compare with.
			compared: sql<boolean>`${migrationRuns.options}->'plan'->>'payments'='ledger'`,
		})
		.from(archiveRecords)
		.leftJoin(people, eq(people.id, archiveRecords.personId))
		.leftJoin(ledgerRows, eq(ledgerRows.id, archiveRecords.ledgerId))
		.leftJoin(
			receipts,
			and(
				eq(receipts.id, archiveRecords.receiptId),
				isNull(receipts.reversalId),
			),
		)
		.innerJoin(migrationRuns, eq(migrationRuns.id, archiveRecords.runId))
		.where(
			and(
				visible,
				eq(archiveRecords.category, "payment"),
				isNotNull(archiveRecords.cents),
				isNull(archiveRecords.undoneAt),
			),
		)
		.orderBy(desc(archiveRecords.day), asc(archiveRecords.external));
}
// A resident sees the payments of their own profile for a home they may view,
// and those of the home that name nobody.
export const ownImported = (actor: Actor) =>
	and(
		homeBilling(
			actor,
			archiveRecords.propertyId,
			archiveRecords.day,
			migrationRuns.createdAt,
			archiveRecords.personId,
		),
		or(
			ownsProfile(actor, archiveRecords.personId),
			and(
				isNull(archiveRecords.personId),
				isNull(archiveRecords.payerName),
				// The person ID of the source names somebody too.
				isNull(archiveRecords.person),
			),
		),
	);
// An imported payment that settled charges shows once, as the payment.
export const ownReceipt = sql<boolean>`not exists(select 1 from archive_record source where source.receipt_id=${receipts.id} and source.category='payment')`;

export async function residentBilling(actor: Actor, database = db) {
	const visible = sql<boolean>`${homeInvoice(actor)} and ${invoices.entryId} is not null and ${invoices.voidEntryId} is null`;
	return database.transaction(
		async (tx) => {
			const rows = await balances(tx, visible);
			const snapshots = await tx
				.select({
					id: invoices.id,
					original: ownsProfile(actor, invoices.payerId),
					processing: pending(),
					fund: funds.name,
				})
				.from(invoices)
				.innerJoin(funds, eq(funds.id, invoices.fundId))
				.where(visible);
			const metadata = new Map(snapshots.map((row) => [row.id, row]));
			const late = new Map(
				(
					await tx
						.select({
							id: collectionEvents.chargeId,
							source: collectionEvents.invoiceId,
						})
						.from(collectionEvents)
						.innerJoin(invoices, eq(invoices.id, collectionEvents.chargeId))
						.where(and(visible, eq(collectionEvents.kind, "penalty")))
				).map((row) => [row.id, row.source]),
			);
			const entries = await tx
				.select({
					id: receipts.id,
					kind: receipts.kind,
					propertyId: receipts.propertyId,
					amount: receipts.amount,
					date: receipts.receivedOn,
					postedOn: journalEntries.accountingDate,
				})
				.from(receipts)
				.innerJoin(journalEntries, eq(journalEntries.id, receipts.entryId))
				.where(
					and(
						homeBilling(
							actor,
							receipts.propertyId,
							receipts.receivedOn,
							receipts.createdAt,
						),
						ownsProfile(actor, receipts.payerId),
						isNull(receipts.reversalId),
						ownReceipt,
					),
				);
			return {
				payments: entries.filter((row) => isPayment(row.kind)),
				// Write-offs, credits and what became of them. No money came in.
				credits: entries.filter((row) => !isPayment(row.kind)),
				imported: (await importedPayments(tx, ownImported(actor))).map(
					({ id, propertyId, date, amount, label, personId }) => ({
						id,
						propertyId,
						date,
						amount: amount ?? 0,
						// The text of a payment that names nobody may say more than the
						// home should see.
						label: personId ? label : "Payment received",
					}),
				),
				rows: rows.map((row) => ({
					id: row.id,
					propertyId: row.propertyId,
					number: row.displayNumber,
					issueDate: row.issueDate,
					// The invoice that a late charge is for.
					lateFor: late.get(row.id) ?? null,
					what: row.items.map((item) => item.description).join(", "),
					fund: {
						id: row.fundId,
						name: metadata.get(row.id)?.fund ?? "",
					},
					remaining: row.remaining,
					installments: row.installments,
					remittance: row.snapshot.remittance,
					instructions: row.snapshot.policy.instructions,
					original: metadata.get(row.id)?.original ?? false,
					processing: metadata.get(row.id)?.processing ?? 0,
				})),
			};
		},
		{ isolationLevel: "repeatable read", accessMode: "read only" },
	);
}

// The people a payment for each home can belong to, past owners included.
export const homePayers = (tx: Tx, allowed: SQL<boolean>) =>
	tx
		.selectDistinct({
			propertyId: links.propertyId,
			id: people.id,
			name: people.name,
		})
		.from(links)
		.innerJoin(people, eq(people.id, links.personId))
		.where(and(allowed, inArray(links.role, ["owner", "representative"])))
		.orderBy(asc(people.name), asc(people.id));

export async function readBilling(actor: Actor) {
	const view = can(actor, "accounting.view");
	return db.transaction(
		async (tx) => {
			const [access] = await tx
				.select({
					post: can(actor, "accounting.post"),
					correct: can(actor, "accounting.correct"),
					approve: can(actor, "accounting.approve"),
					send: can(actor, "accounting.send"),
					export: can(actor, "accounting.export"),
					today: sql<string>`${today}::text`,
					defaultAmount: association.assessmentCents,
					issue: association.issueDate,
					due: association.dueDate,
				})
				.from(association)
				.where(view);
			requireBilling(access, needsRight("accounting.view"));
			const billing = await balances(tx, view);
			const values = billing.map(
				({ pdfKey: _key, pdfHash: _hash, fingerprint, ...record }) => ({
					...record,
					revision: record.entryId ? null : fingerprint,
				}),
			);
			const current = await policy(tx, view);
			return {
				access,
				invoices: values,
				undelivered: await undelivered(
					tx,
					sql<boolean>`${view} and ${can(actor, "accounting.send")}`,
				),
				settings: current ?? null,
				funds: await tx
					.select()
					.from(funds)
					.where(view)
					.orderBy(asc(funds.code)),
				accounts: await tx
					.select()
					.from(ledgerAccounts)
					.where(view)
					.orderBy(asc(ledgerAccounts.code)),
				banks: await tx.select().from(bankAccounts).where(view),
				people: await tx
					.select({ id: people.id, name: people.name })
					.from(people)
					.where(
						and(
							view,
							sql`(${can(actor, "accounting.post")} or ${can(actor, "accounting.correct")})`,
						),
					)
					.orderBy(asc(people.name)),
				homes: await roster(
					tx,
					sql<boolean>`${view} and (${can(actor, "accounting.post")} or ${can(actor, "accounting.correct")})`,
				),
				evidence: await tx
					.select({
						id: documentVersions.id,
						name: documentVersions.name,
						version: documentVersions.version,
					})
					.from(documentVersions)
					.where(and(view, attachable(actor, "invoice"))),
				runs: await tx
					.select()
					.from(assessmentRuns)
					.where(view)
					.orderBy(desc(assessmentRuns.createdAt)),
				// The days that take no entry, for the date a payment posts on.
				closed: await closedRanges(tx, view),
				lateCharges: await lateCharges(tx, view, billing),
				voids: await tx
					.select({
						id: invoices.id,
						day: journalEntries.accountingDate,
						by: user.name,
						reason: sql<string>`coalesce(${collectionEvents.reason},${journalEntries.reference})`,
						removed: sql<boolean>`${collectionEvents.id} is not null`,
						automatic: sql<boolean>`coalesce(${collectionEvents.automatic},false)`,
					})
					.from(invoices)
					.innerJoin(
						journalEntries,
						eq(journalEntries.id, invoices.voidEntryId),
					)
					.leftJoin(user, eq(user.id, journalEntries.actorId))
					.leftJoin(
						collectionEvents,
						and(
							eq(collectionEvents.invoiceId, invoices.id),
							eq(collectionEvents.kind, "removal"),
						),
					)
					.where(view),
				receipts: await tx
					.select({
						...getTableColumns(receipts),
						postedOn: journalEntries.accountingDate,
					})
					.from(receipts)
					.innerJoin(journalEntries, eq(journalEntries.id, receipts.entryId))
					.where(view)
					.orderBy(desc(receipts.createdAt)),
				imported: await importedPayments(tx, view),
				payers: await homePayers(
					tx,
					sql<boolean>`${view} and ${can(actor, "accounting.correct")}`,
				),
				allocations: await tx.select().from(allocations).where(view),
				deliveries: await tx
					.select({
						...getTableColumns(billingDeliveries),
						recordedOn: dayOf(billingDeliveries.createdAt),
					})
					.from(billingDeliveries)
					.where(view)
					.orderBy(desc(billingDeliveries.createdAt)),
				deposits: await tx
					.select({
						...getTableColumns(deposits),
						fee: sql<number>`(select coalesce(sum(f.cents),0) from processor_fee f join journal_line l on l.id=f.line_id
 where l.entry_id=${deposits.entryId} and not exists(select 1 from journal_entry r where r.reversal_of=f.entry_id))`.mapWith(
							Number,
						),
						reversedOn: journalEntries.accountingDate,
						reversedBy: user.name,
						reason: journalEntries.reference,
					})
					.from(deposits)
					.leftJoin(journalEntries, eq(journalEntries.id, deposits.reversalId))
					.leftJoin(user, eq(user.id, journalEntries.actorId))
					.where(view)
					.orderBy(desc(deposits.createdAt)),
			};
		},
		{ isolationLevel: "repeatable read", accessMode: "read only" },
	);
}

/** Where to send a check for these invoices of one home, and how much. */
export async function paymentInstructions(actor: Actor, ids: string[]) {
	return db.transaction(async (tx) => {
		const visible = sql<boolean>`${homeInvoice(actor)} and ${isNotNull(invoices.entryId)} and ${isNull(invoices.voidEntryId)}`;
		const bills = await balances(tx, visible, ids);
		const held = await tx
			.select({ cents: pending() })
			.from(invoices)
			.where(and(visible, inArray(invoices.id, ids)));
		const [latest] = bills;
		requireBilling(
			latest &&
				bills.length === ids.length &&
				bills.every(
					(bill) => bill.remaining > 0 && bill.propertyId === latest.propertyId,
				),
			"Refresh your balance before paying.",
		);
		return {
			pending: total(held.map((row) => row.cents)),
			remaining: total(bills.map((bill) => bill.remaining)),
			references: bills.map((bill) => bill.displayNumber).reverse(),
			remittance: latest.snapshot.remittance,
			instructions: latest.snapshot.policy.instructions,
		};
	});
}
