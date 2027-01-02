import { createHash } from "node:crypto";
import {
	and,
	desc,
	eq,
	getTableColumns,
	inArray,
	isNull,
	type SQL,
	type SQLWrapper,
	sql,
} from "drizzle-orm";
import { db } from "#/db";
import {
	association,
	contactChoices,
	contactIssues,
	deliveryContacts,
	people,
	properties,
	propertyRelationships,
	user,
} from "#/db/schema";
import { logChange } from "#/features/accounting/finance.server";
import type { LedgerTransaction } from "#/features/accounting/setup.server";
import {
	currentLink,
	homeAddress,
	postalAddress,
	today,
} from "#/features/properties/access.server";
import {
	homeNames,
	recordedAddress,
	sortHomes,
} from "#/features/properties/address";
import { formatAmount } from "../accounting/journal";
import {
	type Poster as Actor,
	permittedFor as can,
} from "../accounting/poster.server";
import { invoiceCharges } from "../payments/schema";
import { type Delivery, type Recipient, requireBilling, total } from "./model";
import { allocations, billingPolicies, invoices, receipts } from "./schema";

export type Tx = LedgerTransaction;
export type Invoice = typeof invoices.$inferSelect;
export type Payment = typeof receipts.$inferSelect;
export const numberOf = (row: Invoice) =>
	`${row.snapshot.policy.prefix}${String(row.number).padStart(5, "0")}`;
export const hash = (value: string | Uint8Array) =>
	createHash("sha256").update(value).digest("hex");
export const fingerprint = (input: unknown) =>
	hash(
		JSON.stringify(input, (_, value) =>
			value && typeof value === "object" && !Array.isArray(value)
				? Object.fromEntries(
						Object.entries(value).sort(([a], [b]) => a.localeCompare(b)),
					)
				: value,
		),
	);
export const authorize = (actor: Actor, act: string): SQL<boolean> =>
	sql<boolean>`${can(actor, "accounting.view")} and ${can(actor, `accounting.${act}`)}`;
export const provenance = (actor: Actor) => ({
	actorId: actor.userId,
	officeId: actor.officeId ?? null,
});
export { logChange };

// Lock before deriving any open balance or obligation. Source header, journal,
// allocations and audit record must all commit together.
export async function lockBilling(tx: Tx, allowed: SQL<boolean>) {
	const [settings] = await tx
		.select({
			name: association.displayName,
			logoKey: association.logoKey,
			remit: association.remittanceAddress,
			today: sql<string>`${today}::text`,
		})
		.from(association)
		.where(allowed)
		.for("update");
	requireBilling(settings);
	return settings;
}

export async function policy(tx: Tx, allowed: SQL<boolean>) {
	const [row] = await tx
		.select()
		.from(billingPolicies)
		.where(allowed)
		.orderBy(desc(billingPolicies.revision))
		.limit(1);
	return row;
}

export async function recipient(
	tx: Tx,
	allowed: SQL<boolean>,
	payerId: string,
	propertyId?: string | null,
): Promise<Recipient> {
	const person = (await recipients(tx, allowed, [payerId], propertyId)).get(
		payerId,
	);
	requireBilling(person);
	return person;
}
export async function recipients(
	tx: Tx,
	allowed: SQL<boolean>,
	payerIds: string[],
	propertyId?: string | null,
) {
	const wanted = [...new Set(payerIds)];
	if (!wanted.length) return new Map<string, Recipient>();
	const found = await tx
		.select({
			id: people.id,
			name: people.name,
			address: people.mailingAddress,
			home: homeAddress({ about: propertyId }),
			email: people.email,
		})
		.from(people)
		.where(and(allowed, inArray(people.id, wanted)))
		.for("share");
	requireBilling(found.length === wanted.length);
	return new Map(found.map((person) => [person.id, mailable(person)]));
}
// Without an address of their own, people get paper mail at home.
const mailable = ({
	home,
	...person
}: Recipient & { home: string | null }): Recipient =>
	home ? { ...person, address: home, atHome: true } : person;

export function emailConsent() {
	return sql<boolean>`coalesce((select ${contactChoices.emailNotice} from ${contactChoices} where ${contactChoices.personId}=${people.id} and ${contactChoices.revision}=${people.revision} order by ${contactChoices.id} desc limit 1),false)
 and not exists(select 1 from ${contactIssues} where ${contactIssues.personId}=${people.id} and ${contactIssues.channel}='email' and ${contactIssues.resolvedAt} is null)`;
}

// The recipient must still hold the address on the issued record, permit the
// channel and, for a home, still be linked to it.
export function reachable(
	method: Delivery["method"],
	destination: SQLWrapper | string,
	propertyId: SQLWrapper | string | null,
) {
	const address =
		method === "email"
			? sql`${people.email}=${destination} and ${emailConsent()}`
			: sql`${postalAddress({ about: propertyId })}=${destination} and not exists(select 1 from ${contactIssues} where ${contactIssues.personId}=${people.id} and ${contactIssues.channel}='postal' and ${contactIssues.resolvedAt} is null)`;
	return sql<boolean>`coalesce(${address} and (${propertyId}::uuid is null or exists(select 1 from ${propertyRelationships} where ${propertyRelationships.personId}=${people.id} and ${propertyRelationships.propertyId}=${propertyId}::uuid and ${currentLink})),false)`;
}

export async function roster(tx: Tx, allowed: SQL<boolean>) {
	const rows = await tx
		.select({
			id: properties.id,
			lot: properties.lotId,
			street: properties.streetAddress,
			personId: people.id,
			name: people.name,
			email: people.email,
			address: people.mailingAddress,
			home: homeAddress({ about: properties.id }),
			emailOk: emailConsent(),
			postal: sql<boolean>`coalesce((select ${contactChoices.postal} from ${contactChoices} where ${contactChoices.personId}=${people.id} and ${contactChoices.revision}=${people.revision} order by ${contactChoices.id} desc limit 1),false)`,
			returned: sql<boolean>`exists(select 1 from ${contactIssues} where ${contactIssues.personId}=${people.id} and ${contactIssues.channel}='postal' and ${contactIssues.resolvedAt} is null)`,
		})
		.from(properties)
		.leftJoin(
			deliveryContacts,
			and(
				eq(deliveryContacts.propertyId, properties.id),
				eq(deliveryContacts.primary, true),
			),
		)
		.leftJoin(
			propertyRelationships,
			and(
				eq(propertyRelationships.id, deliveryContacts.relationshipId),
				eq(propertyRelationships.propertyId, properties.id),
				currentLink,
			),
		)
		.leftJoin(people, eq(people.id, propertyRelationships.personId))
		.where(and(allowed, eq(properties.status, "active")))
		.orderBy(properties.lotId);
	const names = homeNames(rows, { lots: true });
	return sortHomes(rows, (row) => row.street).map((row) => {
		const recipient: Recipient | null =
			row.personId && row.name
				? mailable({
						id: row.personId,
						name: row.name,
						address: row.address,
						home: row.home,
						email: row.email,
					})
				: null;
		return {
			propertyId: row.id,
			property: names.get(row.id) ?? "",
			recipient,
			emailOk: !!row.email && row.emailOk,
			postal: row.postal,
			postalOk: !!recipient?.address && !row.returned,
		};
	});
}

export async function balances(tx: Tx, allowed: SQL<boolean>, ids?: string[]) {
	const rows = await tx
		.select()
		.from(invoices)
		.where(and(allowed, ids ? inArray(invoices.id, ids) : undefined))
		.orderBy(desc(invoices.number));
	const paid = await tx
		.select({
			id: allocations.invoiceId,
			position: allocations.position,
			amount: sql<string>`sum(${allocations.cents})`,
		})
		.from(allocations)
		.innerJoin(invoices, eq(invoices.id, allocations.invoiceId))
		.innerJoin(receipts, eq(receipts.id, allocations.receiptId))
		.where(
			and(
				allowed,
				isNull(receipts.reversalId),
				ids ? inArray(invoices.id, ids) : undefined,
			),
		)
		.groupBy(allocations.invoiceId, allocations.position);
	const applied = new Map(
		paid.map((item) => [`${item.id}/${item.position}`, Number(item.amount)]),
	);
	const added = await tx
		.select({ ...getTableColumns(invoiceCharges), remover: user.name })
		.from(invoiceCharges)
		.innerJoin(invoices, eq(invoices.id, invoiceCharges.invoiceId))
		.leftJoin(user, eq(user.id, invoiceCharges.removedBy))
		.where(and(allowed, ids ? inArray(invoices.id, ids) : undefined))
		.orderBy(invoiceCharges.position);
	const byInvoice = new Map<string, typeof added>();
	for (const charge of added)
		byInvoice.set(charge.invoiceId, [
			...(byInvoice.get(charge.invoiceId) ?? []),
			charge,
		]);
	return rows.map((row) => {
		const left = (position: number, cents: number) =>
			cents - (applied.get(`${row.id}/${position}`) ?? 0);
		const installments = row.installments.map((item, position) => ({
			...item,
			position,
			invoiceId: row.id,
			late: false,
			remaining: left(position, item.cents),
		}));
		const charges = (byInvoice.get(row.id) ?? []).map((charge) => ({
			...charge,
			// The installment it is for.
			lateSince: row.installments[charge.installment].dueOn,
			remaining: charge.removalId ? 0 : left(charge.position, charge.cents),
		}));
		// What can be paid, by date: the installments and the late charges.
		const parts = [
			...installments,
			...charges
				.filter((charge) => !charge.removalId)
				.map(({ invoiceId, position, day, cents, remaining }) => ({
					invoiceId,
					position,
					dueOn: day,
					cents,
					late: true,
					remaining,
				})),
		].sort((a, b) => a.dueOn.localeCompare(b.dueOn) || a.position - b.position);
		const remaining = row.voidEntryId
			? 0
			: total(parts.map((item) => item.remaining));
		const { property } = row.snapshot;
		return {
			...row,
			snapshot: {
				...row.snapshot,
				property: property && recordedAddress(property),
			},
			installments,
			charges,
			parts,
			// What was issued and the late charges that stand.
			billedCents: total([
				row.totalCents,
				...parts.flatMap((part) => (part.late ? [part.cents] : [])),
			]),
			remaining,
			displayNumber: numberOf(row),
		};
	});
}

export async function withBilling<T>(work: (tx: Tx) => Promise<T>) {
	return db.transaction(work);
}

/** What a payment went to on each invoice, late charges by themselves. */
export async function appliedTo(tx: Tx, allowed: SQL, receiptId: string) {
	const late = sql<boolean>`${allocations.position}>=jsonb_array_length(${invoices.installments})`;
	const rows = await tx
		.select({
			invoice: invoices,
			late,
			cents: sql<number>`sum(${allocations.cents})`.mapWith(Number),
		})
		.from(allocations)
		.innerJoin(receipts, eq(receipts.id, allocations.receiptId))
		.innerJoin(invoices, eq(invoices.id, allocations.invoiceId))
		.where(and(allowed, eq(receipts.id, receiptId)))
		.groupBy(invoices.id, late)
		.orderBy(invoices.number, late);
	return rows.map(
		(row) =>
			`${numberOf(row.invoice)}${row.late ? " · Late charges" : ""} · ${formatAmount(row.cents)}`,
	);
}

export async function paymentTotal(tx: Tx, id: string, allowed: SQL) {
	const [row] = await tx
		.select({
			recovery:
				sql<number>`coalesce((select coalesce(pm.receipt_recovery,pa.recovery) from processor_movement pm join payment_attempt pa on pa.id=pm.attempt_id where pm.receipt_id=${id} order by pm.receipt_recovery nulls last limit 1),0)`.mapWith(
					Number,
				),
			amount: receipts.amount,
		})
		.from(receipts)
		.where(and(allowed, eq(receipts.id, id)));
	requireBilling(row);
	return row.recovery
		? `Invoice payment ${formatAmount(row.amount)} · payment fee ${formatAmount(row.recovery)} · total ${formatAmount(row.amount + row.recovery)}`
		: formatAmount(row.amount);
}
