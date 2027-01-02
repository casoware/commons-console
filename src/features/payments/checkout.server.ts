import { randomUUID } from "node:crypto";
import { and, eq, inArray, isNull, sql } from "drizzle-orm";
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
import {
	allocate,
	besides,
	nextDebit,
	requireBilling,
	total,
} from "../billing/model";
import { homeInvoice } from "../billing/read.server";
import {
	merchantConfig,
	payerAccess,
	pending,
	updateAttempt,
} from "./authorization.server";
import { checkoutDispatch, merchantId } from "./direct.server";
import { type Checkout, quote } from "./model";
import { attemptParts, attempts, mandates } from "./schema";

const visible = (actor: Actor) =>
	sql<boolean>`${homeInvoice(actor)} and ${invoices.entryId} is not null and ${invoices.voidEntryId} is null`;
/** The invoices of one home and fund that a payment is for, open as of now. */
async function quoteInvoices(tx: Tx, actor: Actor, ids: string[]) {
	const grant = visible(actor);
	const bills = await balances(tx, grant, ids);
	const [first] = bills;
	requireBilling(
		first?.propertyId &&
			bills.length === ids.length &&
			bills.every(
				(bill) =>
					bill.propertyId === first.propertyId && bill.fundId === first.fundId,
			),
		"Pay for one home and fund at a time.",
	);
	const held = new Map(
		(
			await tx
				.select({ id: invoices.id, cents: pending() })
				.from(invoices)
				.where(and(grant, inArray(invoices.id, ids)))
		).map((row) => [row.id, row.cents]),
	);
	const relationships = await tx
		.select()
		.from(holders)
		.where(
			and(
				eq(holders.propertyId, first.propertyId),
				payerAccess(actor, holders.id),
			),
		)
		.orderBy(holders.id);
	// An owner pays what is from their time, or names them.
	const holder = relationships.find((link) =>
		bills.every(
			(bill) =>
				link.personId === bill.payerId ||
				(link.startsOn && link.startsOn <= bill.issueDate),
		),
	);
	const settings = await merchantConfig(tx, verified(actor));
	requireBilling(
		holder && settings && settings.merchant === merchantId() && !actor.officeId,
		"Online payments are unavailable.",
	);
	return {
		bills: bills.map((bill) => ({ ...bill, pending: held.get(bill.id) ?? 0 })),
		holder,
		settings,
	};
}
export async function homeMethods(actor: Actor) {
	return db.transaction(async (tx) => {
		const settings = await merchantConfig(tx, verified(actor));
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
		const rules = await policy(tx, verified(actor));
		const safe = (fee: NonNullable<typeof methods>["cardRecovery"]) =>
			fee && {
				flat: fee.flat,
				bps: fee.bps,
				cap: fee.cap,
				through: fee.through,
			};
		return {
			existing,
			// How a smaller amount spreads over what is open.
			policy: rules
				? {
						partial: rules.settings.partial,
						order: rules.settings.order,
						late: rules.settings.late,
					}
				: null,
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
	database = db,
) {
	const attempt = await database.transaction(async (tx) => {
		// Automatic payments keep a payment method for later.
		if (input.automatic)
			requireBilling(await hasConfirmed(tx, actor), confirmFirst);
		const { today } = await lockBilling(tx, verified(actor));
		const { bills, holder, settings } = await quoteInvoices(
			tx,
			actor,
			input.parts.map((part) => part.invoiceId),
		);
		const current = await policy(tx, verified(actor));
		const changed =
			"The available amount or terms changed. Refresh before paying.";
		requireBilling(
			settings.revision === input.revision &&
				settings.settings[input.method] &&
				current,
			changed,
		);
		// In the order of the invoice numbers, as the payment settles later.
		const parts = bills
			.map((bill) => {
				const cents =
					input.parts.find((part) => part.invoiceId === bill.id)?.cents ?? 0;
				const open = besides(bill.parts, bill.pending, current.settings, today);
				requireBilling(cents <= bill.remaining - bill.pending, changed);
				allocate(cents, open, current.settings, today);
				return { bill, cents, open };
			})
			.reverse();
		const amount = total(parts.map((part) => part.cents));
		const price = quote(settings.settings, input.method, amount, today);
		requireBilling(
			price.gross === input.gross,
			"Review the total before continuing.",
		);
		requireBilling(holder.personId);
		const common = {
			merchant: settings.merchant,
			invoiceId: parts[0].bill.id,
			userId: actor.userId,
			propertyId: holder.propertyId,
			relationshipId: holder.id,
			payerId: holder.personId,
			method: input.method,
			revision: input.revision,
		};
		const allowed = payerAccess(actor, sql`${holder.id}::uuid`);
		let mandateId: string | undefined;
		if (input.automatic) {
			const { invoiceId, terms } = input.automatic;
			const part = parts.find(({ bill }) => bill.id === invoiceId);
			requireBilling(
				part &&
					!part.bill.imported &&
					settings.settings.autopay &&
					!price.fee &&
					part.cents === nextDebit(part.open, today)?.cents &&
					part.open.some(
						(i) => i.remaining && i.dueOn > today && i.dueOn <= terms.until,
					) &&
					part.cents < part.bill.remaining &&
					!part.bill.pending,
				"Choose the first unpaid installment and review future dates and limits.",
			);
			mandateId = randomUUID();
			const [created] = await tx
				.insert(mandates)
				.values({ ...common, invoiceId, id: mandateId, terms })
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
				amount,
				recovery: price.fee,
				state: "reserved",
				returnUrl: new URL("/app/resident#billing", env.APP_BASE_URL).href,
			})
			.returning();
		await tx.insert(attemptParts).values(
			parts.map(({ bill, cents }) => ({
				attemptId: row.id,
				invoiceId: bill.id,
				cents,
			})),
		);
		await lockBilling(tx, allowed);
		await logChange(tx, actor, "payment", row.id, "reserve");
		return row;
	});
	let session: Awaited<ReturnType<typeof dispatch>>;
	try {
		session = await dispatch(attempt);
	} catch (error) {
		if (error instanceof StripeProviderRejection)
			await database.transaction(async (tx) => {
				await updateAttempt(tx, verified(actor), attempt, { state: "failed" });
				if (attempt.mandateId)
					await tx
						.update(mandates)
						.set({ cancelledAt: new Date() })
						.where(and(verified(actor), eq(mandates.id, attempt.mandateId)));
			});
		throw error;
	}
	await database.transaction((tx) =>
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
