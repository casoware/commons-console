import { z } from "zod";
export const labels = {
	finance: "Journal and billing",
	documents: "Document versions",
	mail: "Mailbox correspondence",
	history: "Migration originals and archive",
	offices: "Office terms and audit",
	ownership: "Ownership and public records",
	matters: "Matters with their logs and files",
	voting: "Votes, registers and certificates",
};
export type Scope = keyof typeof labels;
const scope = z.enum(Object.keys(labels) as Scope[]);
const date = z.iso.date().refine((x) => !x.startsWith("0000"));
const reason = z.string().trim().min(1).max(200);
const control = { scope, reason };
const id = z.uuid();
export const change = z.discriminatedUnion("kind", [
	z.strictObject({
		kind: z.literal("prepare"),
		scope,
		mailboxId: id.optional(),
		from: date,
		through: date,
	}),
	z.strictObject({
		kind: z.literal("adopt"),
		...control,
		days: z.int().positive().max(36500).nullable(),
	}),
	z.strictObject({ kind: z.literal("hold"), ...control }),
	z.strictObject({ kind: z.literal("release"), id, reason }),
	z.strictObject({
		kind: z.literal("dispose"),
		id,
		reason,
		digest: z.string().length(64),
	}),
]);
export type Change = z.infer<typeof change>;
