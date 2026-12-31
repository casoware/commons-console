import { z } from "zod";
export const categories = [
	"rules",
	"policies",
	"minutes",
	"budgets",
	"insurance",
	"contracts",
	"forms",
	"other",
] as const;
export const audiences = [
	"public",
	"member",
	"board",
	"committee",
	"officer",
	"individual",
] as const;
const folder = z
	.string()
	.trim()
	.max(120)
	.refine((s) => !s.includes("\u0000"));
const date = z
	.union([
		z.iso.date().refine((value) => !value.startsWith("0000")),
		z.literal(""),
	])
	.transform((value) => value || null);
export const details = z
	.strictObject({
		category: z.enum(categories),
		folder,
		effectiveOn: date,
		expiresOn: date,
		remindOn: date,
	})
	.refine(
		(x) =>
			(!x.effectiveOn || !x.expiresOn || x.expiresOn > x.effectiveOn) &&
			(!x.remindOn || (x.expiresOn && x.remindOn < x.expiresOn)),
	);
export const releaseInput = z.discriminatedUnion("action", [
	z.strictObject({
		action: z.literal("approve"),
		versionId: z.uuid(),
		audience: z.enum(audiences),
		email: z.union([z.email().max(254), z.literal("")]),
	}),
	z.strictObject({
		action: z.enum(["publish", "withdraw"]),
		versionId: z.uuid(),
		releaseId: z.uuid(),
	}),
]);
export const listInput = z.strictObject({
	page: z.int().min(0).max(1000000),
	documentId: z.uuid().optional(),
	category: z.enum(categories).optional(),
	folder: folder.optional(),
	query: z.string().trim().min(2).max(256).optional(),
	cursor: z.string().max(2048).optional(),
	due: z.boolean().optional(),
});
export type LibraryInput = z.infer<typeof listInput>;
