import { z } from "zod";
import { channels } from "./channels";

const kind = z.enum(["official", "news"]),
	id = z.uuid(),
	ref = id.or(z.literal(""));
const at = z.iso.datetime().transform((s) => new Date(s));
export const edit = z.discriminatedUnion("action", [
	z.strictObject({
		action: z.literal("approve"),
		id,
		channels: z
			.array(z.enum(channels))
			.min(1)
			.transform((picked) => channels.filter((one) => picked.includes(one))),
		// Empty sends from the address of the association.
		mailboxId: ref,
	}),
	z.strictObject({ action: z.enum(["withdraw", "retry"]), id }),
	z.strictObject({
		action: z.literal("mailed"),
		ids: z.array(id).min(1).max(2000),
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
		meetingId: ref,
	}),
]);
export type Edit = z.input<typeof edit>;
