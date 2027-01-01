import { z } from "zod";

const reason = z
	.string()
	.trim()
	.min(3)
	.max(500)
	.refine((value) => !/\p{Cc}/u.test(value));
export const mergePair = z
	.strictObject({ survivorId: z.uuid(), mergedId: z.uuid() })
	.refine((x) => x.survivorId !== x.mergedId);
export const mergeChange = z.discriminatedUnion("action", [
	z.strictObject({
		action: z.literal("merge"),
		survivorId: z.uuid(),
		mergedId: z.uuid(),
		// Of the rehearsal. Anything that changed since needs another look.
		digest: z.string().length(64),
		reason,
	}),
	z.strictObject({ action: z.literal("undo"), id: z.uuid(), reason }),
]);
export const mergeNames = z.strictObject({
	propertyId: z.uuid(),
	names: z.tuple([z.string().max(500), z.string().max(500)]),
});
