import { z } from "zod";
import { route } from "./review-input";

const id = z.uuid(),
	day = z.iso.date().refine((value) => !value.startsWith("0000")),
	notes = z
		.string()
		.trim()
		.max(3000)
		.refine((value) => !value.includes("\0"));
const request = { id, version: z.int().positive() };
export const processing = z.discriminatedUnion("kind", [
	z.strictObject({
		kind: z.literal("verify"),
		...request,
		authority: notes.refine(Boolean),
		// Empty for a closing that the board recorded. There may be no file.
		evidenceId: id.nullable(),
		propertyId: id,
		payerId: id,
		route: route.refine(Boolean),
	}),
	z.strictObject({
		kind: z.literal("revoke"),
		...request,
		reason: notes.refine(Boolean),
	}),
	z.strictObject({
		kind: z.literal("issue"),
		...request,
		accountId: id,
		fundId: id,
		issue: day,
		due: day.nullable(),
		payerId: id,
		propertyId: id.nullable(),
		confirmed: z.literal(true),
	}),
	z.strictObject({
		kind: z.literal("prepare"),
		...request,
		asOf: day,
		documents: z.array(id).max(60),
		notes,
	}),
	z.strictObject({
		kind: z.literal("release"),
		...request,
		packet: id,
		confirmed: z.literal(true),
	}),
]);
export type Processing = z.infer<typeof processing>;
