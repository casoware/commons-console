// Files a person downloads from a public office: an assessment roll, deeds and
// sales, an index of recorded documents and what the state has on file. Every
// source is mapped. Nothing here knows one office's format.
import { z } from "zod";
import { bases, transferKinds } from "../ownership/model";
import { dates, from, maxColumns, note } from "./input";

export const publicUses = {
	parcels: "Assessment roll",
	transfers: "Deeds and sales",
	instruments: "Recorded documents",
	filings: "State filings",
};
export type PublicUse = keyof typeof publicUses;
const place = {
	parcel: "Parcel number",
	street: "Street address",
	lot: "Lot on the recorded map",
};
export const publicColumns = {
	parcels: {
		...place,
		taxOwner: "Owner of record",
		taxOwner2: "Second owner",
		taxMailing: "Tax bill address",
		class: "Property class",
		assessed: "Assessed value (USD)",
		year: "Roll year",
	},
	transfers: {
		...place,
		recorded: "Recording date",
		deedDate: "Deed date",
		closed: "Closing date",
		contract: "Contract date",
		instrument: "Instrument number",
		book: "Book and page",
		grantor: "Seller (grantor)",
		grantor2: "Second seller",
		grantee: "Buyer (grantee)",
		grantee2: "Second buyer",
		price: "Price (USD)",
		transferKind: "Kind of transfer",
		ordinary: "Ordinary sale between strangers",
		newHome: "New construction",
		buyerMailing: "Buyer's mailing address",
		memo: "Conditions or notes",
	},
	instruments: {
		documentKind: "Document type",
		recorded: "Recording date",
		instrument: "Instrument number",
		book: "Book and page",
		grantor: "From (grantor)",
		grantee: "To (grantee)",
		subject: "Subject",
		...place,
		related: "Documents it refers to",
		file: "File name in the library",
	},
	filings: {
		filed: "Filing date",
		filingKind: "Type of filing",
		number: "Number",
		address: "Address for legal papers",
		memo: "Notes",
	},
} satisfies Record<PublicUse, Record<string, string>>;
export type PublicColumn = {
	[K in PublicUse]: keyof (typeof publicColumns)[K];
}[PublicUse];
// One field can have another name in another kind of file.
export const publicLabel = (use: PublicUse, field: PublicColumn) =>
	(publicColumns[use] as Partial<Record<PublicColumn, string>>)[field] ?? field;
const fields = Object.assign({}, ...Object.values(publicColumns)) as Record<
	PublicColumn,
	string
>;
export const required: Record<PublicUse, PublicColumn[]> = {
	parcels: ["parcel", "taxOwner", "year"],
	transfers: ["grantee"],
	instruments: ["documentKind", "recorded"],
	filings: ["filed", "filingKind"],
};
const keys = <T extends string>(words: Record<T, string>) =>
	z.enum(Object.keys(words) as [T, ...T[]]);
const mapping = z.partialRecord(keys(fields), from);
export type PublicMapping = z.infer<typeof mapping>;

const row = z.int().positive();
// What the operator decided about one row.
export const rowChoice = z.union([
	z.strictObject({ row, skip: note }),
	z
		.strictObject({
			row,
			home: z.uuid().optional(),
			common: z.literal(true).optional(),
			kind: keys(transferKinds).optional(),
			// The owner on this row is the association under another name. Later
			// files know it then.
			alias: z.literal(true).optional(),
			// The transfer this row describes: one on record, one of an earlier row
			// of this file, or a new one.
			same: z.union([z.uuid(), row, z.literal("new")]).optional(),
		})
		.refine((r) => r.home || r.common || r.kind || r.same)
		.refine((r) => !(r.home && r.common))
		.refine((r) => !r.alias || r.common),
]);
export type RowChoice = z.infer<typeof rowChoice>;
export const publicPlan = z
	.strictObject({
		type: keys(publicUses),
		sheet: z.int().min(0).max(31),
		header: z.int().min(0).max(4998),
		dates: dates.optional(),
		mapping,
		// What kind of witness the file is. Only deeds and sales need it.
		basis: keys(bases).optional(),
		surnameFirst: z.literal(true).optional(),
		// Leaves out every row that matches no home, for a file of a whole street.
		strangers: z.literal("skip").optional(),
		rows: z
			.array(rowChoice)
			.max(2000)
			.refine((rows) => new Set(rows.map((r) => r.row)).size === rows.length)
			.optional(),
	})
	.refine(
		(p) =>
			(p.type === "transfers") === Boolean(p.basis) &&
			required[p.type].every((field) => p.mapping[field] !== undefined) &&
			Object.keys(p.mapping).every((field) =>
				Object.hasOwn(publicColumns[p.type], field),
			),
	);
export type PublicPlan = z.infer<typeof publicPlan>;

const day = z.iso.date().refine((d) => !d.startsWith("0000"));
const at = { home: z.uuid(), transfer: z.uuid() };
const person = {
	name: z.string().trim().min(1).max(200),
	kind: z.enum(["individual", "trust", "entity"]),
	// A person already on the roster, or null for a new one.
	match: z.uuid().nullable(),
	// The name as the deed has it, where the roster writes it another way.
	as: z.string().trim().min(1).max(200).optional(),
	// Somebody else has the same name. They are not the same.
	separate: z.literal(true).optional(),
};
// The roster after a transfer, one choice for each home.
export const titleChoice = z.union([
	z.strictObject({ ...at, keep: note }),
	z.strictObject({
		...at,
		// Included with others at once, without a look at each home. Only history
		// may be.
		bulk: z.literal(true).optional(),
		ends: z
			.array(
				z.strictObject({
					link: z.uuid(),
					on: day,
					transfer: z.uuid(),
					// A former owner who still lives there, or acts for the new owner.
					stay: z.enum(["occupant", "representative"]).optional(),
				}),
			)
			.max(20),
		starts: z
			.array(
				z.strictObject({
					...person,
					on: day,
					transfer: z.uuid(),
				}),
			)
			.max(20),
		// Owners in older deeds whom the roster does not know.
		past: z
			.array(
				z.strictObject({
					...person,
					on: day,
					transfer: z.uuid(),
					until: day,
					left: z.uuid(),
				}),
			)
			.max(60)
			.optional(),
		// Owners whose ownership began on another day than the roster says.
		corrected: z
			.array(z.strictObject({ link: z.uuid(), on: day, transfer: z.uuid() }))
			.max(20)
			.optional(),
	}),
]);
export type TitleChoice = z.infer<typeof titleChoice>;
export const titlePlan = z.strictObject({
	type: z.literal("titles"),
	homes: z
		.array(titleChoice)
		.min(1)
		.max(500)
		.refine((rows) => new Set(rows.map((r) => r.home)).size === rows.length),
});

// A named mapping. The headings let it follow columns that moved.
export const preset = z.strictObject({
	headings: z.array(z.string().max(4096)).max(maxColumns),
	mapping,
	dates: dates.optional(),
	basis: keys(bases).optional(),
	surnameFirst: z.literal(true).optional(),
});
export type Preset = z.infer<typeof preset>;
export const presetEdit = z.discriminatedUnion("action", [
	z.strictObject({
		action: z.literal("save"),
		name: z.string().trim().min(1).max(80),
		use: keys(publicUses),
		preset,
	}),
	z.strictObject({ action: z.literal("remove"), id: z.uuid() }),
]);
export type PresetEdit = z.infer<typeof presetEdit>;
// The saved mapping for the headings of this file, and the fields it lost.
export function matchHeadings(saved: Preset, headings: readonly string[]) {
	const plain = (text: string) =>
		text
			.toLowerCase()
			.replace(/[_:*\-\s]+/g, " ")
			.trim();
	const here = headings.map(plain);
	const before = saved.headings.map(plain);
	// The place among columns with the same heading decides between them.
	const move = (column: number) => {
		const name = before[column];
		if (!name) return here[column] === name ? column : -1;
		const nth = before.slice(0, column).filter((h) => h === name).length;
		return here.flatMap((h, i) => (h === name ? [i] : []))[nth] ?? -1;
	};
	const lost: PublicColumn[] = [];
	const mapping: PublicMapping = {};
	for (const [field, value] of Object.entries(saved.mapping) as [
		PublicColumn,
		PublicMapping[PublicColumn],
	][]) {
		if (value === undefined) continue;
		const moved =
			typeof value === "number"
				? move(value)
				: {
						...value,
						parts: value.parts.map((p) => ({ ...p, column: move(p.column) })),
					};
		if (
			typeof moved === "number"
				? moved < 0
				: moved.parts.some((p) => p.column < 0)
		)
			lost.push(field);
		else mapping[field] = moved;
	}
	return { mapping, lost };
}
// What a batch did, in the words of the summary.
export const publicCounts: Record<string, string> = {
	parcel: "New parcels",
	assessment: "New assessments",
	sold: "Owners changed since the earlier roll",
	transfer: "New transfers",
	joined: "Joined to a known transfer",
	instrument: "New recorded documents",
	entityFiling: "New filings",
	changed: "Changed since the last file",
	known: "Already recorded",
	linked: "References added",
	alias: "Names of the association added",
	pending: "Homes whose roster differs",
	applied: "Homes changed",
	kept: "Homes kept as they are",
	former: "Former owners added",
	corrected: "First days of ownership corrected",
};
