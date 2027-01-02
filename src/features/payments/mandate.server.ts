import { and, eq, isNotNull, isNull, sql } from "drizzle-orm";
import { db } from "#/db";
import { invoices, people, propertyRelationships } from "#/db/schema";
import { StripeProviderRejection } from "#/integrations/stripe/transport.server";
import { getApplicationEmail } from "#/lib/email.server";
import { formatAmount } from "../accounting/journal";
import {
	authorize,
	balances,
	emailConsent,
	lockBilling,
	logChange,
} from "../billing/context.server";
import { requireBilling } from "../billing/model";
import { today } from "../properties/access.server";
import { mailName, sentBy } from "../site/name.server";
import {
	merchantConfig,
	officer,
	payerAccess,
	pending,
	updateAttempt,
} from "./authorization.server";
import { debitDispatch, merchantId } from "./direct.server";
import { dayDistance } from "./model";
import { attemptParts, attempts, mandateNotices, mandates } from "./schema";
import { refreshPayment } from "./settle.server";

export const sendReminder = async (
	address: string,
	text: string,
	ref: string,
) => {
	const name = await mailName(db);
	return getApplicationEmail().sendEmail(
		{
			to: [{ address }],
			subject: `Upcoming automatic payment · ${name}`,
			text: [text, sentBy(name, "you set up automatic payments")].join("\n\n"),
		},
		{ kind: "billing.payment", ref },
	);
};
export async function runMandate(
	id: string,
	dispatch = debitDispatch,
	send = sendReminder,
) {
	const merchant = merchantId();
	if (!merchant) return;
	const work = await db.transaction(async (tx) => {
		const { actor, allowed, today: day } = await officer(tx, merchant);
		const [m] = await tx
			.select()
			.from(mandates)
			.where(
				and(
					allowed,
					eq(mandates.merchant, merchant),
					eq(mandates.id, id),
					isNull(mandates.cancelledAt),
					isNotNull(mandates.paymentMethod),
				),
			)
			.for("update");
		if (!m) return;
		const settings = await merchantConfig(tx, allowed);
		if (
			!settings?.settings.autopay ||
			m.revision !== settings.revision ||
			!settings.settings[m.method]
		)
			return;
		const [contact] = await tx
			.select({ email: people.email })
			.from(people)
			.where(
				and(
					allowed,
					payerAccess({ userId: m.userId }, sql`${m.relationshipId}::uuid`),
					eq(people.id, m.payerId),
					emailConsent(),
				),
			);
		if (!contact?.email || day > m.terms.until) return;
		const [bill] = await balances(tx, allowed, [m.invoiceId]);
		if (
			!bill ||
			bill.imported ||
			bill.propertyId !== m.propertyId ||
			!bill.remaining ||
			bill.voidEntryId
		)
			return;
		const [status] = await tx
			.select({ pending: pending() })
			.from(invoices)
			.where(and(allowed, eq(invoices.id, bill.id)));
		const part = bill.installments.find((i) => i.remaining > 0);
		if (
			!part ||
			status.pending ||
			part.remaining > m.terms.limit ||
			part.dueOn > m.terms.until
		)
			return;
		const days = dayDistance(day, part.dueOn);
		if (days === m.terms.noticeDays) {
			await lockBilling(tx, authorize(actor, "send"));
			const [notice] = await tx
				.insert(mandateNotices)
				.values({
					mandateId: id,
					dueOn: part.dueOn,
					amount: part.remaining,
					state: "uncertain",
				})
				.onConflictDoNothing()
				.returning();
			if (notice)
				return {
					kind: "notice" as const,
					notice,
					email: contact.email,
					number: bill.displayNumber,
					allowed,
					day,
				};
		}
		if (days !== 0) return;
		const [notice] = await tx
			.select()
			.from(mandateNotices)
			.where(
				and(
					allowed,
					eq(mandateNotices.mandateId, id),
					eq(mandateNotices.dueOn, part.dueOn),
					eq(mandateNotices.state, "accepted"),
				),
			);
		if (
			!notice?.sentOn ||
			dayDistance(notice.sentOn, day) < m.terms.noticeDays ||
			notice.amount !== part.remaining
		)
			return;
		const [attempt] = await tx
			.insert(attempts)
			.values({
				merchant,
				mandateId: id,
				userId: m.userId,
				revision: m.revision,
				invoiceId: m.invoiceId,
				propertyId: m.propertyId,
				relationshipId: m.relationshipId,
				payerId: m.payerId,
				method: m.method,
				amount: part.remaining,
				recovery: 0,
				dueOn: part.dueOn,
				returnUrl: "",
				state: "reserved",
			})
			.onConflictDoNothing()
			.returning();
		if (attempt) {
			await tx.insert(attemptParts).values({
				attemptId: attempt.id,
				invoiceId: attempt.invoiceId,
				cents: attempt.amount,
			});
			await logChange(tx, actor, "payment", attempt.id, "automatic", {
				mandateId: id,
			});
			return { kind: "debit" as const, attempt, m, allowed };
		}
	});
	if (!work) return;
	if (work.kind === "notice") {
		const result = await send(
			work.email,
			`${work.number} · ${formatAmount(work.notice.amount)} will be charged on ${work.notice.dueOn}. Cancel in Balances and payments before the due date.`,
			work.notice.id,
		);
		// Without a sent notice the payment is not taken on the due date.
		const held = result.outcome === "held";
		await db
			.update(mandateNotices)
			.set({
				state: held ? "restricted" : result.outcome,
				sentOn: held ? null : work.day,
			})
			.where(and(work.allowed, eq(mandateNotices.id, work.notice.id)));
		return;
	}
	const { attempt, m, allowed } = work;
	const [confirmed] = await db
		.select()
		.from(mandates)
		.where(
			and(
				allowed,
				eq(mandates.id, m.id),
				isNull(mandates.cancelledAt),
				payerAccess({ userId: m.userId }, mandates.relationshipId),
			),
		);
	if (!confirmed) {
		await db.transaction((tx) =>
			updateAttempt(tx, allowed, attempt, { state: "failed" }),
		);
		return;
	}
	let intent: string;
	try {
		intent = await dispatch(attempt, m);
	} catch (error) {
		if (error instanceof StripeProviderRejection)
			await db.transaction(async (tx) => {
				await updateAttempt(tx, allowed, attempt, { state: "failed" });
				await tx
					.update(mandates)
					.set({ cancelledAt: new Date() })
					.where(
						and(allowed, eq(mandates.id, m.id), isNull(mandates.cancelledAt)),
					);
			});
		throw error;
	}
	requireBilling(intent);
	const bound = await db.transaction((tx) =>
		updateAttempt(tx, allowed, attempt, { state: "processing", intent }),
	);
	return refreshPayment(bound);
}
export async function runMandates() {
	const merchant = merchantId();
	if (!merchant) return;
	const active = await db
		.select({ id: mandates.id })
		.from(mandates)
		.where(
			and(
				eq(mandates.merchant, merchant),
				isNull(mandates.cancelledAt),
				isNotNull(mandates.paymentMethod),
				sql`exists(select 1 from ${propertyRelationships} where ${propertyRelationships.id}=${mandates.relationshipId} and (${propertyRelationships.endsOn} is null or ${propertyRelationships.endsOn}>${today}))`,
			),
		);
	for (const m of active) await runMandate(m.id).catch(() => undefined);
}
