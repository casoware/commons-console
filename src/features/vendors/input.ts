import { z } from "zod";

const id = z.uuid(),
	userId = z.string().trim().min(1).max(128);
const line = z
	.string()
	.trim()
	.min(1)
	.max(120)
	.regex(/^[^\p{Cc}]+$/u);
const notes = z
	.string()
	.trim()
	.max(5000)
	.refine((x) => !x.includes("\0"));
const required = notes.refine(Boolean);
const amount = z.int().positive();
const day = z.iso.date().refine((x) => !x.startsWith("0000"));
const revision = z.int().nonnegative();
const version = { id, revision: revision.positive() };
export const confidential = z.strictObject({
	tax: notes,
	payment: notes,
	remittance: notes,
});
const profile = z.strictObject({
	displayName: line,
	legalName: line,
	categories: z.array(line).min(1).max(40),
	contacts: notes,
	preferred: notes,
	terms: notes,
	notes,
	assignments: notes,
	responsibleOfficeId: id.nullable(),
});
const evidence = z.discriminatedUnion("kind", [
	z.strictObject({ kind: z.literal("mail"), messageId: id }),
	z.strictObject({
		kind: z.literal("upload"),
		name: line,
		body: z
			.base64()
			.min(4)
			.max(6 * 1024 * 1024),
	}),
]);
export type Evidence = z.infer<typeof evidence>;
const coding = {
	invoiceNumber: line,
	description: required,
	serviceDate: day,
	dueDate: day.nullable(),
	cents: amount,
	fundId: id,
	accountId: id,
};
export const command = z.discriminatedUnion("action", [
	z.strictObject({
		action: z.literal("profile"),
		record: z.strictObject(version).optional(),
		profile,
	}),
	z.strictObject({
		action: z.literal("archive"),
		...version,
		active: z.boolean(),
	}),
	z.strictObject({
		action: z.literal("private"),
		id,
		revision,
		details: confidential,
	}),
	z.strictObject({
		action: z.literal("authority"),
		grantId: id,
		maximum: amount.nullable(),
		allowPreparer: z.boolean(),
		enabled: z.boolean(),
		revision,
	}),
	z.strictObject({ action: z.literal("conflict"), vendorId: id, userId }),
	z.strictObject({ action: z.literal("clear"), id }),
	z.strictObject({
		action: z.literal("draft"),
		kind: z.enum(["bill", "expense"]),
		vendorId: id,
		...coding,
		evidence,
	}),
	z.strictObject({
		action: z.literal("reimburse"),
		claimantId: userId,
		...coding,
		evidence,
	}),
	z.strictObject({
		action: z.literal("credit"),
		originalId: id,
		invoiceNumber: line,
		description: required,
		cents: amount,
		serviceDate: day,
		evidence,
	}),
	z.strictObject({
		action: z.literal("edit"),
		...version,
		...coding,
		evidence: evidence.optional(),
	}),
	z.strictObject({ action: z.literal("submit"), ...version }),
	z.strictObject({
		action: z.literal("review"),
		...version,
		decision: z.enum(["returned", "rejected"]),
		reason: required,
	}),
	z.strictObject({
		action: z.literal("approve"),
		...version,
		accountingDate: day,
		reason: notes,
		confirmed: z.literal(true),
	}),
	z.strictObject({
		action: z.literal("pay"),
		...version,
		accountingDate: day,
		paidOn: day,
		cents: amount,
		bankId: id,
		reference: line,
		method: z.enum(["check", "external"]),
	}),
]);
export type Command = z.infer<typeof command>;
export const selection = z.strictObject({
	vendorId: id.optional(),
	private: z.boolean().optional(),
	mail: z.boolean().optional(),
	messageId: id.optional(),
	search: z.string().trim().max(100).optional(),
});
export type Selection = z.infer<typeof selection>;
