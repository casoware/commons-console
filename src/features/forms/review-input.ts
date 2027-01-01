import { z } from "zod";
export const route = z.union([
	z.literal(""),
	z.literal("everyone"),
	z.string().regex(/^(person|mailbox|office):[^\s]{1,128}$/),
]);
// Several people receive what is routed this way, so they also get the email
// without being chosen one by one.
export const shared = (value: string) =>
	value === "everyone" || value.startsWith("office:");
const note = z
	.string()
	.trim()
	.min(1)
	.max(4000)
	.refine((s) => !s.includes("\u0000"));
const base = { id: z.uuid(), version: z.int().positive() };
export const reviewInput = z.discriminatedUnion("action", [
	z.strictObject({
		...base,
		action: z.literal("assign"),
		route,
		dueOn: z.union([z.iso.date(), z.literal("")]),
	}),
	z.strictObject({
		...base,
		action: z.enum(["request", "reply", "approve", "deny"]),
		message: note,
	}),
	z.strictObject({ ...base, action: z.literal("resend") }),
	// `handler` is whom the screen showed, so the first of two people gets it.
	z.strictObject({
		...base,
		action: z.enum(["take", "release"]),
		handler: z.string().max(128),
	}),
]);
export type ReviewChange = z.infer<typeof reviewInput>;
export const followup = z.strictObject({
	token: z.string().regex(/^[a-f0-9]{64}$/),
	message: note.optional(),
});
