import { z } from "zod";
import { nextOccurrence, roundCents } from "../accounting/journal";
import type { Delivery, DeliveryState } from "../billing/model";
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
// One payment for what a home owes in a fund: this much on each invoice.
export const checkoutSchema = z.strictObject({
	parts: z
		.array(z.strictObject({ invoiceId: id, cents }))
		.min(1)
		.max(100)
		.refine(
			(parts) => new Set(parts.map((p) => p.invoiceId)).size === parts.length,
		),
	method,
	gross: cents,
	revision: z.int().positive(),
	// Permission to debit the installments of one of them that come later.
	automatic: z.strictObject({ invoiceId: id, terms: mandateTerms }).optional(),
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
		note: z.string().trim().max(300).optional(),
		// Nothing is charged for a day before this one.
		from: date,
		grace: days,
		flat: cents.nullable(),
		bps: z.int().min(1).max(10000).nullable(),
		base: z.enum(["outstanding", "original"]),
		// Again each month, or after so many days, while it stays open.
		monthly: z.boolean(),
		repeatDays: days.min(1).nullable(),
		// Also on balances from before the association moved here.
		imported: z.boolean(),
		cap: cents.nullable(),
		accountId: id.nullable(),
		reminder: days.min(1).nullable(),
		escalate: days.nullable(),
	})
	.refine(
		(r) =>
			!(r.flat && r.bps) &&
			!(r.monthly && r.repeatDays) &&
			(!(r.flat || r.bps) || !!r.accountId),
	);
export type Rule = z.infer<typeof collectionsRule>;
/** Why a late charge that was issued should not exist. */
export const removalCauses = {
	board: "Board error",
	ontime: "Paid on time",
	waived: "Waived by the board",
	other: "Other",
} as const;
/** What keeps an invoice out of follow-up, or ends that. */
export const holds = {
	waiver: "Do not charge late fees on this invoice",
	plan: "Payment plan",
	dispute: "Dispute",
	release: "Charge late fees and remind again",
} as const;
export type Hold = keyof typeof holds;
export const collectionAction = z.discriminatedUnion("action", [
	z.strictObject({
		action: z.literal("rule"),
		scope: z.union([
			z.literal("association"),
			id,
			z.enum(Object.keys(chargeKinds) as (keyof typeof chargeKinds)[]),
		]),
		rule: collectionsRule.nullable(),
		reason: z.string().trim().max(300),
	}),
	z.strictObject({
		action: z.literal("hold"),
		id,
		kind: z.enum(Object.keys(holds) as Hold[]),
		reason: text,
	}),
	z.strictObject({
		action: z.literal("remove"),
		id,
		cause: z.enum(Object.keys(removalCauses) as (keyof typeof removalCauses)[]),
		note: z.string().trim().max(80).optional(),
		// What was shown as paid on the charge, which becomes credit.
		paid: z.int().min(0),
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
/** When somebody was last reminded about an invoice, and how. */
export type Reminded = {
	at: Date;
	// The day it was mailed, for one on paper.
	on: string | null;
	method: Delivery["method"];
	// Kept back, because mail is limited.
	held: boolean;
	// Went out with a billing cycle, before the due date.
	cycle?: boolean;
};
/**
 * The newest reminder that went out or still will, from the log, newest first,
 * or from a billing cycle.
 */
export function lastReminder(
	log: {
		kind: string;
		reason: string;
		createdAt: Date;
		sentOn: string | null;
		delivery: DeliveryState | null;
	}[],
	cycle?: Reminded,
): Reminded | null {
	const last = log.find(
		(e) => e.kind === "reminder" && e.delivery && e.delivery !== "rejected",
	);
	if (!last || (cycle && cycle.at > last.createdAt)) return cycle ?? null;
	return {
		at: last.createdAt,
		on: last.sentOn,
		method: last.reason === "postal" ? "postal" : "email",
		held: last.delivery === "restricted",
	};
}
export const remindedDay = (last: Reminded) =>
	last.on ?? last.at.toLocaleDateString("en-CA");
/** Today or yesterday: another reminder is then worth a second thought. */
export const justReminded = (last: Reminded, today: string) =>
	dayDistance(remindedDay(last), today) <= 1;
export type PaidInstallment = {
	dueOn: string;
	cents: number;
	// What was paid on it, by the day the association got the money.
	paid: { day: string; cents: number }[];
};
/** What was still open at the end of a day, whenever the payments were entered. */
export const openOn = (part: PaidInstallment, day: string) =>
	total([
		part.cents,
		...part.paid.flatMap((one) => (one.day <= day ? [-one.cents] : [])),
	]);
type Repeats = Pick<Rule, "grace" | "monthly" | "repeatDays">;
/**
 * The days a late charge applies: the one after the grace, and then each time
 * it repeats. The cycle is its number, which one charge each can have.
 */
function* chargeDays(dueOn: string, rule: Repeats) {
	const first = plusDays(dueOn, rule.grace + 1);
	let day = first;
	for (let cycle = 0; ; cycle++) {
		yield { cycle, day };
		if (rule.monthly) day = nextOccurrence(first, day, "monthly");
		else if (rule.repeatDays) day = plusDays(day, rule.repeatDays);
		else return;
	}
}
/**
 * The late charges of an installment up to a day, each with what was open at the
 * end of the day before it applied. A payment counts from the day it was
 * received, so entering it later changes nothing.
 */
export function lateCycles(
	part: PaidInstallment,
	rule: Repeats,
	until: string,
) {
	const found: { cycle: number; day: string; open: number }[] = [];
	for (const at of chargeDays(part.dueOn, rule)) {
		if (at.day > until) break;
		const open = openOn(part, plusDays(at.day, -1));
		if (open > 0) found.push({ ...at, open });
	}
	return found;
}
/** What was open for one cycle of an installment. */
export function openFor(part: PaidInstallment, rule: Repeats, cycle: number) {
	for (const at of chargeDays(part.dueOn, rule))
		if (at.cycle === cycle) return openOn(part, plusDays(at.day, -1));
	return 0;
}
/** The first charge after a day, if the installment stays open. */
export function nextCharge(
	part: PaidInstallment,
	rule: Repeats,
	after: string,
	// Whether the rule may charge on this day.
	may: (at: { day: string }) => boolean,
) {
	for (const at of chargeDays(part.dueOn, rule))
		if (at.day > after && may(at)) return at;
}
/** The fee on an installment. Without a rule that names one there is none. */
export function penalty(
	rule: Rule | null | undefined,
	original: number,
	open: number,
	prior: number,
) {
	if (!rule?.accountId || open <= 0) return 0;
	const fee =
		rule.flat ??
		roundCents(
			BigInt(rule.base === "original" ? original : open) *
				BigInt(rule.bps ?? 0),
			10000n,
		);
	return rule.cap === null ? fee : Math.max(0, Math.min(fee, rule.cap - prior));
}
/** How long something is late, in the order of every aging report. */
export const buckets = [
	"Current",
	"1–29",
	"30–59",
	"60–89",
	"90–119",
	"120+",
] as const;
export function bucket(daysLate: number): (typeof buckets)[number] {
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
