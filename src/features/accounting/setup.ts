import { z } from "zod";

export const accountKinds = {
	asset: "Asset",
	liability: "Liability",
	equity: "Fund balance / equity",
	income: "Income",
	expense: "Expense",
};
export const fundKinds = {
	operating: "Operating",
	reserve: "Reserve",
	restricted: "Restricted",
};

export const purposes = {
	cash: ["Cash at bank", "asset"],
	undeposited: ["Undeposited receipts", "asset"],
	receivables: ["Receivables", "asset"],
	clearing: ["Processor clearing", "asset"],
	payables: ["Payables", "liability"],
	unapplied: ["Unapplied payments", "liability"],
	balance: ["Fund balance", "equity"],
	assessments: ["Assessments", "income"],
	lateFees: ["Late fees", "income"],
	processorFees: ["Processor fees", "expense"],
} as const satisfies Record<
	string,
	readonly [string, keyof typeof accountKinds]
>;

export type Purpose = keyof typeof purposes;
export const purposeKeys = Object.keys(purposes) as Purpose[];

const labels = {
	code: z
		.string()
		.trim()
		.toUpperCase()
		.regex(/^[A-Z0-9][A-Z0-9.-]{0,19}$/),
	name: z
		.string()
		.trim()
		.min(1)
		.max(120)
		.regex(/^[^\p{Cc}]+$/u),
};
const version = { id: z.uuid(), revision: z.int().positive() };
export const changeSchema = z.discriminatedUnion("operation", [
	z.strictObject({
		operation: z.literal("account"),
		...labels,
		kind: z.enum(Object.keys(accountKinds) as (keyof typeof accountKinds)[]),
	}),
	z.strictObject({
		operation: z.literal("fund"),
		...labels,
		kind: z.enum(Object.keys(fundKinds) as (keyof typeof fundKinds)[]),
	}),
	z.strictObject({
		operation: z.literal("edit"),
		entity: z.enum(["account", "fund"]),
		...version,
		...labels,
		active: z.boolean(),
	}),
	z.strictObject({
		operation: z.literal("map"),
		fundId: z.uuid(),
		purpose: z.enum(purposeKeys),
		accountId: z.uuid().nullable(),
		revision: z.int().nonnegative(),
	}),
	z.strictObject({
		operation: z.literal("period"),
		startsOn: z.iso.date(),
		endsOn: z.iso.date(),
	}),
]);
export type SetupChange = z.infer<typeof changeSchema>;

// Compare civil dates without a time zone conversion. A year is named for its end.
export function fiscalYearEnd(date: string, month: number, day: number) {
	const suffix = `-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
	const year = Number(date.slice(0, 4)) + Number(date.slice(4) > suffix);
	return String(year).padStart(4, "0") + suffix;
}
