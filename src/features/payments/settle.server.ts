import { randomUUID } from "node:crypto";
import { and, eq, inArray, isNotNull, isNull, sql } from "drizzle-orm";
import { db } from "#/db";
import { bankAccounts, bankTransactions, invoices } from "#/db/schema";
import { type Actor, under } from "../access/access-sql.server";
import type { LineInput } from "../accounting/journal";
import { postEntry } from "../accounting/journal.server";
import { openBankLine } from "../accounting/statement-book.server";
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
import { type Split, summarize } from "./model";
import {
	attemptParts,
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
	approval?: { actor: Actor; split: Split },
	resolveOfficer = officer,
) {
	const current = await resolveOfficer(tx, expected.merchant);
	const { today } = current;
	const actor = approval?.actor ?? current.actor;
	const allowed = approval
		? sql<boolean>`${current.allowed} and ${authorize(actor, "post")} and ${authorize(actor, "correct")} and ${authorize(actor, "approve")}`
		: current.allowed;
	const [row] = await tx
		.select()
		.from(attempts)
		.where(and(allowed, eq(attempts.id, expected.id)))
		.for("update");
	requireBilling(row && row.revisionToken === expected.revisionToken);
	const { state, intent, charge, parts, disputed } = snapshot;
	const split = approval?.split;
	if (split)
		requireBilling(
			state === "confirmed" &&
				row.id === split.id &&
				row.revisionToken === split.revision &&
				row.adjustment?.movement.id === split.movement,
			"Refresh and review the current adjustment.",
		);
	if (row.adjustment)
		requireBilling(
			parts?.some(
				(p) =>
					p.id === row.adjustment?.movement.id &&
					fingerprint(p) === fingerprint(row.adjustment.movement),
			),
			"Check the current processor adjustment.",
		);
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
	const covers = await tx
		.select({
			id: invoices.id,
			fundId: invoices.fundId,
			voided: isNotNull(invoices.voidEntryId),
			cents: attemptParts.cents,
		})
		.from(attemptParts)
		.innerJoin(invoices, eq(invoices.id, attemptParts.invoiceId))
		.where(
			and(
				allowed,
				eq(attemptParts.attemptId, row.id),
				eq(invoices.propertyId, row.propertyId),
			),
		)
		.orderBy(invoices.number);
	const [policy] = await tx
		.select()
		.from(merchantSettings)
		.where(and(allowed, eq(merchantSettings.revision, row.revision)));
	requireBilling(
		policy &&
			policy.merchant === row.merchant &&
			total(covers.map((part) => part.cents)) === row.amount &&
			new Set(covers.map((part) => part.fundId)).size === 1,
	);
	const [{ fundId }] = covers;
	// A late charge it paid may have been taken back since. That part is credit.
	const standing = covers.filter((part) => !part.voided);
	const { gross } = summarize(parts);
	const original = row.amount + row.recovery;
	requireBilling(
		gross >= 0 && gross <= original && parts[0].amount === original,
	);
	const recoveryAccount = (
		row.method === "card"
			? policy.settings.cardRecovery
			: policy.settings.bankRecovery
	)?.accountId;
	let settled = summarize([...known.values()]).gross;
	let receiptId = row.receiptId;
	// Older rows only support complete reversals. Preserve their original recovery.
	let retained = total(
		history.map(
			(m) => m.recoveryDelta ?? Math.sign(m.movement.amount) * row.recovery,
		),
	);
	let adjustment: Attempt["adjustment"] = null;
	let applied = false;
	const pending = row.adjustment?.movement.id;
	if (pending)
		fresh.sort((x, y) => Number(y.id === pending) - Number(x.id === pending));
	for (const movement of fresh) {
		const next = total([settled, movement.amount]);
		requireBilling(next >= 0 && next <= original);
		let recovery = 0;
		let review: typeof movements.$inferInsert.review = null;
		if (row.recovery && movement.amount) {
			if (next === 0 || next === original)
				recovery = (next === 0 ? 0 : row.recovery) - retained;
			else {
				// Neither a refund nor a reinstatement says which component changed.
				// Pause at the first ambiguous movement and never infer a proportion.
				if (!split || applied) {
					adjustment = {
						movement,
						principal: settled - retained,
						recovery: retained,
					};
					break;
				}
				requireBilling(
					split.movement === movement.id &&
						split.invoiceCents + split.feeCents === Math.abs(movement.amount),
					"The invoice and fee amounts must equal the adjustment.",
				);
				recovery = Math.sign(movement.amount) * split.feeCents;
				review = {
					actorId: actor.userId,
					officeId: actor.officeId ?? null,
					reason: split.reason,
					invoiceCents: split.invoiceCents,
					feeCents: split.feeCents,
				};
				applied = true;
			}
		}
		const retainedAfter = retained + recovery,
			principal = next - retainedAfter;
		requireBilling(
			retainedAfter >= 0 &&
				retainedAfter <= row.recovery &&
				principal >= 0 &&
				principal <= row.amount,
			"The split exceeds the original invoice or fee.",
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
					reason: `Stripe adjustment ${movement.id}`,
				},
				true,
			);
			receiptId = null;
		}
		if (movement.amount && principal) {
			receiptId = await allocateReceipt(tx, actor, {
				kind: "provider",
				id: randomUUID(),
				invoiceIds: standing.map((part) => part.id),
				shares: Object.fromEntries(
					standing.map((part) => [part.id, part.cents]),
				),
				amount: principal,
				fundId,
				payerId: row.payerId,
				propertyId: row.propertyId,
				receivedOn: today,
				reference: `Stripe ${movement.id}`,
			});
		}
		retained = retainedAfter;
		requireBilling(!recovery || recoveryAccount);
		const lines = [
			...offsets(fundId, -movement.fee),
			...offsets(fundId, recovery, recoveryAccount),
		];
		const entry = lines.length
			? await postEntry(tx, actor, {
					sourceType: "processor",
					sourceId: movement.id,
					reference: `Stripe ${movement.id}`,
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
			receiptId: movement.amount ? (receiptId ?? previousReceipt) : null,
			recoveryDelta: recovery,
			receiptRecovery: movement.amount && receiptId ? retained : null,
			review,
			entryId: entry?.id,
		});
		settled = next;
		if (review)
			await logChange(tx, actor, "payment", row.id, "split", {
				movement: movement.id,
			});
	}
	requireBilling(
		!split || applied,
		"This adjustment changed. Refresh before reviewing.",
	);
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
		adjustment,
		disputed: !!disputed,
		state: adjustment
			? "partial"
			: disputed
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
	approval?: { actor: Actor; split: Split },
) {
	const snapshot = await read(row);
	const { saved, actor } = await db.transaction((tx) =>
		reconcilePayment(tx, row, snapshot, approval),
	);
	if (saved.receiptId && !saved.disputed && !saved.adjustment) {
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
	actor = under(actor, "accounting.post");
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
		.where(and(allowed, eq(bankTransactions.id, bankLineId), openBankLine));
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
		reference: `Stripe ${payout.remoteId}`,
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
