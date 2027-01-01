import { z } from "zod";
import { audiences } from "./audience";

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
/** What each kind of record is called on the website and in the library. */
export const categoryNames: Record<(typeof categories)[number], string> = {
	rules: "Rules and governing documents",
	policies: "Policies and guidelines",
	minutes: "Meeting minutes",
	budgets: "Budgets",
	insurance: "Insurance",
	contracts: "Contracts",
	forms: "Printable forms",
	other: "Other documents",
};
const date = z
	.union([
		z.iso.date().refine((value) => !value.startsWith("0000")),
		z.literal(""),
		// The server reads its input twice.
		z.null(),
	])
	.transform((value) => value || null);
const ordered = (
	x: Record<"effectiveOn" | "expiresOn" | "remindOn", string | null>,
) =>
	(!x.effectiveOn || !x.expiresOn || x.expiresOn > x.effectiveOn) &&
	(!x.remindOn || (!!x.expiresOn && x.remindOn < x.expiresOn));
// Comes with a file.
export const details = z
	.strictObject({
		category: z.enum(categories).optional(),
		effectiveOn: date,
		expiresOn: date,
		remindOn: date,
	})
	.refine(ordered);
// Nothing in a name may break a line or hide part of it.
export const name = z
	.string()
	.trim()
	.normalize("NFC")
	.min(1)
	.max(200)
	.regex(/^[^\\/\p{Cc}\p{Cf}]*$/u);
const ids = z.array(z.uuid()).max(500).default([]);
const folderId = z.uuid().nullable();
// Changes of the tree. None of them changes who can open a document.
export const treeInput = z.discriminatedUnion("action", [
	z.strictObject({ action: z.literal("create"), parentId: folderId, name }),
	z.strictObject({ action: z.literal("rename"), id: z.uuid(), name }),
	z
		.strictObject({
			action: z.literal("move"),
			folderIds: ids,
			documentIds: ids,
			to: folderId,
		})
		.refine((x) => x.folderIds.length + x.documentIds.length > 0),
	// One step up or down among the folders beside it.
	z.strictObject({
		action: z.literal("order"),
		id: z.uuid(),
		down: z.boolean(),
	}),
	z.strictObject({ action: z.literal("remove"), id: z.uuid() }),
	z
		.strictObject({
			action: z.literal("details"),
			versionId: z.uuid(),
			category: z.enum(categories),
			effectiveOn: date,
			expiresOn: date,
			remindOn: date,
		})
		.refine(ordered),
]);
export type TreeInput = z.input<typeof treeInput>;
// Either some documents, or a folder alone or with what has its audience inside.
export const audienceInput = z
	.strictObject({
		audience: z.enum(audiences),
		documentIds: ids,
		folderId: z.uuid().optional(),
		inside: z.boolean().default(false),
		// Of the review. Anything that changed since needs another look.
		digest: z.string().length(64).optional(),
	})
	.refine((x) => !!x.folderId !== x.documentIds.length > 0);
export type AudienceInput = z.input<typeof audienceInput>;
export const shareInput = z.discriminatedUnion("action", [
	z.strictObject({
		action: z.literal("share"),
		// The version that was on the screen.
		versionId: z.uuid(),
		propertyId: z.uuid(),
	}),
	z.strictObject({
		action: z.literal("revoke"),
		documentId: z.uuid(),
		propertyId: z.uuid(),
	}),
	// Opens the newest version to whoever can open an earlier one.
	z.strictObject({
		action: z.literal("renew"),
		versionId: z.uuid(),
		// The releases of earlier versions that were on the screen.
		releaseIds: z.array(z.uuid()).min(1).max(200),
	}),
	// A release that waits since before approval and publication were one step,
	// and the end of any single release.
	z.strictObject({ action: z.literal("publish"), releaseId: z.uuid() }),
	z.strictObject({ action: z.literal("withdraw"), releaseId: z.uuid() }),
]);
export type ShareInput = z.input<typeof shareInput>;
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
export const listInput = z.strictObject({
	page: z.int().min(0).max(1000000),
	documentId: z.uuid().optional(),
	category: z.enum(categories).optional(),
	query: z.string().trim().min(2).max(256).optional(),
	cursor: z.string().max(2048).optional(),
	due: z.boolean().optional(),
});
export type LibraryInput = z.infer<typeof listInput>;
export const views = [
	"shared",
	"open",
	"due",
	"checklist",
	"evidence",
] as const;
export type View = (typeof views)[number];
// What a page of the library shows. The path names folders and maybe a document.
export const browseInput = z.strictObject({
	path: z.string().max(4000).default(""),
	// What was open at this address, in case it has another one now.
	open: z.uuid().optional(),
	view: z.enum(views).optional(),
	q: z.string().trim().min(2).max(256).optional(),
	page: z.int().min(1).max(100000).default(1),
});
export type Browse = z.input<typeof browseInput>;
export const homesInput = z.strictObject({
	query: z.string().trim().max(120).default(""),
});
