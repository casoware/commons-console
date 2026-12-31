import { z } from "zod";

const kind = z.enum(["official", "news"]),
	id = z.uuid(),
	ref = id.or(z.literal(""));
const at = z.iso.datetime().transform((s) => new Date(s));
export const edit = z.discriminatedUnion("action", [
	z.strictObject({
		action: z.literal("rule"),
		kind,
		description: z.string().trim().min(1).max(2000),
		email: z.boolean(),
		postal: z.boolean(),
	}),
	z.strictObject({
		action: z.enum(["approve", "withdraw", "mailed", "retry", "retire"]),
		id,
	}),
	z.strictObject({
		action: z.literal("draft"),
		kind,
		title: z
			.string()
			.trim()
			.min(1)
			.max(180)
			.regex(/^[^\r\n]+$/),
		body: z.string().trim().min(1).max(12000),
		audience: z.enum(["public", "homes", "owners", "residents", "meeting"]),
		section: z.string().trim().max(150),
		pinned: z.boolean(),
		urgent: z.boolean(),
		startsAt: at,
		expiresAt: at,
		mailboxId: ref,
		meetingId: ref,
	}),
]);
export type Edit = z.input<typeof edit>;
