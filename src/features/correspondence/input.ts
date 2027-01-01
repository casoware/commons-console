import { z } from "zod";
export const types = {
	property: "Property",
	person: "Person",
	submission: "Form or closing",
	vendor: "Vendor",
	payable: "Payable",
	invoice: "Invoice",
	resolution: "Board resolution",
	entry: "Journal entry",
	matter: "Matter",
};
const kind = z.enum(Object.keys(types) as (keyof typeof types)[]);
const id = z.uuid();
export const target = z.strictObject({ kind, id });
export const anchor = z.union([
	target,
	z.strictObject({ kind: z.literal("thread"), id }),
]);
export type Target = z.infer<typeof target>;
export type Anchor = z.infer<typeof anchor>;
const text = z
	.string()
	.trim()
	.min(1)
	.max(2000)
	.refine((v) => !v.includes("\0"));
export const query = z.strictObject({
	anchor,
	search: z.string().trim().max(120),
	category: kind,
});
export const command = z.discriminatedUnion("action", [
	z.strictObject({ action: z.literal("link"), target, thread: id }),
	z.strictObject({
		action: z.literal("log"),
		target,
		channel: z.enum(["telephone", "postal"]),
		direction: z.enum(["incoming", "outgoing"]),
		occurred: z.iso.date(),
		contact: text.max(250),
		summary: text,
		evidence: id.nullable(),
	}),
	z.strictObject({
		action: z.literal("withdraw"),
		target,
		thread: id.nullable(),
		id,
		reason: text,
	}),
]);
export type Query = z.infer<typeof query>;
export type Command = z.infer<typeof command>;
