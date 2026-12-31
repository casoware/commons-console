import { z } from "zod";
import { note } from "./input";

export const categories = [
	"invoice",
	"credit",
	"opening",
	"journal",
	"payment",
	"vendor",
	"budget",
	"statement",
	"document",
	"notice",
	"request",
	"gap",
] as const;
export const columns = [
	"category",
	"id",
	"date",
	"label",
	"details",
	"lot",
	"person",
	"fund",
	"debit",
	"credit",
	"cents",
	"due",
	"attachment",
] as const;
const date = z.iso.date().refine((x) => !x.startsWith("0000"));
export const options = z.strictObject({
	strategy: z.enum(["opening", "full"]),
	cutover: date,
	agreement: note,
	sourceId: z.uuid(),
	plan: z.discriminatedUnion("type", [
		z.strictObject({
			type: z.literal("roster"),
			previewId: z.uuid(),
			kind: z.enum(["individual", "trust", "entity"]),
			effective: date.optional(),
		}),
		z.strictObject({
			type: z.literal("records"),
			sheet: z.int().min(0).max(31),
			header: z.int().min(0).max(4998),
			mapping: z.partialRecord(z.enum(columns), z.int().min(0).max(63)),
		}),
	]),
});
export type Options = z.infer<typeof options>;
export const confirmation = z.strictObject({
	snapshot: z.string().length(64),
	rows: z.int().positive(),
	debits: z.string().regex(/^\d+$/),
	attachments: z.int().min(0),
});
export type Confirmation = z.infer<typeof confirmation>;
export const historyAction = z.discriminatedUnion("kind", [
	z.strictObject({ kind: z.literal("preview"), options }),
	z.strictObject({ kind: z.literal("apply"), options, confirmation }),
	z.strictObject({ kind: z.literal("resolve"), id: z.uuid(), reason: note }),
]);
export type HistoryAction = z.infer<typeof historyAction>;
export type Totals = Omit<Confirmation, "snapshot"> & {
	counts: Record<string, number>;
	skipped: number;
	lots: number;
	people: number;
	credits: string;
	invoices: string;
};
