import { z } from "zod";
export const areas = [
	"Backups and private files",
	"Ingress and domain",
	"Email and shared mailboxes",
	"Identity providers",
	"Bank feeds",
	"Card and bank payment processing",
] as const;
export const change = z.discriminatedUnion("action", [
	z.strictObject({
		action: z.literal("assign"),
		area: z.enum(areas),
		userId: z.string().trim().min(1).max(128),
	}),
	z.strictObject({
		action: z.literal("record"),
		kind: z.enum(["backup", "restore"]),
		at: z.iso.datetime(),
		verified: z.boolean(),
		nextDue: z.iso.date().or(z.literal("")),
		manifest: z
			.string()
			.trim()
			.regex(/^[a-f0-9]{64}$/)
			.or(z.literal("")),
	}),
]);
export type Change = z.infer<typeof change>;
