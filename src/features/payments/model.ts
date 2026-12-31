import { z } from "zod";
import { roundCents } from "../accounting/journal";
import { chargeKinds, requireBilling, total } from "../billing/model";

const id = z.uuid(),
	date = z.iso.date(),
	text = z.string().trim().min(1).max(200),
	cents = z.int().positive().max(99999999),
	days = z.int().min(0).max(3650);
export const method = z.enum(["card", "us_bank_account"]);
export type Method = z.infer<typeof method>;
export const methodLabel = {
	card: "Credit or debit card · eligible wallets",
	us_bank_account: "ACH bank debit",
};
const recovery = z.strictObject({
	authority: text,
	pricing: text,
	through: date,
	flat: z.int().min(0),
	bps: z.int().min(0).max(10000),
	cap: cents,
	accountId: id,
});
const mandateTerms = z.strictObject({
	limit: cents,
	until: date,
	noticeDays: days.min(1),
	confirmed: z.literal(true),
});
export const checkoutSchema = z.strictObject({
	invoiceId: id,
	method,
	amount: cents,
	gross: cents,
	revision: z.int().positive(),
	terms: mandateTerms.optional(),
});
export type Checkout = z.infer<typeof checkoutSchema>;
export const configSchema = z.strictObject({
	card: z.boolean(),
	us_bank_account: z.boolean(),
	autopay: text.nullable(),
	cardRecovery: recovery.nullable(),
	bankRecovery: recovery.nullable(),
});
export type Config = z.infer<typeof configSchema>;
export function quote(
	settings: {
		cardRecovery:
			| (Omit<
					z.infer<typeof recovery>,
					"authority" | "pricing" | "accountId"
			  > & { accountId?: string })
			| null;
		bankRecovery:
			| (Omit<
					z.infer<typeof recovery>,
					"authority" | "pricing" | "accountId"
			  > & { accountId?: string })
			| null;
	},
	selected: Method,
	amount: number,
	today: string,
) {
	const rule =
		selected === "card" ? settings.cardRecovery : settings.bankRecovery;
	const active = rule && today <= rule.through ? rule : null;
	const fee = active
		? Math.min(
				active.cap,
				total([
					active.flat,
					roundCents(BigInt(amount) * BigInt(active.bps), 10000n),
				]),
			)
		: 0;
	return {
		fee,
		gross: total([amount, fee]),
		accountId: active?.accountId ?? null,
	};
}
const splitAction = z.strictObject({
	action: z.literal("split"),
	id,
	revision: z.int().nonnegative(),
	movement: z.string().min(1).max(256),
	invoiceCents: z.int().min(0).max(99999999),
	feeCents: z.int().min(0).max(99999999),
	reason: text,
	confirmed: z.literal(true),
});
export type Split = z.infer<typeof splitAction>;
export const paymentAction = z.discriminatedUnion("action", [
	splitAction,
	z.strictObject({
		action: z.literal("configure"),
		settings: configSchema,
		revision: z.int().nonnegative(),
	}),
	z.strictObject({ action: z.literal("match"), payoutId: id, bankLineId: id }),
	z.strictObject({ action: z.literal("review"), id }),
	z.strictObject({ action: z.literal("recheck"), id }),
]);
export type PaymentAction = z.infer<typeof paymentAction>;
export type Movement = {
	id: string;
	source: string;
	type: string;
	amount: number;
	fee: number;
	net: number;
};
export function summarize(parts: Movement[]) {
	requireBilling(
		new Set(parts.map((p) => p.id)).size === parts.length &&
			parts.every(
				(p) =>
					Number.isSafeInteger(p.net) && total([p.amount, -p.fee]) === p.net,
			),
		"Check provider movement details.",
	);
	return {
		gross: total(parts.map((p) => p.amount)),
		fee: total(parts.map((p) => p.fee)),
		net: total(parts.map((p) => p.net)),
	};
}
export const collectionsRule = z
	.strictObject({
		authority: text,
		dueDays: days.nullable(),
		grace: days,
		flat: cents.nullable(),
		bps: z.int().min(1).max(10000).nullable(),
		base: z.enum(["outstanding", "original"]),
		repeatDays: days.min(1).nullable(),
		cap: cents.nullable(),
		accountId: id.nullable(),
		reminder: days.min(1).nullable(),
		escalate: days.nullable(),
	})
	.refine(
		(r) =>
			!(r.flat && r.bps) && (!(r.flat || r.bps) || !!(r.accountId && r.cap)),
	);
export type Rule = z.infer<typeof collectionsRule>;
export const collectionAction = z.discriminatedUnion("action", [
	z.strictObject({
		action: z.literal("rule"),
		scope: z.union([
			z.literal("association"),
			id,
			z.enum(Object.keys(chargeKinds) as (keyof typeof chargeKinds)[]),
		]),
		rule: collectionsRule.nullable(),
		reason: text,
	}),
	z.strictObject({
		action: z.literal("hold"),
		id,
		kind: z.enum(["waiver", "dispute", "plan", "release"]),
		reason: text,
	}),
	z.strictObject({
		action: z.literal("assess"),
		id,
		preview: z.string().length(64),
	}),
	z.strictObject({
		action: z.literal("repeat"),
		id,
		frequency: z.enum(["monthly", "quarterly", "annually"]),
		next: date,
		through: date,
		dueDays: days,
	}),
	z.strictObject({ action: z.literal("stop"), id }),
	z.strictObject({
		action: z.literal("follow"),
		ids: z.array(id).min(1).max(200),
		method: z.enum(["email", "postal"]),
		sentOn: date.optional(),
	}),
]);
export type CollectionAction = z.infer<typeof collectionAction>;
export const dayDistance = (from: string, to: string) =>
	Math.round((Date.parse(to) - Date.parse(from)) / 86400000);
export const plusDays = (day: string, offset: number) =>
	new Date(Date.parse(day) + offset * 86400000).toISOString().slice(0, 10);
export function penalty(
	rule: Rule | undefined,
	original: number,
	outstanding: number,
	age: number,
	prior: number,
) {
	if (!rule?.cap || !rule.accountId || !outstanding || age <= rule.grace)
		return 0;
	const amount =
		rule.flat ??
		roundCents(
			BigInt(rule.base === "original" ? original : outstanding) *
				BigInt(rule.bps ?? 0),
			10000n,
		);
	return Math.max(0, Math.min(amount, rule.cap - prior));
}
export function bucket(daysLate: number) {
	return daysLate >= 120
		? "120+"
		: daysLate >= 90
			? "90–119"
			: daysLate >= 60
				? "60–89"
				: daysLate >= 30
					? "30–59"
					: daysLate > 0
						? "1–29"
						: "Current";
}
