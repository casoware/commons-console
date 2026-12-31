import { z } from "zod";

const day = z.iso.date().refine((d) => !d.startsWith("0000"));
const ids = z.array(z.uuid()).max(80);
const text = z
	.string()
	.trim()
	.max(2400)
	.refine((v) => !v.includes("\0"));
export const transfer = z.strictObject({
	propertyId: z.uuid(),
	snapshot: z.string().length(64),
	effective: day,
	sellers: ids.min(1),
	buyers: ids.min(1),
	reason: text.refine(Boolean),
	followup: text,
	welcome: text.refine(Boolean),
	documents: ids,
	expires: day,
	confirmed: z.literal(true),
});
