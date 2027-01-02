// Late charges that were issued: what they are for, whether the money came in
// time after all, and how they are taken back.
import { and, eq, inArray, isNull, type SQL, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { PublicError } from "#/lib/public-error";
import { byPolicy, type Poster } from "../accounting/poster.server";
import {
	authorize,
	balances,
	lockBilling,
	logChange,
	numberOf,
	provenance,
	type Tx,
} from "../billing/context.server";
import {
	createDraft,
	issueInvoice,
	voidInvoice,
} from "../billing/invoices.server";
import {
	isLateCharge,
	kindLabel,
	requireBilling,
	total,
} from "../billing/model";
import { allocations, invoices, receipts } from "../billing/schema";
import { freePayments } from "../billing/settlement.server";
import { policyActor } from "./authorization.server";
import {
	openFor,
	type PaidInstallment,
	penalty,
	plusDays,
	type Rule,
	removalCauses,
} from "./model";
import { collectionRules, collectionEvents as events } from "./schema";

/** What was paid on each installment, by the day the association got it. */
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
 * The late charges that stand among these invoices: what each is for, what was
 * paid on it, and what the rule asks for now that all payments are known. One
 * that was entered by hand or imported names no invoice and no rule.
 */
export async function lateCharges(
	tx: Tx,
	allowed: SQL<boolean>,
	bills: Bill[],
) {
	const standing = bills.filter(
		(bill) => bill.entryId && !bill.voidEntryId && isLateCharge(bill),
	);
	if (!standing.length) return [];
	const ids = standing.map((bill) => bill.id);
	const source = alias(invoices, "late_invoice");
	const issued = await tx
		.select({ event: events, rule: collectionRules, source })
		.from(events)
		.innerJoin(source, eq(source.id, events.invoiceId))
		.leftJoin(collectionRules, eq(collectionRules.revision, events.revision))
		.where(
			and(allowed, eq(events.kind, "penalty"), inArray(events.chargeId, ids)),
		)
		.orderBy(events.createdAt);
	const paidOn = await paidByDay(tx, allowed);
	const paid = await tx
		.select({
			invoiceId: allocations.invoiceId,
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
				inArray(allocations.invoiceId, ids),
			),
		)
		.orderBy(receipts.createdAt);
	const centsOf = new Map(standing.map((bill) => [bill.id, bill.totalCents]));
	return standing.map((bill) => {
		const at = issued.findIndex((row) => row.event.chargeId === bill.id);
		const from = at < 0 ? undefined : issued[at];
		const position = from?.event.installment ?? 0;
		const part = from?.source.installments[position];
		const rule = from?.rule?.rule;
		let due: number | null = null;
		if (from && part && rule) {
			const open = openFor(
				{ ...part, paid: paidOn(from.source.id, position) },
				rule,
				from.event.cycle ?? 0,
			);
			const prior = issued
				.slice(0, at)
				.filter((row) => row.source.id === from.source.id)
				.map((row) => centsOf.get(row.event.chargeId ?? "") ?? 0);
			due = Math.min(
				bill.totalCents,
				penalty(rule, part.cents, open, total(prior)),
			);
		}
		return {
			id: bill.id,
			number: bill.displayNumber,
			home: bill.snapshot.property ?? bill.snapshot.recipient.name,
			cents: bill.totalCents,
			issuedOn: bill.issueDate,
			source: from && {
				id: from.source.id,
				number: numberOf(from.source),
				voided: !!from.source.voidEntryId,
				installment: position,
				cycle: from.event.cycle ?? 0,
				revision: from.event.revision,
			},
			// What the rule asks for, by the day payments were received.
			due,
			paid: paid
				.filter((row) => row.invoiceId === bill.id)
				.map(({ invoiceId: _bill, kind, ...row }) => ({
					...row,
					kind: kindLabel(kind),
					money: !["writeoff", "credit", "adjustment"].includes(kind),
				})),
		};
	});
}
export type LateCharge = Awaited<ReturnType<typeof lateCharges>>[number];

/** Issues the charge for one cycle of an installment, under its rule. */
export async function issueLateCharge(
	tx: Tx,
	policy: { actorId: string; officeId: string | null; revision: number },
	rule: Rule,
	bill: Pick<
		Bill,
		"id" | "fundId" | "payerId" | "propertyId" | "displayNumber"
	> & { installments: { dueOn: string }[] },
	due: { installment: number; cycle: number; fee: number },
	day: string,
) {
	const actor = policyActor(policy);
	requireBilling(rule.accountId, "The late charge rule names no account.");
	const chargeId = crypto.randomUUID();
	await createDraft(tx, actor, chargeId, {
		fundId: bill.fundId,
		payerId: bill.payerId,
		propertyId: bill.propertyId ?? undefined,
		issueDate: day,
		dueDates: [plusDays(day, rule.dueDays ?? 0)],
		items: [
			{
				kind: "penalty",
				description: `Late charge · ${bill.displayNumber}, due ${bill.installments[due.installment].dueOn}`,
				quantity: 1000,
				unitCents: due.fee,
				accountId: rule.accountId,
				...(rule.note ? { note: rule.note } : {}),
			},
		],
	});
	await issueInvoice(tx, actor, chargeId);
	await tx.insert(events).values({
		...provenance(actor),
		invoiceId: bill.id,
		kind: "penalty",
		day,
		reason: rule.note || "Late charge rule",
		chargeId,
		revision: policy.revision,
		installment: due.installment,
		cycle: due.cycle,
		automatic: true,
	});
	return chargeId;
}

/**
 * Takes a late charge back in one step: what was paid on it becomes credit, its
 * entry is reversed, and the reason is kept. The invoice and its original stay.
 * Returns the credit.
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
	const [charge] = await balances(tx, allowed, [id]);
	requireBilling(
		charge?.entryId && isLateCharge(charge),
		"Choose a late charge that was issued.",
	);
	requireBilling(!charge.voidEntryId, "This late charge is already removed.");
	requireBilling(
		paid === undefined ||
			total([charge.totalCents, -charge.remaining]) === paid,
		"The payments on this charge changed. Look at it again.",
	);
	const day = charge.issueDate > today ? charge.issueDate : today;
	const reference =
		`Late charge ${charge.displayNumber} removed · ${reason}`.slice(0, 120);
	const credit = await freePayments(
		tx,
		actor,
		{ ...charge, entryId: charge.entryId },
		day,
		reference,
	);
	await voidInvoice(tx, actor, {
		action: "void",
		id,
		accountingDate: day,
		reason: reference,
	});
	await tx
		.update(events)
		.set({ removedAt: sql`now()` })
		.where(and(allowed, eq(events.chargeId, id), eq(events.kind, "penalty")));
	const saved = await tx.insert(events).values({
		...provenance(actor),
		invoiceId: id,
		kind: "removal",
		day: today,
		reason,
		automatic: byPolicy(actor),
	});
	requireBilling(saved.rowCount);
	await logChange(tx, actor, "collection", id, "removal", {
		cents: charge.totalCents,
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
	sources?: string[],
) {
	if (sources && !sources.length) return [];
	const { today } = await lockBilling(tx, allowed);
	const standing = await tx
		.select({ event: events, policy: collectionRules })
		.from(events)
		.innerJoin(collectionRules, eq(collectionRules.revision, events.revision))
		.where(
			and(
				allowed,
				eq(events.kind, "penalty"),
				isNull(events.removedAt),
				sources && inArray(events.invoiceId, sources),
			),
		);
	if (!standing.length) return [];
	const bills = await balances(tx, allowed, [
		...new Set(
			standing.flatMap(({ event }) => [event.invoiceId, event.chargeId ?? ""]),
		),
	]);
	const done: {
		number: string;
		cents: number;
		due: number;
		credit: number;
		blocked?: string;
	}[] = [];
	for (const charge of await lateCharges(tx, allowed, bills)) {
		const { due, source } = charge;
		const policy = standing.find((row) => row.event.chargeId === charge.id);
		const bill = bills.find((row) => row.id === source?.id);
		if (due === null || due >= charge.cents || !policy || !source || !bill)
			continue;
		const { rule } = policy.policy;
		const { number, cents } = charge;
		try {
			const credit = await tx.transaction(async (step) => {
				const freed = await removeLateCharge(
					step,
					policyActor(policy.policy),
					charge.id,
					why,
					today,
				);
				if (due && rule)
					await issueLateCharge(
						step,
						policy.policy,
						rule,
						bill,
						{ ...source, fee: due },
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
		`${removalCauses.ontime}: ${receipt.reference.slice(0, 60)}, received ${receipt.receivedOn}`,
		paid.map((row) => row.id),
	);
}
