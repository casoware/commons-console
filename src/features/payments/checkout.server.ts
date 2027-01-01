import { randomUUID } from "node:crypto";
import { and, eq, isNull, sql } from "drizzle-orm";
import { db } from "#/db";
import { propertyRelationships as holders, invoices } from "#/db/schema";
import { env } from "#/env";
import { StripeProviderRejection } from "#/integrations/stripe/transport.server";
import { type Actor, verified } from "../access/access-sql.server";
import { confirmFirst } from "../account/step-up";
import { hasConfirmed } from "../account/step-up.server";
import {
	balances,
	lockBilling,
	logChange,
	policy,
	type Tx,
} from "../billing/context.server";
import { allocate, requireBilling } from "../billing/model";
import { homeBilling } from "../billing/read.server";
import {
	merchantConfig,
	payerAccess,
	pending,
	updateAttempt,
} from "./authorization.server";
import { checkoutDispatch, merchantId } from "./direct.server";
import { type Checkout, quote } from "./model";
import { attempts, mandates } from "./schema";

const visible = (actor: Actor) =>
	sql<boolean>`${homeBilling(actor, invoices.propertyId, invoices.issueDate)} and ${invoices.entryId} is not null and ${invoices.voidEntryId} is null`;
async function quoteInvoice(tx: Tx, actor: Actor, invoiceId: string) {
	const grant = visible(actor);
	const [bill] = await balances(tx, grant, [invoiceId]);
	requireBilling(bill?.remaining && bill.propertyId);
	const remaining = bill.remaining;
	const [row] = await tx
		.select({ pending: pending() })
		.from(invoices)
		.where(and(grant, eq(invoices.id, invoiceId)));
	const [holder] = await tx
		.select()
		.from(holders)
		.where(
			and(
				eq(holders.propertyId, bill.propertyId),
				sql`${holders.startsOn}<=${bill.issueDate}`,
				payerAccess(actor, holders.id),
			),
		)
		.orderBy(holders.id)
		.limit(1);
	const settings = await merchantConfig(tx, verified(actor));
	requireBilling(
		row &&
			holder &&
			settings &&
			settings.merchant === merchantId() &&
			!actor.officeId,
		"Online payments are unavailable.",
	);
	return { bill, remaining, holder, settings, pending: row.pending };
}
export async function homeMethods(actor: Actor) {
	return db.transaction(async (tx) => {
		const settings = await merchantConfig(tx, verified(actor));
		const rows = await tx
			.select({
				id: invoices.id,
				pending: pending(),
				today: sql<string>`(statement_timestamp() at time zone (select timezone from association))::date::text`,
			})
			.from(invoices)
			.where(visible(actor));
		const existing = await tx
			.select({
				id: mandates.id,
				invoiceId: mandates.invoiceId,
				terms: mandates.terms,
				active: sql<boolean>`${mandates.paymentMethod} is not null`,
			})
			.from(mandates)
			.where(
				and(
					eq(mandates.userId, actor.userId),
					payerAccess(actor, mandates.relationshipId),
					isNull(mandates.cancelledAt),
				),
			);
		const methods =
			settings && settings.merchant === merchantId() ? settings.settings : null;
		const safe = (fee: NonNullable<typeof methods>["cardRecovery"]) =>
			fee && {
				flat: fee.flat,
				bps: fee.bps,
				cap: fee.cap,
				through: fee.through,
			};
		return {
			rows,
			existing,
			methods: methods && {
				card: methods.card,
				us_bank_account: methods.us_bank_account,
				autopay: !!methods.autopay,
				cardRecovery: safe(methods.cardRecovery),
				bankRecovery: safe(methods.bankRecovery),
				revision: settings.revision,
			},
		};
	});
}
export async function checkout(
	actor: Actor,
	input: Checkout,
	dispatch = checkoutDispatch,
) {
	const attempt = await db.transaction(async (tx) => {
		// Automatic payments keep a payment method for later.
		if (input.terms)
			requireBilling(await hasConfirmed(tx, actor), confirmFirst);
		const { today } = await lockBilling(tx, verified(actor));
		const { bill, remaining, pending, holder, settings } = await quoteInvoice(
			tx,
			actor,
			input.invoiceId,
		);
		const current = await policy(tx, verified(actor));
		requireBilling(
			settings.revision === input.revision &&
				settings.settings[input.method] &&
				input.amount <= remaining - pending &&
				current &&
				bill.installments,
			"The available amount or terms changed. Refresh before paying.",
		);
		allocate(input.amount, bill.installments, current.settings);
		const price = quote(settings.settings, input.method, input.amount, today);
		requireBilling(
			price.gross === input.gross,
			"Review the total before continuing.",
		);
		requireBilling(holder.personId);
		const common = {
			merchant: settings.merchant,
			invoiceId: input.invoiceId,
			userId: actor.userId,
			propertyId: holder.propertyId,
			relationshipId: holder.id,
			payerId: holder.personId,
			method: input.method,
			revision: input.revision,
		};
		const allowed = payerAccess(actor, sql`${holder.id}::uuid`);
		let mandateId: string | undefined;
		if (input.terms) {
			const terms = input.terms;
			requireBilling(
				!bill.imported &&
					settings.settings.autopay &&
					!price.fee &&
					input.amount ===
						bill.installments.find((i) => i.remaining)?.remaining &&
					bill.installments.some(
						(i) => i.remaining && i.dueOn > today && i.dueOn <= terms.until,
					) &&
					input.amount < remaining &&
					!pending,
				"Choose the first unpaid installment and review future dates and limits.",
			);
			mandateId = randomUUID();
			const [created] = await tx
				.insert(mandates)
				.values({ ...common, id: mandateId, terms })
				.onConflictDoNothing()
				.returning();
			requireBilling(
				created,
				"Cancel your prior authorization before setting up another.",
			);
			await logChange(tx, actor, "mandate", mandateId, "authorize");
		}
		const [row] = await tx
			.insert(attempts)
			.values({
				...common,
				mandateId,
				amount: input.amount,
				recovery: price.fee,
				state: "reserved",
				returnUrl: new URL("/app/resident#billing", env.APP_BASE_URL).href,
			})
			.returning();
		await lockBilling(tx, allowed);
		await logChange(tx, actor, "payment", row.id, "reserve");
		return row;
	});
	let session: Awaited<ReturnType<typeof dispatch>>;
	try {
		session = await dispatch(attempt);
	} catch (error) {
		if (error instanceof StripeProviderRejection)
			await db.transaction(async (tx) => {
				await updateAttempt(tx, verified(actor), attempt, { state: "failed" });
				if (attempt.mandateId)
					await tx
						.update(mandates)
						.set({ cancelledAt: new Date() })
						.where(and(verified(actor), eq(mandates.id, attempt.mandateId)));
			});
		throw error;
	}
	await db.transaction((tx) =>
		updateAttempt(
			tx,
			payerAccess(actor, sql`${attempt.relationshipId}::uuid`),
			attempt,
			{ session: session.id, state: "open" },
		),
	);
	requireBilling(session.url);
	const url = new URL(session.url);
	requireBilling(
		url.origin === "https://checkout.stripe.com" &&
			!url.username &&
			!url.password,
	);
	return url.href;
}
export async function cancelMandate(actor: Actor, id: string) {
	return db.transaction(async (tx) => {
		await lockBilling(tx, verified(actor));
		const [row] = await tx
			.update(mandates)
			.set({ cancelledAt: new Date() })
			.where(
				and(
					verified(actor),
					eq(mandates.userId, actor.userId),
					eq(mandates.id, id),
					isNull(mandates.cancelledAt),
				),
			)
			.returning({ id: mandates.id });
		requireBilling(row);
		await logChange(tx, actor, "mandate", id, "cancel");
		return "Cancelled";
	});
}
