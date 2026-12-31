import { and, eq, isNull, or, sql } from "drizzle-orm";
import { db } from "#/db";
import { sendJobInTransaction } from "#/integrations/jobs/client.server";
import { environmentConnection } from "#/integrations/stripe/config.server";
import { API_VERSION } from "#/integrations/stripe/contract";
import { verifyStripeEvent } from "#/integrations/stripe/webhook.server";
import { requireBilling } from "../billing/model";
import { officer } from "./authorization.server";
import { merchantId } from "./direct.server";
import { attempts, processorEvents } from "./schema";
import { refreshPayment, refreshPayout } from "./settle.server";

const signals =
	/^(?:checkout\.session\.(?:completed|expired|async_payment_succeeded|async_payment_failed)|payment_intent\.(?:processing|succeeded|payment_failed|canceled)|charge\.(?:failed|succeeded|updated|refunded|dispute\.(?:created|updated|closed|funds_withdrawn|funds_reinstated))|refund\.(?:created|updated|failed)|payout\.(?:paid|failed|updated|reconciliation_completed))$/;
export async function receivePayment({ request }: { request: Request }) {
	const reply = (status: number) =>
		new Response(null, { status, headers: { "Cache-Control": "no-store" } });
	const merchant = merchantId();
	if (!merchant) return reply(503);
	let hint: typeof processorEvents.$inferInsert;
	try {
		const { event, bodySHA256 } = await verifyStripeEvent(
			request,
			environmentConnection(),
		);
		const obj = event.data.object;
		const supported =
			event.api_version === API_VERSION && signals.test(event.type);
		const target =
			"charge" in obj && (obj.object === "dispute" || obj.object === "refund")
				? obj.charge
				: "id" in obj
					? obj.id
					: null;
		const resource =
			typeof target === "string" &&
			/^[A-Za-z0-9_]{1,128}$/.test(target) &&
			supported
				? target
				: null;
		hint = {
			merchant,
			nativeId: event.id,
			digest: bodySHA256,
			kind: supported ? event.type : "ignored",
			resource,
		};
	} catch {
		return reply(400);
	}
	const event = hint;
	try {
		await db.transaction(async (tx) => {
			const [row] = await tx
				.insert(processorEvents)
				.values({ ...event, processedAt: event.resource ? null : new Date() })
				.onConflictDoNothing()
				.returning({ id: processorEvents.id });
			if (row && event.resource)
				await sendJobInTransaction(tx, "payments.event", { id: row.id });
		});
		return reply(200);
	} catch {
		return reply(503);
	}
}

export async function processEvent(id: string) {
	const merchant = merchantId();
	requireBilling(merchant);
	const [event] = await db
		.select()
		.from(processorEvents)
		.where(
			and(
				eq(processorEvents.id, id),
				eq(processorEvents.merchant, merchant),
				isNull(processorEvents.processedAt),
			),
		);
	if (!event?.resource) return {};
	const resource = event.resource;
	let attemptId: string | undefined;
	if (event.kind.startsWith("payout.")) await refreshPayout(merchant, resource);
	else {
		const bound = await db.transaction(async (tx) => {
			const { allowed } = await officer(tx, merchant);
			const [row] = await tx
				.select()
				.from(attempts)
				.where(
					and(
						allowed,
						eq(attempts.merchant, merchant),
						or(
							eq(attempts.session, resource),
							eq(attempts.intent, resource),
							eq(attempts.charge, resource),
						),
					),
				);
			return row;
		});
		if (bound) {
			await refreshPayment(bound);
			attemptId = bound.id;
		} else if (Date.now() - event.createdAt.getTime() < 300000)
			throw new Error("Pending payment binding");
	}
	await db
		.update(processorEvents)
		.set({ attemptId, processedAt: new Date() })
		.where(
			and(
				eq(processorEvents.id, id),
				eq(processorEvents.merchant, merchant),
				isNull(processorEvents.processedAt),
			),
		);
	return { bound: !!attemptId };
}
export async function retryEvents() {
	const merchant = merchantId();
	if (!merchant) return;
	const pending = await db
		.select({ id: processorEvents.id })
		.from(processorEvents)
		.where(
			and(
				eq(processorEvents.merchant, merchant),
				isNull(processorEvents.processedAt),
				sql`${processorEvents.createdAt}<now()-interval '10 minutes'`,
			),
		)
		.limit(100);
	for (const event of pending)
		await processEvent(event.id).catch(() => undefined);
}
