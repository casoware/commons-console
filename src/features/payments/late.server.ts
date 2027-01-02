// Late charges: the lines that the rule adds to an invoice, what each is for,
// whether the money came in time after all, and how they are taken back.
import { and, eq, inArray, isNull, type SQL, sql } from "drizzle-orm";
import { PublicError } from "#/lib/public-error";
import { postEntry, reverseEntry } from "../accounting/journal.server";
import { byPolicy, type Poster } from "../accounting/poster.server";
import { journalEntries } from "../accounting/schema";
import {
	authorize,
	balances,
	lockBilling,
	logChange,
	provenance,
	type Tx,
} from "../billing/context.server";
import { kindLabel, requireBilling, total } from "../billing/model";
import { allocations, invoices, receipts } from "../billing/schema";
import { freePayments } from "../billing/settlement.server";
import { pending, policyActor } from "./authorization.server";
import {
	openFor,
	type PaidInstallment,
	penalty,
	type Rule,
	removalCauses,
} from "./model";
import { collectionRules, invoiceCharges } from "./schema";

/** What the entry of a late charge is called in the journal. */
const sourceType = "late-charge";

/** What was paid on each part of an invoice, by the day the association got it. */
export async function paidByDay(tx: Tx, allowed: SQL<boolean>) {
	const rows = await tx
		.select({
			invoiceId: allocations.invoiceId,
			position: allocations.position,
			day: receipts.receivedOn,
			cents: allocations.cents,
		})
		.from(allocations)
		.innerJoin(receipts, eq(receipts.id, allocations.receiptId))
		.where(and(allowed, isNull(receipts.reversalId)));
	const found = new Map<string, PaidInstallment["paid"]>();
	for (const { invoiceId, position, day, cents } of rows) {
		const key = `${invoiceId}/${position}`;
		const paid = found.get(key) ?? [];
		paid.push({ day, cents });
		found.set(key, paid);
	}
	return (invoiceId: string, position: number) =>
		found.get(`${invoiceId}/${position}`) ?? [];
}

type Bill = Awaited<ReturnType<typeof balances>>[number];
/**
 * The late charges that stand on these invoices: what each is for, what was
 * paid on it, and what the rule asks for now that all payments are known.
 */
export async function lateCharges(
	tx: Tx,
	allowed: SQL<boolean>,
	bills: Bill[],
) {
	const standing = bills.flatMap((bill) =>
		bill.charges
			.filter((charge) => !charge.removalId)
			.map((charge) => ({ bill, charge })),
	);
	if (!standing.length) return [];
	const rules = new Map(
		(
			await tx
				.select()
				.from(collectionRules)
				.where(
					and(
						allowed,
						inArray(
							collectionRules.revision,
							standing.flatMap(({ charge }) => charge.revision ?? []),
						),
					),
				)
		).map((row) => [row.revision, row]),
	);
	const paidOn = await paidByDay(tx, allowed);
	const paid = await tx
		.select({
			invoiceId: allocations.invoiceId,
			position: allocations.position,
			payer: sql<string>`${receipts.payer}->>'name'`,
			kind: receipts.kind,
			reference: receipts.reference,
			cents: allocations.cents,
		})
		.from(allocations)
		.innerJoin(receipts, eq(receipts.id, allocations.receiptId))
		.where(
			and(
				allowed,
				isNull(receipts.reversalId),
				inArray(
					allocations.invoiceId,
					standing.map(({ bill }) => bill.id),
				),
			),
		)
		.orderBy(receipts.createdAt);
	return standing.map(({ bill, charge }) => {
		const part = bill.installments[charge.installment];
		// None for one that the earlier system charged, which therefore stays.
		const policy = rules.get(charge.revision ?? 0);
		const rule = policy?.rule;
		const { cycle } = charge;
		const prior = total(
			standing.flatMap((one) =>
				one.bill === bill && one.charge.position < charge.position
					? [one.charge.cents]
					: [],
			),
		);
		return {
			id: charge.id,
			position: charge.position,
			invoiceId: bill.id,
			number: bill.displayNumber,
			home: bill.snapshot.property ?? bill.snapshot.recipient.name,
			cents: charge.cents,
			day: charge.day,
			lateSince: charge.lateSince,
			installment: charge.installment,
			cycle,
			month: charge.month,
			carried: !!charge.carriedFrom,
			policy,
			// What the rule asks for, by the day payments were received.
			due:
				rule && cycle !== null
					? Math.min(
							charge.cents,
							penalty(
								rule,
								part.cents,
								openFor(
									{ ...part, paid: paidOn(bill.id, charge.installment) },
									rule,
									cycle,
								),
								prior,
							),
						)
					: null,
			paid: paid.flatMap(({ invoiceId, position, kind, ...row }) =>
				invoiceId === bill.id && position === charge.position
					? [
							{
								...row,
								kind: kindLabel(kind),
								money: !["writeoff", "credit", "adjustment"].includes(kind),
							},
						]
					: [],
			),
		};
	});
}
/** The same for the screens, which need no rule. */
export const shownCharges = async (...args: Parameters<typeof lateCharges>) =>
	(await lateCharges(...args)).map(
		({ policy: _policy, cycle: _cycle, installment: _for, ...row }) => row,
	);
export type LateCharge = Awaited<ReturnType<typeof shownCharges>>[number];

type Target = Pick<
	Bill,
	"id" | "fundId" | "payerId" | "propertyId" | "displayNumber"
>;
/** Adds the charge for one cycle of an installment, under its rule. */
export async function addLateCharge(
	tx: Tx,
	policy: { actorId: string; officeId: string | null; revision: number },
	rule: Rule,
	bill: Target,
	due: { installment: number; cycle: number; fee: number },
	day: string,
) {
	requireBilling(rule.accountId, "The late charge rule names no account.");
	return putLateCharge(
		tx,
		policyActor(policy),
		bill,
		{
			installment: due.installment,
			cycle: due.cycle,
			revision: policy.revision,
			day,
			cents: due.fee,
			note: rule.note,
			accountId: rule.accountId,
		},
		day,
	);
}
type Entered = Pick<
	typeof invoiceCharges.$inferInsert,
	| "installment"
	| "cycle"
	| "revision"
	| "day"
	| "cents"
	| "note"
	| "month"
	| "carriedFrom"
>;
/** Puts a late charge on an invoice, with an entry of its own. */
export async function putLateCharge(
	tx: Tx,
	actor: Poster,
	bill: Target,
	{ accountId, ...charge }: Entered & { accountId: string },
	postedOn: string,
) {
	const allowed = authorize(actor, "post");
	const id = crypto.randomUUID();
	const common = { fundId: bill.fundId, cents: charge.cents };
	const entry = await postEntry(tx, actor, {
		kind: "source",
		sourceType,
		sourceId: id,
		accountingDate: postedOn,
		reference: `${bill.displayNumber} · Late charge${charge.month ? ` for ${charge.month}` : ""}`,
		currency: "USD",
		lines: [
			{
				...common,
				propertyId: bill.propertyId ?? undefined,
				payerId: bill.payerId,
				purpose: "receivables",
				side: "debit",
			},
			{ ...common, accountId, side: "credit" },
		],
	});
	// After the installments and the charges so far, removed ones too: what was
	// paid on those keeps its place.
	const [{ position }] = await tx
		.select({
			position:
				sql<number>`jsonb_array_length(${invoices.installments})+(select count(*) from invoice_charge c where c.invoice_id=invoice.id)`.mapWith(
					Number,
				),
		})
		.from(invoices)
		.where(and(allowed, eq(invoices.id, bill.id)));
	const saved = await tx.insert(invoiceCharges).values({
		...provenance(actor),
		...charge,
		id,
		invoiceId: bill.id,
		position,
		entryId: entry.id,
	});
	requireBilling(saved.rowCount);
	await logChange(
		tx,
		actor,
		"collection",
		id,
		charge.carriedFrom ? "carry" : "charge",
		{
			invoiceId: bill.id,
			cents: charge.cents,
			entryId: entry.id,
		},
	);
	return { id, position };
}

/** Reverses the entry of a charge and marks the line. Nothing may be paid on it. */
export async function dropLateCharge(
	tx: Tx,
	actor: Poster,
	charge: { id: string; entryId: string; day: string },
	day: string,
	reference: string,
	reason: string,
) {
	const allowed = authorize(actor, "correct");
	// One that was carried over is older than its entry.
	const [posted] = await tx
		.select({ day: journalEntries.accountingDate })
		.from(journalEntries)
		.where(and(allowed, eq(journalEntries.id, charge.entryId)));
	requireBilling(posted);
	const [on] = [charge.day, posted.day, day].sort().slice(-1);
	const reversal = await reverseEntry(
		tx,
		actor,
		{ entryId: charge.entryId, accountingDate: on, reference },
		sourceType,
	);
	const removed = await tx
		.update(invoiceCharges)
		.set({
			removedOn: on,
			removedAt: sql`now()`,
			removedBy: byPolicy(actor) ? null : actor.userId,
			reason,
			removalId: reversal.id,
		})
		.where(
			and(
				allowed,
				eq(invoiceCharges.id, charge.id),
				isNull(invoiceCharges.removalId),
			),
		);
	requireBilling(removed.rowCount);
}

/**
 * Takes a late charge back in one step: what was paid on it becomes credit, its
 * entry is reversed, and the line stays with the reason. Returns the credit.
 */
export async function removeLateCharge(
	tx: Tx,
	actor: Poster,
	id: string,
	reason: string,
	today: string,
	// What a person saw as paid on it.
	paid?: number,
) {
	const allowed = authorize(actor, "correct");
	const [found] = await tx
		.select({ invoiceId: invoiceCharges.invoiceId, pending: pending() })
		.from(invoiceCharges)
		.innerJoin(invoices, eq(invoices.id, invoiceCharges.invoiceId))
		.where(and(allowed, eq(invoiceCharges.id, id)));
	requireBilling(found, "Choose a late charge.");
	const [bill] = await balances(tx, allowed, [found.invoiceId]);
	const charge = bill.charges.find((row) => row.id === id);
	requireBilling(
		charge && !charge.removalId,
		"This late charge is already removed.",
	);
	requireBilling(
		paid === undefined || total([charge.cents, -charge.remaining]) === paid,
		"The payments on this charge changed. Look at it again.",
	);
	requireBilling(
		found.pending <= bill.remaining - charge.remaining,
		"An online payment under way covers this charge. Remove it when that has cleared.",
	);
	const reference =
		`${bill.displayNumber} · Late charge removed · ${reason}`.slice(0, 120);
	const credit = await freePayments(
		tx,
		actor,
		{
			invoiceId: bill.id,
			position: charge.position,
			payerId: bill.payerId,
			entryId: charge.entryId,
			displayNumber: bill.displayNumber,
		},
		today,
		reference,
	);
	await dropLateCharge(tx, actor, charge, today, reference, reason);
	await logChange(tx, actor, "collection", id, "removal", {
		invoiceId: bill.id,
		cents: charge.cents,
		credit,
	});
	return credit;
}

/**
 * Takes back what the rules no longer ask for, because money came in time and
 * was entered later. A charge for less takes its place when only part came in
 * time. One that cannot be undone now stays, and the next run tries again.
 */
export async function recheckLateCharges(
	tx: Tx,
	allowed: SQL<boolean>,
	why: string,
	ids?: string[],
) {
	if (ids && !ids.length) return [];
	const { today } = await lockBilling(tx, allowed);
	const charged = await tx
		.selectDistinct({ id: invoiceCharges.invoiceId })
		.from(invoiceCharges)
		.where(
			and(
				allowed,
				isNull(invoiceCharges.removalId),
				ids && inArray(invoiceCharges.invoiceId, ids),
			),
		);
	if (!charged.length) return [];
	const bills = await balances(
		tx,
		allowed,
		charged.map((row) => row.id),
	);
	const done: {
		number: string;
		cents: number;
		due: number;
		credit: number;
		blocked?: string;
	}[] = [];
	for (const charge of await lateCharges(tx, allowed, bills)) {
		const { due, policy, number, cents, cycle } = charge;
		const bill = bills.find((row) => row.id === charge.invoiceId);
		if (due === null || due >= cents || !policy || !bill || cycle === null)
			continue;
		const { rule } = policy;
		try {
			const credit = await tx.transaction(async (step) => {
				const freed = await removeLateCharge(
					step,
					policyActor(policy),
					charge.id,
					why,
					today,
				);
				if (due && rule)
					await addLateCharge(
						step,
						policy,
						rule,
						bill,
						{ installment: charge.installment, cycle, fee: due },
						today,
					);
				return freed;
			});
			done.push({ number, cents, due, credit });
		} catch (error) {
			if (!(error instanceof PublicError)) throw error;
			done.push({ number, cents, due, credit: 0, blocked: error.message });
		}
	}
	return done;
}

/** The same for the invoices that one payment is on. */
export async function recheckReceipt(
	tx: Tx,
	allowed: SQL<boolean>,
	receiptId: string,
) {
	const [receipt] = await tx
		.select()
		.from(receipts)
		.where(and(allowed, eq(receipts.id, receiptId)));
	requireBilling(receipt);
	const paid = await tx
		.selectDistinct({ id: allocations.invoiceId })
		.from(allocations)
		.where(and(allowed, eq(allocations.receiptId, receiptId)));
	return recheckLateCharges(
		tx,
		allowed,
		`${removalCauses.ontime}: received ${receipt.receivedOn}`,
		paid.map((row) => row.id),
	);
}
