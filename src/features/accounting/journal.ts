import { z } from "zod";
import { purposeKeys } from "./setup";

export const manualKinds = {
	manual: "Manual entry",
	interest: "Interest",
	fee: "Bank fee",
	opening: "Opening balances",
	transfer: "Transfer",
	accrual: "Accrual",
	adjustment: "Accountant adjustment",
	recurring: "Recurring entry",
};
export const entryKinds = {
	...manualKinds,
	source: "Source transaction",
	reversal: "Reversal",
};
export type EntryKind = keyof typeof entryKinds;
// What an entry came from, for whoever reads the books.
const origins: Record<string, string> = {
	manual: "Entered by hand",
	occurrence: "Repeated entry",
	reversal: "Reversal",
	"bank-line": "Bank transaction",
	invoice: "Invoice",
	"late-charge": "Late charge",
	receipt: "Payment received",
	returned: "Returned payment",
	deposit: "Deposit",
	payout: "Online payout",
	processor: "Online payment",
	payable: "Vendor bill",
	"payable.payment": "Vendor payment",
	"payable.void": "Voided vendor record",
	migration: "Import",
};
export const origin = (source: string) =>
	origins[source] ?? source.replace(/[._-]+/g, " ");
const reference = z.string().trim().min(1).max(120);
const memo = z.string().trim().max(500).optional();
const uuid = z.uuid();
const date = z.iso.date().refine((value) => !value.startsWith("0000"));
const lineSchema = z
	.strictObject({
		fundId: uuid,
		accountId: uuid.optional(),
		purpose: z.enum(purposeKeys).optional(),
		side: z.enum(["debit", "credit"]),
		cents: z.int().positive(),
		propertyId: uuid.optional(),
		payerId: uuid.optional(),
		vendorId: uuid.optional(),
		memo,
	})
	.refine((line) => Boolean(line.accountId) !== Boolean(line.purpose));

const fields = {
	currency: z.literal("USD"),
	accountingDate: date,
	serviceDate: date.optional(),
	paymentDate: date.optional(),
	importDate: date.optional(),
	reference,
	memo,
	evidenceVersionId: uuid.optional(),
	lines: z.array(lineSchema).min(2).max(500),
	frequency: z.enum(["monthly", "quarterly", "annually"]).optional(),
};
export const entrySchema = z
	.strictObject({
		...fields,
		sourceType: z.string().regex(/^[a-z][a-z0-9._-]{0,63}$/),
		sourceId: z.string().trim().min(1).max(160),
		kind: z.enum(Object.keys(entryKinds) as EntryKind[]),
	})
	.refine((input) => (input.kind === "recurring") === Boolean(input.frequency));
export type EntryInput = Omit<z.infer<typeof entrySchema>, "kind"> & {
	kind: Exclude<EntryKind, "reversal">;
};
export type LineInput = EntryInput["lines"][number];

export const reverseSchema = z.strictObject({
	entryId: uuid,
	accountingDate: date,
	reference,
});
export const repeatSchema = z.strictObject({
	entryId: uuid,
	accountingDate: date,
});
export const manualSchema = z.strictObject({
	...fields,
	requestId: uuid,
	kind: z.enum(Object.keys(manualKinds) as (keyof typeof manualKinds)[]),
	lines: z
		.array(
			z.strictObject({
				fundId: uuid,
				accountId: uuid,
				side: z.enum(["debit", "credit"]),
				cents: z.int().positive(),
				memo,
			}),
		)
		.min(2)
		.max(500),
});

// What somebody enters with an amount and a date. The server writes the lines.
const place = z.strictObject({ bankId: uuid, fundId: uuid });
const quick = {
	requestId: uuid,
	accountingDate: date,
	cents: z.int().positive(),
};
export const quickSchema = z.discriminatedUnion("kind", [
	z.strictObject({
		kind: z.enum(["fee", "interest"]),
		...quick,
		...place.shape,
		accountId: uuid,
	}),
	z.strictObject({
		kind: z.literal("transfer"),
		...quick,
		from: place,
		to: place,
	}),
]);
export type Quick = z.infer<typeof quickSchema>;
type Place = { accountId: string; fundId: string };
/** The lines that move money, with both funds in balance. */
export function movingLines(
	from: Place,
	to: Place,
	cents: number,
): LineInput[] {
	return [
		{ ...to, side: "debit", cents },
		{ ...from, side: "credit", cents },
		...(from.fundId === to.fundId
			? []
			: ([
					{ fundId: from.fundId, purpose: "balance", side: "debit", cents },
					{ fundId: to.fundId, purpose: "balance", side: "credit", cents },
				] as const)),
	];
}

// A journal accepts exact cents only. Fractional cents from rate calculations
// are rounded to nearest, with ties away from zero, before constructing lines.
export function roundCents(numerator: bigint, denominator: bigint) {
	if (denominator <= 0n)
		throw new RangeError("A positive denominator is required.");
	const absolute = numerator < 0n ? -numerator : numerator;
	const rounded = (absolute * 2n + denominator) / (2n * denominator);
	if (rounded > BigInt(Number.MAX_SAFE_INTEGER))
		throw new RangeError("Amount exceeds the supported range.");
	return Number(numerator < 0n ? -rounded : rounded);
}

export function parseAmount(value: string) {
	const parts = /^(\d{1,14})(?:\.(\d{1,2}))?$/.exec(value.trim());
	if (!parts) return null;
	const cents =
		BigInt(parts[1]) * 100n + BigInt((parts[2] ?? "").padEnd(2, "0"));
	return cents > 0n && cents <= BigInt(Number.MAX_SAFE_INTEGER)
		? Number(cents)
		: null;
}

export function formatAmount(cents: bigint | number) {
	const value = BigInt(cents);
	const absolute = value < 0n ? -value : value;
	return `${value < 0n ? "−" : ""}$${(absolute / 100n).toLocaleString("en-US")}.${String(absolute % 100n).padStart(2, "0")}`;
}

export function balanceError(
	lines: readonly Pick<LineInput, "cents" | "side" | "fundId">[],
) {
	const totals = new Map<string, bigint>();
	for (const line of lines) {
		if (!Number.isSafeInteger(line.cents) || line.cents <= 0)
			return "Enter positive amounts with up to two decimal places.";
		const amount = BigInt(line.cents) * (line.side === "debit" ? 1n : -1n);
		totals.set(line.fundId, (totals.get(line.fundId) ?? 0n) + amount);
	}
	if (lines.length < 2 || [...totals.values()].some((value) => value !== 0n))
		return "Debits and credits must balance in every fund.";
	return null;
}

export function nextOccurrence(
	first: string,
	last: string,
	frequency: NonNullable<EntryInput["frequency"]>,
) {
	const months = { monthly: 1, quarterly: 3, annually: 12 }[frequency];
	const next = new Date(last);
	next.setUTCDate(1);
	next.setUTCMonth(next.getUTCMonth() + months + 1, 0);
	next.setUTCDate(Math.min(new Date(first).getUTCDate(), next.getUTCDate()));
	return next.toISOString().slice(0, 10);
}
