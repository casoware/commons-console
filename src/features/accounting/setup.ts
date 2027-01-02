import { z } from "zod";

export const accountKinds = {
	asset: "Asset",
	liability: "Liability",
	equity: "Fund balance / equity",
	income: "Income",
	expense: "Expense",
};
/** Which way a type of account usually points: 1 for debits, -1 for credits. */
export const normalSide = (kind: keyof typeof accountKinds) =>
	kind === "asset" || kind === "expense" ? 1 : -1;
export const fundKinds = {
	operating: "Operating",
	reserve: "Reserve",
	restricted: "Restricted",
};

export const purposes = {
	cash: ["Cash at bank", "asset"],
	undeposited: ["Payments not deposited yet", "asset"],
	receivables: ["Owed by owners", "asset"],
	clearing: ["Held by the payment processor", "asset"],
	payables: ["Owed to vendors", "liability"],
	unapplied: ["Paid ahead by owners", "liability"],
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
// A row of the chart as a table: a new one, or what an existing one becomes.
const row = {
	...labels,
	active: z.boolean(),
	record: z.strictObject(version).optional(),
};
export const bankKinds = { checking: "Checking", savings: "Savings" };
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
	// Several accounts and funds, all or none of them.
	z.strictObject({
		operation: z.literal("chart"),
		accounts: z
			.array(
				z.strictObject({
					...row,
					kind: z.enum(
						Object.keys(accountKinds) as (keyof typeof accountKinds)[],
					),
					// An account at the bank gets a register of its own.
					bank: z
						.enum(Object.keys(bankKinds) as (keyof typeof bankKinds)[])
						.optional(),
				}),
			)
			.max(500),
		funds: z
			.array(
				z.strictObject({
					...row,
					kind: z.enum(Object.keys(fundKinds) as (keyof typeof fundKinds)[]),
				}),
			)
			.max(100),
	}),
	// Which accounts the application posts to, all or none of them.
	z.strictObject({
		operation: z.literal("map"),
		maps: z
			.array(
				z.strictObject({
					fundId: z.uuid(),
					purpose: z.enum(purposeKeys),
					accountId: z.uuid().nullable(),
					revision: z.int().nonnegative(),
				}),
			)
			.min(1)
			.max(500),
	}),
	z.strictObject({
		operation: z.literal("fiscal"),
		startMonth: z.int().min(1).max(12),
	}),
]);
export type SetupChange = z.infer<typeof changeSchema>;
