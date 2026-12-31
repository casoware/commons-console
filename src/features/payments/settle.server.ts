import { randomUUID } from "node:crypto";
import { and, eq, inArray, isNull, sql } from "drizzle-orm";
import { db } from "#/db";
import { bankAccounts, bankTransactions, invoices } from "#/db/schema";
import type { Actor } from "../access/access-sql.server";
import type { LineInput } from "../accounting/journal";
import { postEntry } from "../accounting/journal.server";
import {
	authorize,
	fingerprint,
	lockBilling,
	logChange,
	type Tx,
} from "../billing/context.server";
import { deliver } from "../billing/delivery.server";
import { requireBilling, total } from "../billing/model";
import { allocateReceipt, reverseReceipt } from "../billing/settlement.server";
import { officer, updateAttempt } from "./authorization.server";
import {
	type Attempt,
	paymentState,
	payoutState,
	type Result,
} from "./direct.server";
import { summarize } from "./model";
import {
	attempts,
	mandates,
	merchantSettings,
	processorMovements as movements,
	stripePayouts,
} from "./schema";

function offsets(
	fundId: string,
	cents: number,
	accountId?: string,
): LineInput[] {
	if (!cents) return [];
	const side = cents > 0 ? "debit" : "credit";
	return [
		{ fundId, cents: Math.abs(cents), side, purpose: "clearing" },
		{
			fundId,
			cents: Math.abs(cents),
			side: side === "debit" ? "credit" : "debit",
			...(accountId ? { accountId } : { purpose: "processorFees" as const }),
		},
	];
}

// Provider adjustments never erase an allocation. Reverse and replace the
// affected receipt, preserving its links and all previous ledger entries.
export async function reconcilePayment(
	tx: Tx,
	expected: Attempt,
	snapshot: Result,
) {
	const { actor, allowed, today } = await officer(tx, expected.merchant);
	const [row] = await tx
		.select()
		.from(attempts)
		.where(and(allowed, eq(attempts.id, expected.id)))
		.for("update");
	requireBilling(row && row.revisionToken === expected.revisionToken);
	const { state, intent, charge, parts, disputed } = snapshot;
	if (state !== "confirmed") {
		requireBilling(!row.receiptId, "Review a conflicting processor result.");
		if (state === "failed" && row.mandateId)
			await tx
				.update(mandates)
				.set({ cancelledAt: new Date() })
				.where(
					and(
						allowed,
						eq(mandates.id, row.mandateId),
						isNull(mandates.cancelledAt),
					),
				);
		return {
			actor,
			saved: await updateAttempt(tx, allowed, row, { intent, charge, state }),
		};
	}
	requireBilling(parts?.length && charge && intent);
	const history = await tx
		.select()
		.from(movements)
		.where(and(allowed, eq(movements.attemptId, row.id)));
	const known = new Map(history.map((m) => [m.id, m.movement]));
	const fresh = parts.filter((p) => !known.has(p.id));
	requireBilling(
		history.every((m) =>
			parts.some(
				(p) => p.id === m.id && fingerprint(p) === fingerprint(m.movement),
			),
		),
		"Processor movement changed. Review the original transaction.",
	);
	const [invoice] = await tx
		.select()
		.from(invoices)
		.where(
			and(
				allowed,
				eq(invoices.id, row.invoiceId),
				eq(invoices.propertyId, row.propertyId),
			),
		);
	const [policy] = await tx
		.select()
		.from(merchantSettings)
		.where(and(allowed, eq(merchantSettings.revision, row.revision)));
	requireBilling(invoice && policy && policy.merchant === row.merchant);
	const { gross } = summarize(parts);
	const original = row.amount + row.recovery;
	requireBilling(
		gross >= 0 && gross <= original && parts[0].amount === original,
	);
	// A partial refund of a combined fee and assessment has no implied split.
	requireBilling(
		!row.recovery || !gross || gross === original,
		"Review the allocation of this partial refund.",
	);
	const recoveryAccount = (
		row.method === "card"
			? policy.settings.cardRecovery
			: policy.settings.bankRecovery
	)?.accountId;
	const fundId = invoice.fundId;
	let settled = summarize([...known.values()]).gross;
	let receiptId = row.receiptId;
	for (const movement of fresh) {
		const next = total([settled, movement.amount]);
		requireBilling(
			next >= 0 &&
				next <= original &&
				(!row.recovery || !next || next === original),
		);
		const previousReceipt = receiptId;
		if (movement.amount && receiptId) {
			await reverseReceipt(
				tx,
				actor,
				{
					action: "reverse",
					id: receiptId,
					accountingDate: today,
					reason: "Stripe adjustment " + movement.id,
				},
				true,
			);
			receiptId = null;
		}
		if (movement.amount && next) {
			receiptId = await allocateReceipt(tx, actor, {
				kind: "provider",
				id: randomUUID(),
				invoiceIds: [invoice.id],
				amount: next - row.recovery,
				fundId,
				payerId: row.payerId,
				propertyId: row.propertyId,
				receivedOn: today,
				reference: "Stripe " + movement.id,
			});
		}
		const recovery = (Number(next > 0) - Number(settled > 0)) * row.recovery;
		requireBilling(!recovery || recoveryAccount);
		const lines = [
			...offsets(fundId, -movement.fee),
			...offsets(fundId, recovery, recoveryAccount),
		];
		const entry = lines.length
			? await postEntry(tx, actor, {
					sourceType: "processor",
					sourceId: movement.id,
					reference: "Stripe " + movement.id,
					kind: "source",
					currency: "USD",
					accountingDate: today,
					lines,
				})
			: null;
		await tx.insert(movements).values({
			id: movement.id,
			movement,
			attemptId: row.id,
			receiptId: receiptId ?? previousReceipt,
			entryId: entry?.id,
		});
		settled = next;
	}
	if (
		row.mandateId &&
		!row.dueOn &&
		snapshot.customer &&
		snapshot.paymentMethod
	) {
		await tx
			.update(mandates)
			.set({
				customer: snapshot.customer,
				paymentMethod: snapshot.paymentMethod,
				providerMandate: snapshot.providerMandate,
			})
			.where(
				and(
					allowed,
					eq(mandates.id, row.mandateId),
					isNull(mandates.cancelledAt),
					isNull(mandates.customer),
				),
			);
	}
	if (row.mandateId && (disputed || gross !== original))
		await tx
			.update(mandates)
			.set({ cancelledAt: new Date() })
			.where(
				and(
					allowed,
					eq(mandates.id, row.mandateId),
					isNull(mandates.cancelledAt),
				),
			);
	const saved = await updateAttempt(tx, allowed, row, {
		intent,
		charge,
		receiptId,
		disputed: !!disputed,
		state: disputed
			? "disputed"
			: !gross
				? "returned"
				: gross === original
					? "paid"
					: "partial",
	});
	if (fresh.length)
		await logChange(tx, actor, "payment", row.id, "reconcile", {
			count: fresh.length,
		});
	return { saved, actor };
}

export async function refreshPayment(
	row: Attempt,
	read = paymentState,
	mail = deliver,
) {
	const snapshot = await read(row);
	const { saved, actor } = await db.transaction((tx) =>
		reconcilePayment(tx, row, snapshot),
	);
	if (saved.receiptId && !saved.disputed) {
		// Stable delivery ID also covers a crash after posting and before SMTP.
		await mail(actor, {
			id: saved.receiptId,
			targetId: saved.receiptId,
			target: "receipt",
			method: "email",
			reviewed: false,
		}).catch(() => undefined);
	}
	return saved;
}

export async function refreshPayout(
	merchant: string,
	remoteId: string,
	read = payoutState,
) {
	const details = await read(merchant, remoteId);
	await db.transaction(async (tx) => {
		const { allowed } = await officer(tx, merchant);
		const [current] = await tx
			.select()
			.from(stripePayouts)
			.where(and(allowed, eq(stripePayouts.remoteId, remoteId)));
		if (current) {
			requireBilling(current.merchant === merchant);
			if (current.entryId) {
				if (current.state !== details.state)
					await tx
						.update(stripePayouts)
						.set({ state: details.state })
						.where(and(allowed, eq(stripePayouts.id, current.id)));
				return;
			}
			await tx
				.update(stripePayouts)
				.set(details)
				.where(and(allowed, eq(stripePayouts.id, current.id)));
		} else
			await tx.insert(stripePayouts).values({ merchant, remoteId, ...details });
	});
}
export async function matchPayout(
	tx: Tx,
	actor: Actor,
	id: string,
	bankLineId: string,
) {
	const allowed = authorize(actor, "post");
	const { today } = await lockBilling(tx, allowed);
	const [payout] = await tx
		.select()
		.from(stripePayouts)
		.where(and(allowed, eq(stripePayouts.id, id)))
		.for("update");
	requireBilling(payout && payout.state === "paid");
	if (payout.entryId) {
		requireBilling(payout.bankLineId === bankLineId);
		return payout.entryId;
	}
	const [bank] = await tx
		.select({
			accountId: bankAccounts.accountId,
			date: bankTransactions.occurredOn,
			cents: bankTransactions.cents,
		})
		.from(bankTransactions)
		.innerJoin(bankAccounts, eq(bankTransactions.bankId, bankAccounts.id))
		.where(
			and(
				allowed,
				eq(bankTransactions.id, bankLineId),
				eq(bankTransactions.pending, false),
				sql`(${bankTransactions.candidateId} is null or ${bankTransactions.resolution}='distinct')`,
			),
		);
	const parts = payout.parts;
	requireBilling(
		parts.length &&
			bank &&
			bank.date <= today &&
			bank.cents === payout.amount &&
			summarize(parts).net === payout.amount,
		"Resolve the payout difference before matching.",
	);
	const rows = await tx
		.select({
			id: movements.id,
			movement: movements.movement,
			fundId: invoices.fundId,
		})
		.from(movements)
		.innerJoin(attempts, eq(movements.attemptId, attempts.id))
		.innerJoin(invoices, eq(attempts.invoiceId, invoices.id))
		.where(
			and(
				allowed,
				eq(attempts.merchant, payout.merchant),
				inArray(
					movements.id,
					parts.map((p) => p.id),
				),
				isNull(movements.payoutId),
			),
		);
	requireBilling(
		rows.length === parts.length &&
			rows.every((r) =>
				parts.some(
					(p) => p.id === r.id && fingerprint(p) === fingerprint(r.movement),
				),
			),
		"Review missing receipts or adjustments before matching.",
	);
	const lines: LineInput[] = [];
	for (const fundId of new Set(rows.map((r) => r.fundId))) {
		const net = total(
			rows.filter((r) => r.fundId === fundId).map((r) => r.movement.net),
		);
		if (net)
			lines.push(
				{
					fundId,
					cents: Math.abs(net),
					side: net > 0 ? "debit" : "credit",
					accountId: bank.accountId,
				},
				{
					fundId,
					cents: Math.abs(net),
					side: net > 0 ? "credit" : "debit",
					purpose: "clearing",
				},
			);
	}
	const { id: entryId } = await postEntry(tx, actor, {
		sourceType: "payout",
		sourceId: id,
		reference: "Stripe " + payout.remoteId,
		kind: "source",
		currency: "USD",
		accountingDate: bank.date,
		lines,
	});
	const updated = await tx
		.update(movements)
		.set({ payoutId: id })
		.where(
			and(
				allowed,
				inArray(
					movements.id,
					parts.map((p) => p.id),
				),
				isNull(movements.payoutId),
			),
		);
	const matched = await tx
		.update(stripePayouts)
		.set({ entryId, bankLineId })
		.where(and(allowed, eq(stripePayouts.id, id)));
	requireBilling(updated.rowCount === parts.length && matched.rowCount);
	await logChange(tx, actor, "payout", id, "match", { bankLineId, entryId });
	return entryId;
}
