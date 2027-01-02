import { and, desc, eq, sql } from "drizzle-orm";
import { db } from "#/db";
import { bankTransactions, ledgerAccounts } from "#/db/schema";
import { replayAllowed } from "#/integrations/stripe/contract";
import { type Actor, under } from "../access/access-sql.server";
import { openBankLine } from "../accounting/statement-book.server";
import {
	authorize,
	lockBilling,
	logChange,
	provenance,
} from "../billing/context.server";
import { requireBilling } from "../billing/model";
import { merchantConfig, updateAttempt } from "./authorization.server";
import { checkoutDispatch, merchantId } from "./direct.server";
import type { PaymentAction } from "./model";
import {
	attempts,
	merchantSettings,
	processorEvents,
	processorMovements,
	stripePayouts,
} from "./schema";
import { matchPayout, refreshPayment, refreshPayout } from "./settle.server";

export async function readProcessor(actor: Actor) {
	return db.transaction(async (tx) => {
		const allowed = authorize(actor, "view");
		const config = await merchantConfig(tx, allowed);
		return {
			configured: !!merchantId(),
			mode: merchantId()?.split("/")[1] ?? null,
			revision: config?.revision ?? 0,
			settings: config?.merchant === merchantId() ? config.settings : null,
			attempts: await tx
				.select({
					id: attempts.id,
					covers: sql<
						{ invoiceId: string; cents: number }[]
					>`(select json_agg(json_build_object('invoiceId',part.invoice_id,'cents',part.cents) order by part.invoice_id) from payment_attempt_part part where part.attempt_id=payment_attempt.id)`,
					state: attempts.state,
					amount: attempts.amount,
					recovery: attempts.recovery,
					method: attempts.method,
					receiptId: attempts.receiptId,
					charge: attempts.charge,
					adjustment: attempts.adjustment,
					revision: attempts.revisionToken,
					createdAt: attempts.createdAt,
					automatic: attempts.dueOn,
				})
				.from(attempts)
				.where(allowed)
				.orderBy(desc(attempts.createdAt)),
			parts: await tx.select().from(processorMovements).where(allowed),
			payouts: await tx
				.select()
				.from(stripePayouts)
				.where(allowed)
				.orderBy(desc(stripePayouts.arrival)),
			bank: await tx
				.select()
				.from(bankTransactions)
				.where(and(allowed, openBankLine)),
			events: await tx
				.select({
					id: processorEvents.id,
					kind: processorEvents.kind,
					attemptId: processorEvents.attemptId,
					createdAt: processorEvents.createdAt,
					processedAt: processorEvents.processedAt,
				})
				.from(processorEvents)
				.where(allowed)
				.orderBy(desc(processorEvents.createdAt))
				.limit(100),
		};
	});
}
export async function paymentChange(actor: Actor, action: PaymentAction) {
	actor = under(
		actor,
		action.action === "configure" ? "accounting.approve" : "accounting.post",
	);
	if (action.action === "match")
		return db.transaction(async (tx) => {
			await matchPayout(tx, actor, action.payoutId, action.bankLineId);
			return "Matched.";
		});
	const allowed = authorize(actor, "post");
	if (action.action === "configure") {
		return db.transaction(async (tx) => {
			const permitted = sql<boolean>`${allowed} and ${authorize(actor, "correct")} and ${authorize(actor, "approve")}`;
			const { today } = await lockBilling(tx, permitted);
			const merchant = merchantId();
			const existing = await merchantConfig(tx, permitted);
			requireBilling(
				merchant && (existing?.revision ?? 0) === action.revision,
				"Check configuration and refresh.",
			);
			for (const rule of [
				action.settings.bankRecovery,
				action.settings.cardRecovery,
			]) {
				if (!rule) continue;
				const [account] = await tx
					.select()
					.from(ledgerAccounts)
					.where(
						and(
							permitted,
							eq(ledgerAccounts.id, rule.accountId),
							eq(ledgerAccounts.kind, "income"),
							eq(ledgerAccounts.active, true),
						),
					);
				requireBilling(
					account && rule.through >= today,
					"Check the income account and pricing verification.",
				);
			}
			await tx.insert(merchantSettings).values({
				merchant,
				revision: action.revision + 1,
				settings: action.settings,
				...provenance(actor),
			});
			await logChange(
				tx,
				actor,
				"merchant",
				String(action.revision + 1),
				"configure",
			);
			return "Payment settings saved.";
		});
	}
	if (action.action === "review") {
		const [payout] = await db
			.select()
			.from(stripePayouts)
			.where(and(allowed, eq(stripePayouts.id, action.id)));
		requireBilling(payout);
		await refreshPayout(payout.merchant, payout.remoteId);
	} else {
		let [attempt] = await db
			.select()
			.from(attempts)
			.where(and(allowed, eq(attempts.id, action.id)));
		requireBilling(attempt);
		if (action.action === "split") {
			requireBilling(
				attempt.adjustment?.movement.id === action.movement &&
					action.revision === attempt.revisionToken,
				"Refresh and review the current adjustment.",
			);
			await refreshPayment(attempt, undefined, undefined, {
				actor,
				split: action,
			});
			return "Adjustment recorded.";
		}
		if (attempt.state === "reserved") {
			requireBilling(
				!attempt.dueOn && replayAllowed(attempt.createdAt),
				"Payment dispatch is uncertain. Check the merchant account before reconciling.",
			);
			const session = await checkoutDispatch(attempt);
			attempt = await db.transaction((tx) =>
				updateAttempt(tx, allowed, attempt, {
					session: session.id,
					state: "open",
				}),
			);
		}
		await refreshPayment(attempt);
	}
	return "Processor status refreshed.";
}
