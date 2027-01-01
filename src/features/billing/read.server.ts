import {
	and,
	asc,
	desc,
	eq,
	getTableColumns,
	isNotNull,
	isNull,
	type SQL,
	type SQLWrapper,
	sql,
} from "drizzle-orm";
import { db } from "#/db";
import {
	archiveRecords,
	association,
	bankAccounts,
	documentVersions,
	funds,
	journalEntries,
	ledgerAccounts,
	migrationRuns,
	people,
	user,
} from "#/db/schema";
import { type Actor, can } from "#/features/access/access.server";
import {
	canViewHome,
	ownsProfile,
	today,
} from "#/features/properties/access.server";
import { attachable } from "../documents/publications.server";
import { pending } from "../payments/authorization.server";
import { balances, policy, roster, type Tx } from "./context.server";
import { undelivered } from "./delivery.server";
import { requireBilling } from "./model";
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
 and holder.starts_on<=${issue} and holder.starts_on<=${today} and (holder.ends_on is null or holder.ends_on>${today}))`;
}

// Payments taken before the move to this application. They are history: no
// receipt, no allocation and no deposit stands behind them here.
export function importedPayments(tx: Pick<Tx, "select">, visible: SQL) {
	return tx
		.select({
			id: archiveRecords.id,
			propertyId: archiveRecords.propertyId,
			lot: archiveRecords.lot,
			date: archiveRecords.day,
			amount: archiveRecords.cents,
			label: archiveRecords.label,
			reference: archiveRecords.external,
			details: archiveRecords.details,
		})
		.from(archiveRecords)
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
// A resident sees the payments of their own profile for a home they may view.
export const ownImported = (actor: Actor) =>
	sql<boolean>`${homeBilling(
		actor,
		archiveRecords.propertyId,
		archiveRecords.day,
		migrationRuns.createdAt,
	)} and ${ownsProfile(actor, archiveRecords.personId)}`;

export async function residentBilling(actor: Actor) {
	const visible = sql<boolean>`${homeBilling(actor, invoices.propertyId, invoices.issueDate)} and ${invoices.entryId} is not null and ${invoices.voidEntryId} is null`;
	return db.transaction(
		async (tx) => {
			const rows = await balances(tx, visible);
			const snapshots = await tx
				.select({
					id: invoices.id,
					original: ownsProfile(actor, invoices.payerId),
					processing: pending(),
				})
				.from(invoices)
				.where(visible);
			const metadata = new Map(snapshots.map((row) => [row.id, row]));
			const payments = await tx
				.select({
					id: receipts.id,
					propertyId: receipts.propertyId,
					amount: receipts.amount,
					date: receipts.receivedOn,
				})
				.from(receipts)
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
					),
				);
			return {
				payments,
				imported: (await importedPayments(tx, ownImported(actor))).map(
					({ id, propertyId, date, amount, label }) => ({
						id,
						propertyId,
						date,
						amount: amount ?? 0,
						label,
					}),
				),
				rows: rows.map((row) => ({
					id: row.id,
					propertyId: row.propertyId,
					number: row.displayNumber,
					issueDate: row.issueDate,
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
			requireBilling(access);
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
				receipts: await tx
					.select()
					.from(receipts)
					.where(view)
					.orderBy(desc(receipts.createdAt)),
				imported: await importedPayments(tx, view),
				allocations: await tx.select().from(allocations).where(view),
				deliveries: await tx
					.select()
					.from(billingDeliveries)
					.where(view)
					.orderBy(desc(billingDeliveries.createdAt)),
				deposits: await tx
					.select({
						...getTableColumns(deposits),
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

export async function paymentInstructions(actor: Actor, id: string) {
	return db.transaction(async (tx) => {
		const [bill] = await balances(
			tx,
			sql<boolean>`${homeBilling(actor, invoices.propertyId, invoices.issueDate)} and ${isNotNull(invoices.entryId)} and ${isNull(invoices.voidEntryId)}`,
			[id],
		);
		requireBilling(
			bill && bill.remaining > 0,
			"Refresh your balance before paying.",
		);
		const [reservation] = await tx
			.select({ held: pending() })
			.from(invoices)
			.where(
				and(
					homeBilling(actor, invoices.propertyId, invoices.issueDate),
					eq(invoices.id, id),
				),
			);
		requireBilling(reservation);
		return {
			pending: reservation.held,
			remaining: bill.remaining,
			reference: bill.displayNumber,
			remittance: bill.snapshot.remittance,
			instructions: bill.snapshot.policy.instructions,
		};
	});
}
