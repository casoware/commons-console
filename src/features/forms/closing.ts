import { z } from "zod";

/** Who told the board about a closing. */
export const reporters = {
	title: "Title company",
	seller: "Seller",
	buyer: "Buyer",
	attorney: "Attorney",
	other: "Somebody else",
};
export type Reporter = keyof typeof reporters;
// What the board says about a closing, in the history of its submission.
export const closingSteps = [
	"recorded",
	"rescheduled",
	"not closed yet",
	"closed",
	"called off",
	"reopened",
] as const;
// Two closings of one home within this many days may be the same one.
export const nearDays = 42;

const id = z.uuid(),
	day = z.iso.date().refine((value) => !value.startsWith("0000"));
const text = (max: number) =>
	z
		.string()
		.trim()
		.max(max)
		.refine((value) => !value.includes("\0"));
const reason = text(1000).refine(Boolean, "Say why.");
export const closingInput = z.strictObject({
	propertyId: id,
	expectedOn: day,
	reporter: z.enum(Object.keys(reporters) as [Reporter, ...Reporter[]]),
	contact: text(200),
	email: z.union([z.literal(""), z.email().max(254)]),
	phone: text(60),
	buyers: text(500),
	notes: text(3000),
	threadId: id.nullable(),
	matterId: id.nullable(),
	// How many of what the fee of the closing request counts.
	units: text(7),
	// The board knows of the other one and records this one too.
	another: z.boolean(),
});
export type ClosingInput = z.infer<typeof closingInput>;
// `revision` is what the screen showed. It is 0 before the board said anything
// about a form that somebody sent.
const base = { id, revision: z.int().nonnegative() };
export const closingChange = z.discriminatedUnion("action", [
	z.strictObject({
		...base,
		action: z.literal("reschedule"),
		expectedOn: day,
		reason,
	}),
	z.strictObject({ ...base, action: z.literal("closed"), closedOn: day }),
	z.strictObject({ ...base, action: z.literal("wait") }),
	z.strictObject({ ...base, action: z.literal("off"), reason }),
	z.strictObject({ ...base, action: z.literal("reopen"), reason }),
]);
export type ClosingChange = z.infer<typeof closingChange>;
export const nearInput = z.strictObject({ propertyId: id, expectedOn: day });
