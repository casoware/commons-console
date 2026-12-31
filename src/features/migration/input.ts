import { z } from "zod";
export const maxRows = 5000;
export const maxColumns = 64;
export const maxSource = 16 * 1024 * 1024;
export const labels = {
	lot: "Lot ID",
	street: "Street address",
	name: "Owner name",
	source: "Source row ID",
	person: "Person ID",
	email: "Email",
	phone: "Phone",
	mailing: "Mailing address",
	starts: "Ownership start",
	amount: "Control amount (USD)",
};
export type Field = keyof typeof labels;
const column = z
	.int()
	.min(0)
	.max(maxColumns - 1);
export const mapping = z
	.strictObject({
		lot: column,
		street: column,
		name: column,
		source: column.optional(),
		person: column.optional(),
		email: column.optional(),
		phone: column.optional(),
		mailing: column.optional(),
		starts: column.optional(),
		amount: column.optional(),
	})
	.refine(
		(values) =>
			new Set(Object.values(values)).size === Object.values(values).length,
	);
export type Mapping = z.infer<typeof mapping>;
export const layout = z.strictObject({
	sheet: z.int().min(0).max(31),
	header: z
		.int()
		.min(0)
		.max(maxRows - 1),
	end: z.int().min(1).max(maxRows),
	mapping,
});
export type Layout = z.infer<typeof layout>;
export const note = z
	.string()
	.trim()
	.min(1)
	.max(200)
	.regex(/^[^\p{Cc}]+$/u);
const edited = (max: number) =>
	z
		.string()
		.trim()
		.min(1)
		.max(max)
		.regex(/^[^\p{Cc}]+$/u);
const common = { reason: note };
export const decision = z.discriminatedUnion("kind", [
	z.strictObject({ kind: z.literal("skip"), ...common }),
	z.strictObject({
		kind: z.literal("include"),
		...common,
		lot: edited(64),
		street: edited(500),
		name: edited(200),
		person: edited(128),
		match: z.uuid().nullable(),
	}),
]);
export type Decision = z.infer<typeof decision>;
export const intake = z.strictObject({
	label: note,
	kind: z.enum(["csv", "xlsx", "reference"]),
});
const count = z.int().min(0).max(maxRows);
export const controls = z.strictObject({
	records: count,
	lots: count,
	people: count,
	skipped: count,
	amount: z
		.string()
		.regex(/^-?\d{1,25}$/)
		.nullable(),
});
export type Controls = z.infer<typeof controls>;
const version = { id: z.uuid(), revision: z.int().positive() };
export const edit = z.discriminatedUnion("kind", [
	z.strictObject({ kind: z.literal("map"), id: z.uuid(), layout }),
	z.strictObject({
		kind: z.literal("decide"),
		...version,
		row: z.int().positive(),
		decision,
	}),
	z.strictObject({
		kind: z.literal("confirm"),
		...version,
		controls,
		snapshot: z.string().length(64),
	}),
]);
export type Edit = z.infer<typeof edit>;
