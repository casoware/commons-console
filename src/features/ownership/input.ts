import { z } from "zod";
import { instrumentKinds, transferKinds } from "./model";

const id = z.uuid();
const keys = <T extends string>(words: Record<T, string>) =>
	z.enum(Object.keys(words) as [T, ...T[]]);
const line = (max: number) =>
	z
		.string()
		.trim()
		.max(max)
		.regex(/^[^\p{Cc}]*$/u);
const empty = (max: number) => line(max).transform((v) => v || null);
const names = z
	.array(line(200))
	.max(20)
	.transform((all) => all.filter(Boolean));
const day = z.iso.date().refine((d) => !d.startsWith("0000"));
const maybe = day.or(z.literal("")).transform((v) => v || null);
const ref = id.or(z.literal("")).transform((v) => v || null);
const existing = z
	.strictObject({ id, revision: z.int().positive() })
	.optional();
export const command = z.discriminatedUnion("action", [
	z.strictObject({
		action: z.literal("kind"),
		id,
		revision: z.int().positive(),
		kind: keys(transferKinds),
	}),
	z.strictObject({
		action: z.literal("instrument"),
		existing,
		kind: keys(instrumentKinds),
		title: line(200).min(1),
		recordedOn: day,
		instrument: empty(80),
		book: empty(80),
		grantors: names,
		grantees: names,
		propertyId: ref,
		parcelId: ref,
		relatedId: ref,
		documentId: ref,
	}),
	// A parcel of a home, or association land when no home is given.
	z.strictObject({
		action: z.literal("parcel"),
		id: id.optional(),
		number: line(80).min(1),
		propertyId: ref,
		lot: empty(80),
		label: empty(200),
	}),
	z.strictObject({
		action: z.literal("entity"),
		revision: z.int().min(0),
		legalName: line(200).min(1),
		filingNumber: empty(80),
		formedOn: maybe,
		serviceAddress: empty(500),
	}),
	// Somebody checked the address for legal papers with the state today.
	z.strictObject({
		action: z.literal("confirm"),
		revision: z.int().positive(),
	}),
	z.strictObject({
		action: z.literal("filing"),
		filedOn: day,
		kind: line(200).min(1),
		number: empty(80),
		address: empty(500),
		memo: empty(1000),
		documentId: ref,
	}),
]);
export type Command = z.input<typeof command>;
export type Change = z.output<typeof command>;
