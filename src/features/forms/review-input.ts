import { z } from "zod";
export const route = z.union([
	z.literal(""),
	z.string().regex(/^(person|mailbox):[^\s]{1,128}$/),
]);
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
]);
export type ReviewChange = z.infer<typeof reviewInput>;
export const followup = z.strictObject({
	token: z.string().regex(/^[a-f0-9]{64}$/),
	message: note.optional(),
});
