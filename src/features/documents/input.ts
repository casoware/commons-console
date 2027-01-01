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
		// One committee or officer. Without it the release goes to all of them.
		officeId: z.uuid().optional(),
	}),
	z.strictObject({
		action: z.literal("publish"),
		versionId: z.uuid(),
		releaseId: z.uuid(),
	}),
	z.strictObject({
		action: z.literal("withdraw"),
		versionId: z.uuid(),
		releaseId: z.uuid(),
		// Required to withdraw a release of a document another office keeps.
		reason: z
			.string()
			.trim()
			.min(1)
			.max(500)
			.regex(/^[^\p{Cc}\p{Cf}]*$/u)
			.optional(),
	}),
]);
export const openReleasesInput = z.strictObject({
	page: z.int().min(0).max(1000000),
	query: z.string().trim().max(256).optional(),
});
export type OpenReleasesInput = z.infer<typeof openReleasesInput>;
// Records that carry their own evidence. Each has its own right to open it.
export const evidenceKinds = [
	"recovery",
	"property",
	"journal",
	"statement",
	"invoice",
	"proxy",
	"contact",
	"task",
	"matter",
	"certificate",
] as const;
export type EvidenceKind = (typeof evidenceKinds)[number];
export const openEvidenceInput = z.strictObject({
	kind: z.enum(evidenceKinds),
});
const officeId = z.uuid().nullable();
export const keeperInput = z.strictObject({
	page: z.int().min(0).max(1000000),
	query: z.string().trim().max(256).optional(),
	office: z
		.union([z.uuid(), z.enum(["shared", "held", "unattended"])])
		.optional(),
});
export type KeeperInput = z.infer<typeof keeperInput>;
export const reassignInput = z.strictObject({
	documentIds: z.array(z.uuid()).min(1).max(100),
	officeId,
});
// The owning office travels in a header. "shared" means every office that
// manages documents.
export const shared = "shared";
export const ownerInput = z.union([
	z.uuid(),
	z.literal(shared).transform(() => null),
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
