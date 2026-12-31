import type Stripe from "stripe";
import { environmentConnection } from "#/integrations/stripe/config.server";
import { withStripe } from "#/integrations/stripe/transport.server";
import { requireBilling } from "../billing/model";
import type { Movement } from "./model";
import type { attempts, mandates } from "./schema";

export type Attempt = typeof attempts.$inferSelect;
export type Mandate = typeof mandates.$inferSelect;
const identity = (value: string | { id: string } | null | undefined) =>
	typeof value === "string" ? value : (value?.id ?? null);
export function merchantId() {
	try {
		const config = environmentConnection();
		return config.webhookSecrets.length
			? "stripe/" + config.mode + "/" + config.accountId
			: null;
	} catch {
		return null;
	}
}

export function direct<T>(
	merchant: string,
	work: (sdk: Stripe, live: boolean) => Promise<T>,
) {
	const config = environmentConnection();
	requireBilling(merchant === merchantId(), "Check merchant configuration.");
	return withStripe(config, undefined, async (sdk) => {
		const account = await sdk.accounts.retrieveCurrent();
		requireBilling(account.id === config.accountId);
		return work(sdk, config.mode === "live");
	});
}

export function checkoutParams(
	row: Attempt,
): Stripe.Checkout.SessionCreateParams {
	const item = (name: string, unit_amount: number) => ({
		quantity: 1,
		price_data: { currency: "usd", unit_amount, product_data: { name } },
	});
	return {
		mode: "payment",
		client_reference_id: row.id,
		allowed_payment_method_types: [row.method],
		success_url: row.returnUrl,
		cancel_url: row.returnUrl,
		...(row.mandateId
			? {
					customer_creation: "always",
					payment_intent_data: { setup_future_usage: "off_session" },
				}
			: {}),
		line_items: [
			item("Invoice payment", row.amount),
			...(row.recovery ? [item("Payment fee", row.recovery)] : []),
		],
	};
}
export const checkoutDispatch = (row: Attempt) =>
	direct(row.merchant, async (sdk, live) => {
		const session = await sdk.checkout.sessions.create(checkoutParams(row), {
			idempotencyKey: "invoice-" + row.id,
		});
		requireBilling(
			session.livemode === live &&
				session.client_reference_id === row.id &&
				session.currency === "usd" &&
				session.amount_total === row.amount + row.recovery,
		);
		return { id: session.id, url: session.url };
	});
export const debitDispatch = (row: Attempt, mandate: Mandate) =>
	direct(row.merchant, async (sdk, live) => {
		requireBilling(mandate.paymentMethod && mandate.customer && !row.recovery);
		const pi = await sdk.paymentIntents.create(
			{
				amount: row.amount,
				currency: "usd",
				allowed_payment_method_types: [row.method],
				payment_method: mandate.paymentMethod,
				customer: mandate.customer,
				confirm: true,
				off_session: true,
				...(mandate.providerMandate
					? { mandate: mandate.providerMandate }
					: {}),
			},
			{ idempotencyKey: "debit-" + row.id },
		);
		requireBilling(pi.livemode === live && pi.amount === row.amount);
		return pi.id;
	});
function movement(tx: Stripe.BalanceTransaction): Movement {
	requireBilling(tx.currency === "usd");
	return {
		id: tx.id,
		source: identity(tx.source) ?? "",
		type: tx.type,
		amount: tx.amount,
		fee: tx.fee,
		net: tx.net,
	};
}
export type Result = {
	state: "failed" | "open" | "processing" | "confirmed";
	intent?: string;
	charge?: string;
	parts?: Movement[];
	disputed?: boolean;
	customer?: string | null;
	paymentMethod?: string | null;
	providerMandate?: string | null;
};
export async function paymentState(row: Attempt): Promise<Result> {
	return direct<Result>(row.merchant, async (sdk, live) => {
		let intent = row.intent;
		if (row.session) {
			const session = await sdk.checkout.sessions.retrieve(row.session);
			requireBilling(
				session.id === row.session &&
					session.client_reference_id === row.id &&
					session.livemode === live &&
					session.mode === "payment" &&
					session.currency === "usd" &&
					session.amount_total === row.amount + row.recovery,
			);
			if (session.status === "expired") return { state: "failed" };
			if (session.status !== "complete") return { state: "open" };
			intent = identity(session.payment_intent);
		}
		requireBilling(intent && (!row.intent || row.intent === intent));
		const pi = await sdk.paymentIntents.retrieve(intent);
		requireBilling(
			pi.id === intent &&
				pi.livemode === live &&
				pi.currency === "usd" &&
				pi.amount === row.amount + row.recovery,
		);
		const charge = identity(pi.latest_charge);
		const failed =
			pi.status === "requires_payment_method" || pi.status === "canceled";
		if (pi.status !== "succeeded" && !(failed && row.receiptId && charge))
			return { intent, state: failed ? "failed" : "processing" };
		requireBilling(charge && (!row.charge || charge === row.charge));
		const ch = await sdk.charges.retrieve(charge, {
			expand: ["balance_transaction", "failure_balance_transaction"],
		});
		requireBilling(
			ch.id === charge &&
				identity(ch.payment_intent) === intent &&
				ch.livemode === live &&
				ch.amount === pi.amount &&
				ch.currency === "usd" &&
				ch.payment_method_details?.type === row.method,
		);
		if (!failed)
			requireBilling(
				ch.paid &&
					ch.captured &&
					ch.amount_captured === pi.amount &&
					pi.amount_received === pi.amount,
			);
		if (!ch.balance_transaction) return { intent, charge, state: "processing" };
		const parts: Movement[] = [];
		function include(
			tx: string | Stripe.BalanceTransaction | null | undefined,
		) {
			if (!tx) return;
			requireBilling(typeof tx !== "string");
			parts.push(movement(tx));
		}
		include(ch.balance_transaction);
		include(ch.failure_balance_transaction);
		requireBilling(
			parts[0].amount === pi.amount &&
				parts[0].source === charge &&
				(!failed || ch.failure_balance_transaction),
		);
		for await (const refund of sdk.refunds.list({
			charge,
			limit: 50,
			expand: ["data.balance_transaction", "data.failure_balance_transaction"],
		})) {
			requireBilling(identity(refund.charge) === charge);
			include(refund.balance_transaction);
			include(refund.failure_balance_transaction);
		}
		let disputed = false;
		for await (const dispute of sdk.disputes.list({ charge, limit: 50 })) {
			requireBilling(identity(dispute.charge) === charge);
			if (
				!["won", "lost", "warning_closed", "prevented"].includes(dispute.status)
			)
				disputed = true;
			for (const part of dispute.balance_transactions) include(part);
		}
		return {
			intent,
			charge,
			state: "confirmed",
			parts,
			disputed,
			customer: identity(pi.customer),
			paymentMethod: identity(pi.payment_method),
			providerMandate: identity(
				ch.payment_method_details.us_bank_account?.mandate,
			),
		};
	});
}
export const payoutState = (merchant: string, id: string) =>
	direct(merchant, async (sdk, live) => {
		const payout = await sdk.payouts.retrieve(id);
		requireBilling(
			payout.id === id && payout.currency === "usd" && payout.livemode === live,
		);
		const parts: Movement[] = [];
		if (payout.automatic && payout.status === "paid") {
			for await (const tx of sdk.balanceTransactions.list({
				payout: id,
				limit: 100,
			}))
				parts.push(movement(tx));
		}
		return {
			state: payout.status as string,
			parts,
			arrival: new Date(payout.arrival_date * 1000).toISOString().slice(0, 10),
			amount: payout.amount,
		};
	});
