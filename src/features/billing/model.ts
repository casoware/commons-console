import { z } from "zod";
import { PublicError } from "#/lib/public-error";
import { roundCents } from "../accounting/journal";
import { limitedState } from "../outbound/model";

const id = z.uuid(),
	date = z.iso.date().refine((d) => !d.startsWith("0000")),
	cents = z.int().positive();
const short = z.string().trim().min(1).max(160);
const body = z.string().trim().min(1).max(1500);
const dates = z
	.array(date)
	.min(1)
	.max(48)
	.refine((values) => values.every((d, i) => !i || d > values[i - 1]));
export const policies = z.strictObject({
	prefix: z
		.string()
		.trim()
		.regex(/^[A-Za-z0-9-]{1,16}$/),
	title: short,
	terms: body,
	instructions: body,
	partial: z.boolean(),
	order: z.enum(["oldest", "listed"]),
	// Where late charges come in that order. Without a choice, by their date.
	late: z.enum(["dated", "first", "last"]).optional(),
});
export type Policy = z.infer<typeof policies>;
export const lateOrders = {
	dated: "By their date",
	first: "Before assessments",
	last: "After assessments that are due",
} as const;
export type Order = Pick<Policy, "order" | "late">;
export const chargeKinds = {
	annual: "Annual assessment",
	special: "Special assessment",
	closing: "Closing fee",
	transfer: "Transfer fee",
	form: "Form fee",
	other: "Miscellaneous",
	penalty: "Penalty",
	discount: "Discount",
	credit: "Credit",
} as const;
export const itemSchema = z.strictObject({
	kind: z.enum(Object.keys(chargeKinds) as (keyof typeof chargeKinds)[]),
	description: short,
	quantity: z.int().positive().max(1000000000),
	unitCents: cents,
	accountId: id,
	note: z.string().trim().max(300).optional(),
});
export type Item = z.infer<typeof itemSchema> & {
	// What the sheet of an import named as the invoice that a late fee is for.
	belongs?: string;
};
/** How an imported late fee is described, which has no kind of its own. */
export const importedLate = "Late fees";
/** Late fees from earlier records are an invoice, and bring no late charge. */
export const isImportedLate = (invoice: {
	imported: boolean;
	items: Pick<Item, "description">[];
}) =>
	invoice.imported &&
	invoice.items.every((item) => item.description.startsWith(importedLate));
export type Installment = { dueOn: string; cents: number };
export type Recipient = {
	id: string;
	name: string;
	email: string | null;
	address: string | null;
	// The address is that of their home, because they gave no other.
	atHome?: true;
};
export const reminderChoices = {
	none: "No follow-up reminders",
	manual: "Manual reminders only",
	policy: "Manual and adopted collection reminders",
} as const;
export type ReminderMode = keyof typeof reminderChoices;
export function remindersFor(invoice: {
	runId: string | null;
	imported: boolean;
	snapshot: Snapshot;
}): ReminderMode {
	if (invoice.imported) return "none";
	if (!invoice.runId) return "policy";
	return invoice.snapshot.reminderMode ?? "none";
}
export type Snapshot = {
	recipient: Recipient;
	association: string;
	remittance: string;
	policy: Policy;
	property: string | null;
	terms: string;
	delivery: string;
	reminders: string;
	reminderMode?: ReminderMode;
	logoDigest?: string;
};
const common = { issueDate: date, dueDates: dates, fundId: id };
export const draftSchema = z.strictObject({
	...common,
	payerId: id,
	propertyId: id.optional(),
	items: z
		.array(itemSchema)
		.min(1)
		.max(100)
		.refine((items) =>
			items.every((row) => row.kind !== "annual" && row.kind !== "special"),
		),
	terms: body.optional(),
	attachmentId: id.optional(),
});
export type Draft = z.infer<typeof draftSchema>;
export const runSchema = z.strictObject({
	...common,
	year: z.int().min(1000).max(9999),
	kind: z.enum(["annual", "special"]),
	description: short,
	expected: z.int().positive(),
	amount: cents,
	accountId: id,
	delivery: z.enum(["email", "postal", "preference"]),
	reminders: z.enum(["none", "manual", "policy"]),
	exclusions: z.record(id, short),
});
export type Run = z.infer<typeof runSchema>;
export type RunRow = {
	propertyId: string;
	property: string;
	skip: string | null;
	billed?: string;
	recipient: Recipient | null;
	delivery: string;
	issue: string | null;
};
export type RunPreview = {
	rows: RunRow[];
	count: number;
	total: number;
	fingerprint: string;
	installments: Installment[];
};
export const receiptKinds = {
	check: "Check",
	cash: "Cash",
	external: "External payment",
	apply: "Apply credit",
	refund: "Refund unapplied credit",
	writeoff: "Write-off",
	credit: "Credit memo",
	adjustment: "Adjustment",
} as const;
/** What a payment or credit is called, also the ones that nobody enters. */
export const kindLabel = (kind: PaymentInput["kind"] | "freed") =>
	kind === "provider"
		? "Online payment"
		: kind === "freed"
			? "Credit from a removed late charge"
			: receiptKinds[kind];
/** The ones that stand for money the association got. */
export const isPayment = (kind: PaymentInput["kind"] | "freed") =>
	["check", "cash", "external", "provider"].includes(kind);
/** The same for the people who pay. */
export const ownLabel = (kind: PaymentInput["kind"] | "freed") =>
	kind === "apply"
		? "Credit used for an invoice"
		: kind === "refund"
			? "Credit paid back"
			: kind === "credit"
				? "Credit"
				: kindLabel(kind);
const payment = {
	id,
	invoiceIds: z
		.array(id)
		.max(100)
		.refine((ids) => new Set(ids).size === ids.length),
	payerId: id,
	propertyId: id.optional(),
	fundId: id,
	amount: cents,
	// When the association got it. This decides whether it came on time.
	receivedOn: date,
	// The accounting date. The first open day from then on, if left out.
	postedOn: date.optional(),
	reference: short,
	accountId: id.optional(),
};
const receiptSchema = z.strictObject({
	...payment,
	kind: z.enum(Object.keys(receiptKinds) as (keyof typeof receiptKinds)[]),
});
export type Receipt = z.infer<typeof receiptSchema>;
export type PaymentInput = Omit<Receipt, "kind"> & {
	kind: Receipt["kind"] | "provider";
	// The most that an online payment puts on each invoice: what it reserved
	// there. The rest becomes credit.
	shares?: Record<string, number>;
};
// The reason becomes the reference of the reversal, which holds 120 characters.
const correction = { id, accountingDate: date, reason: short.max(120) };
export const issueAction = z.discriminatedUnion("action", [
	z.strictObject({
		action: z.literal("policy"),
		policy: policies,
		revision: z.int().nonnegative(),
	}),
	z.strictObject({ action: z.literal("draft"), id, draft: draftSchema }),
	z.strictObject({
		action: z.literal("edit"),
		id,
		revision: z.string().length(64),
		draft: draftSchema,
	}),
	z.strictObject({
		action: z.literal("discard"),
		id,
		revision: z.string().length(64),
	}),
	z.strictObject({
		action: z.literal("issue"),
		id,
		revision: z.string().length(64),
	}),
	z.strictObject({
		action: z.literal("send"),
		ids: z
			.array(id)
			.min(1)
			.max(1000)
			.refine((ids) => new Set(ids).size === ids.length),
		method: z.enum(["email", "postal"]),
		sentOn: date.optional(),
	}),
	z.strictObject({ action: z.literal("void"), ...correction }),
	z.strictObject({ action: z.literal("run"), id, run: runSchema }),
	z.strictObject({
		action: z.literal("issueRun"),
		id,
		fingerprint: z.string().length(64),
	}),
	z.strictObject({ action: z.literal("receipt"), payment: receiptSchema }),
	z.strictObject({ action: z.literal("reverse"), ...correction }),
	z.strictObject({
		action: z.literal("redate"),
		id,
		receivedOn: date,
		reason: short,
	}),
	z.strictObject({ action: z.literal("returned"), ...correction }),
	z.strictObject({ action: z.literal("undeposit"), ...correction }),
	// Names the payer of imported payments. Without a person, each goes to the
	// only owner of its home on that date.
	z.strictObject({
		action: z.literal("assign"),
		ids: z
			.array(id)
			.min(1)
			.max(1000)
			.refine((ids) => new Set(ids).size === ids.length),
		personId: id.optional(),
	}),
	z.strictObject({
		action: z.literal("deposit"),
		id,
		receiptIds: z
			.array(id)
			.min(1)
			.max(100)
			.refine((ids) => new Set(ids).size === ids.length),
		depositedOn: date,
		reference: short,
		bankId: id,
		// What a card or ACH processor kept. The bank got that much less.
		feeCents: z.int().positive().optional(),
	}),
]);
export type Change = z.infer<typeof issueAction>;
export const deliverySchema = z.strictObject({
	id,
	target: z.enum(["invoice", "receipt"]),
	targetId: id,
	method: z.enum(["email", "postal"]),
	sentOn: date.optional(),
	reviewed: z.boolean(),
});
export type Delivery = z.infer<typeof deliverySchema>;
export const deliveryStates = {
	queued: "Waiting to send",
	accepted: "Sent",
	recorded: "Mailed",
	uncertain: "Check whether it arrived",
	rejected: "Not sent",
	restricted: limitedState,
} as const;
export type DeliveryState = keyof typeof deliveryStates;
export const deliveryMethods = { email: "Email", postal: "Paper" } as const;
export class BillingError extends PublicError {}
export function requireBilling(
	ok: unknown,
	message = "Record unavailable. Check your access and refresh.",
): asserts ok {
	if (!ok) throw new BillingError(message);
}
export function itemCents(item: Item) {
	const amount = roundCents(
		BigInt(item.quantity) * BigInt(item.unitCents),
		1000n,
	);
	requireBilling(amount > 0, "A line must total at least one cent.");
	return ["discount", "credit"].includes(item.kind) ? -amount : amount;
}
export function total(values: number[]) {
	const result = Number(values.reduce((sum, n) => sum + BigInt(n), 0n));
	requireBilling(
		Number.isSafeInteger(result),
		"The total is outside the supported range.",
	);
	return result;
}
export function splitInstallments(
	amount: number,
	issueDate: string,
	dueDates: string[],
): Installment[] {
	requireBilling(
		amount >= dueDates.length && dueDates[0] >= issueDate,
		"Use a positive total and ascending due dates on or after issue.",
	);
	const base = BigInt(amount) / BigInt(dueDates.length);
	const remainder = amount % dueDates.length;
	return dueDates.map((dueOn, index) => ({
		dueOn,
		cents: Number(base) + Number(index < remainder),
	}));
}
/** What can be open on an invoice: an installment, or a late charge. */
export type Part = {
	invoiceId: string;
	position: number;
	// A late charge is due on the day it was added.
	dueOn: string;
	late: boolean;
	remaining: number;
};
/** What a payment that came in on a day covers first, next and last. */
export function inOrder<T extends Pick<Part, "invoiceId" | "dueOn" | "late">>(
	parts: T[],
	{ order, late }: Order,
	day: string,
) {
	const listed = [...new Set(parts.map((part) => part.invoiceId))];
	// A late charge that was added after the money came in waits for all else:
	// the payment may show that it should not exist.
	const rank = (part: T) =>
		part.late && part.dueOn > day
			? 3
			: late === "first"
				? Number(!part.late)
				: late === "last"
					? part.late
						? 1
						: part.dueOn <= day
							? 0
							: 2
					: 0;
	return [...parts].sort(
		(a, b) =>
			(order === "listed"
				? listed.indexOf(a.invoiceId) - listed.indexOf(b.invoiceId)
				: 0) ||
			rank(a) - rank(b) ||
			a.dueOn.localeCompare(b.dueOn),
	);
}
export function allocate(
	amount: number,
	targets: Part[],
	policy: Order & Pick<Policy, "partial">,
	day: string,
	shares?: Record<string, number>,
) {
	const rows = inOrder(targets, policy, day);
	const left = new Map(Object.entries(shares ?? {}));
	let excess = amount;
	const applied: { invoiceId: string; position: number; cents: number }[] = [];
	for (const row of rows) {
		requireBilling(row.remaining >= 0, "An installment is overallocated.");
		const most = shares ? (left.get(row.invoiceId) ?? 0) : row.remaining;
		const cents = Math.min(row.remaining, excess, most);
		if (!cents) continue;
		requireBilling(
			policy.partial || cents === row.remaining,
			"Partial installment payments are not enabled.",
		);
		applied.push({ invoiceId: row.invoiceId, position: row.position, cents });
		left.set(row.invoiceId, most - cents);
		excess -= cents;
	}
	return { applied, excess };
}
/** Of each invoice what is late and what comes next. Later installments wait. */
export const owedNow = <
	T extends { invoiceId: string; dueOn: string; position: number },
>(
	parts: T[],
	today: string,
) =>
	parts.filter(
		(part) =>
			part.dueOn <= today ||
			!parts.some(
				(one) =>
					one.invoiceId === part.invoiceId && one.position < part.position,
			),
	);
/** What is open of each part beside a payment that is under way. */
export function besides<T extends Part>(
	parts: T[],
	pending: number,
	policy: Order,
	day: string,
): T[] {
	let held = pending;
	const left = new Map<T, number>();
	for (const part of inOrder(parts, policy, day)) {
		const covered = Math.min(held, Math.max(0, part.remaining));
		held -= covered;
		left.set(part, part.remaining - covered);
	}
	return parts.map((part) => ({ ...part, remaining: left.get(part) ?? 0 }));
}
/**
 * What an automatic payment of the first open installment takes: all that is
 * due on the invoice by then, late charges included.
 */
export function nextDebit(parts: Part[], today: string) {
	const open = parts.filter((part) => part.remaining > 0);
	const first = open.find((part) => !part.late);
	if (!first) return null;
	const by = first.dueOn > today ? first.dueOn : today;
	return {
		...first,
		cents: total(
			open.filter((part) => part.dueOn <= by).map((part) => part.remaining),
		),
	};
}
