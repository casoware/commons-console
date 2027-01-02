import { z } from "zod";

// Liens, foreclosures and collections say what somebody owes. Only people who
// may see the accounts, or who were named, can open them.
export const kinds = {
	lien: "Lien",
	foreclosure: "Foreclosure",
	collection: "Collection",
	title: "Title or boundary question",
	filing: "Filing to make",
	legal: "Other legal matter",
	town: "Question for a public office",
	insurance: "Insurance claim",
	other: "Other issue",
};
export type Kind = keyof typeof kinds;
export const debts: Kind[] = ["lien", "foreclosure", "collection"];
export const statuses = {
	open: "Open",
	waiting: "Waiting on someone",
	closed: "Closed",
};
export const sensitivities = {
	board: "The board",
	officers: "The board and officers",
	named: "Named people only",
};
export const entryKinds = {
	note: "Note",
	call: "Call",
	letter: "Letter",
	email: "Email",
	filing: "Filing",
	hearing: "Hearing",
	decision: "Decision",
	question: "Question for counsel",
	answer: "Answer",
};
export const subjectKinds = {
	property: "Home",
	person: "Person",
	vendor: "Vendor or adviser",
	parcel: "Association land",
	instrument: "Recorded document",
};
export type SubjectKind = keyof typeof subjectKinds;
const keys = <T extends Record<string, string>>(words: T) =>
	z.enum(Object.keys(words) as [keyof T & string, ...(keyof T & string)[]]);

const id = z.uuid();
const plain = (max: number) =>
	z
		.string()
		.trim()
		.max(max)
		.refine((v) => !/[^\P{Cc}\n\r\t]/u.test(v));
const line = plain(200).refine((v) => !/[\r\n]/.test(v));
const day = z.iso.date().refine((d) => !d.startsWith("0000"));
const optionalDay = day.or(z.literal("")).transform((v) => v || null);
const files = z.array(id).max(10).default([]);
export const details = z.strictObject({
	title: line.min(1),
	kind: keys(kinds),
	sensitivity: keys(sensitivities),
	officeId: id.or(z.literal("")).transform((v) => v || null),
	summary: plain(4000),
});
const at = { id, revision: z.int().positive() };
export const command = z.discriminatedUnion("action", [
	z.strictObject({
		action: z.literal("open"),
		details,
		subjects: z
			.array(z.strictObject({ kind: keys(subjectKinds), id }))
			.max(20)
			.default([]),
	}),
	z.strictObject({ action: z.literal("edit"), ...at, details }),
	z.strictObject({
		action: z.literal("status"),
		...at,
		status: z.enum(["open", "waiting"]),
	}),
	z.strictObject({
		action: z.literal("close"),
		...at,
		outcome: line.min(1),
		note: plain(4000),
	}),
	z.strictObject({
		action: z.literal("link"),
		id,
		subject: z.strictObject({ kind: keys(subjectKinds), id }),
	}),
	z.strictObject({ action: z.literal("unlink"), id, subjectId: id }),
	z.strictObject({
		action: z.literal("entry"),
		id,
		kind: keys(entryKinds),
		occurredOn: day,
		// Who it came from, if not the person who writes it down.
		party: line,
		body: plain(8000).min(1),
		// An answer names its question and a correction the entry it corrects.
		refersTo: id.optional(),
		files,
	}),
	z.strictObject({
		action: z.literal("next"),
		id,
		title: line.min(1).max(180),
		dueOn: optionalDay,
	}),
	z.strictObject({
		action: z.literal("done"),
		id,
		taskId: id,
		revision: z.int().positive(),
		note: plain(2000).min(1),
	}),
	z.strictObject({
		action: z.literal("invite"),
		id,
		userId: z.string().min(1).max(128),
		role: line.min(1).max(80),
		write: z.boolean(),
		endsOn: optionalDay,
	}),
	z.strictObject({ action: z.literal("remove"), id, partyId: id }),
]);
export type Command = z.input<typeof command>;
export type Change = z.output<typeof command>;
export const query = z.strictObject({
	matter: id.optional(),
	// The board also shows what was closed lately.
	status: z.enum(["active", "closed", "board"]).default("active"),
	kind: keys(kinds).optional(),
	search: z.string().trim().max(120).default(""),
	// Matters about one record, for its own page.
	about: z.strictObject({ kind: keys(subjectKinds), id }).optional(),
});
export type Query = z.input<typeof query>;
export type Filter = z.output<typeof query>;
export const choiceQuery = z.strictObject({
	kind: keys(subjectKinds),
	search: z.string().trim().max(120),
});
export type ChoiceQuery = z.infer<typeof choiceQuery>;
