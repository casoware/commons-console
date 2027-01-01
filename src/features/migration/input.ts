import { z } from "zod";

export const maxRows = 5000;
// Wide files are read whole. Columns without a field are ignored.
export const maxColumns = 512;
export const maxSource = 16 * 1024 * 1024;

const column = z
	.int()
	.min(0)
	.max(maxColumns - 1);
const plain = (max: number) =>
	z
		.string()
		.trim()
		.max(max)
		.regex(/^[^\p{Cc}]*$/u);
export const separators = [",", ";", "/", "-", "(", " "] as const;
export const joins = [" ", ", ", "-", ""] as const;
const part = z
	.strictObject({
		column,
		take: z.enum(["before", "after"]).optional(),
		at: z.enum(separators).optional(),
	})
	.refine((p) => !p.take === !p.at);
// Where a field comes from: one column, several joined or split columns, or a
// fixed value for the whole batch. `values` translates the words of the source.
export const from = z.union([
	column,
	z
		.strictObject({
			parts: z.array(part).max(6),
			join: z.enum(joins),
			otherwise: plain(200).min(1).optional(),
			values: z
				.record(z.string().max(200), z.string().min(1).max(64))
				.refine((v) => Object.keys(v).length <= 200)
				.optional(),
		})
		.refine((f) => f.parts.length || f.otherwise),
]);
export type From = z.infer<typeof from>;
export const dateOrders = {
	iso: "Year first or month by name (2026-03-31, 31 Mar 2026)",
	mdy: "Month first (3/31/2026)",
	dmy: "Day first (31/3/2026)",
};
export const dates = z.enum(["iso", "mdy", "dmy"]);
export type DateOrder = z.infer<typeof dates>;

export const labels = {
	street: "Street address",
	name: "Person name",
	relation: "Relationship",
	kind: "Party type",
	starts: "Start date",
	ends: "End date",
	email: "Email",
	phone: "Phone",
	mailing: "Mailing address",
	preference: "Contact preference",
	lot: "Lot ID",
	person: "Person ID",
	source: "Source row ID",
	amount: "Control amount (USD)",
};
export type Field = keyof typeof labels;
// A contact sheet often lists several people of one home in a single row.
export const personFields = [
	"name",
	"relation",
	"kind",
	"starts",
	"ends",
	"email",
	"phone",
	"mailing",
	"preference",
] as const;
const someone = z.strictObject({
	name: from,
	relation: from.optional(),
	kind: from.optional(),
	starts: from.optional(),
	ends: from.optional(),
	email: from.optional(),
	phone: from.optional(),
	mailing: from.optional(),
	preference: from.optional(),
});
export const mapping = z.strictObject({
	...someone.shape,
	street: from,
	name: from.optional(),
	lot: from.optional(),
	source: from.optional(),
	person: from.optional(),
	amount: from.optional(),
});
export type Mapping = z.infer<typeof mapping>;
const table = {
	sheet: z.int().min(0).max(31),
	header: z
		.int()
		.min(0)
		.max(maxRows - 1),
};
export const layout = z.strictObject({
	...table,
	end: z.int().min(1).max(maxRows),
	mapping,
	dates: dates.optional(),
	others: z.array(someone).min(1).max(3).optional(),
	sequence: z
		.strictObject({
			prefix: z.string().regex(/^[A-Za-z0-9-]{0,12}$/),
			start: z.int().min(0).max(999999),
		})
		.optional(),
	recipients: z.literal(true).optional(),
});
export type Layout = z.infer<typeof layout>;
export const note = plain(200).min(1);
const common = { reason: note };
export const kinds = {
	individual: "Individual",
	trust: "Trust",
	entity: "Company or other entity",
};
export const relations = {
	owner: "Owner or co-owner",
	tenant: "Tenant",
	occupant: "Other resident",
	former: "Former owner",
};
export const preferences = {
	email: "Email",
	postal: "Paper mail",
	both: "Email and paper mail",
	phone: "Phone call",
	text: "Text message",
	mobile: "Phone call or text message",
};
export type Kind = keyof typeof kinds;
export type Relation = keyof typeof relations;
export type Preference = keyof typeof preferences;
export const decision = z.discriminatedUnion("kind", [
	z.strictObject({ kind: z.literal("skip"), ...common }),
	z.strictObject({
		kind: z.literal("include"),
		...common,
		lot: plain(64),
		street: plain(500).min(1),
		name: plain(200),
		person: plain(128),
		match: z.uuid().nullable(),
		party: z.enum(["individual", "trust", "entity"]).optional(),
		relation: z.enum(["owner", "tenant", "occupant", "former"]).optional(),
		// When a former owner sold, if the source does not say.
		ends: z.iso.date().optional(),
		// Confirms one more owner beside the owners already on record.
		join: z.literal(true).optional(),
		// Somebody else has the same name or email address. They are not the same.
		separate: z.literal(true).optional(),
	}),
]);
export type Decision = z.infer<typeof decision>;
export const intake = z.strictObject({
	label: note,
	kind: z.enum(["csv", "xlsx", "reference"]),
});
const count = z
	.int()
	.min(0)
	.max(maxRows * 4);
export const controls = z.strictObject({
	records: count,
	lots: count,
	people: count,
	unowned: count,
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
	z.strictObject({ kind: z.literal("reopen"), ...version }),
]);
export type Edit = z.infer<typeof edit>;

export const uses = {
	roster: "Homes and people",
	records: "Charges, payments and other records",
	fees: "Processing fees of imported payments",
	accounts: "Chart of accounts",
	parcels: "Assessment roll",
	transfers: "Deeds and sales",
	instruments: "Recorded documents",
	filings: "State filings",
};
export type Use = keyof typeof uses;
// The mapping under construction, before anything is saved.
export const trial = z.strictObject({
	source: z.uuid(),
	...table,
	end: z.int().min(1).max(maxRows).optional(),
	dates: dates.optional(),
	mapping: z.record(z.string().max(32), from),
});
export type Trial = z.infer<typeof trial>;
