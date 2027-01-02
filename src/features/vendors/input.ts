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
const upload = z.strictObject({
	name: line,
	body: z
		.base64()
		.min(4)
		.max(6 * 1024 * 1024),
});
const deadlines = {
	starts: day,
	ends: day.nullable(),
	expiresReminder: day.nullable(),
	renewOpens: day.nullable(),
	renewBy: day.nullable(),
	renewReminder: day.nullable(),
	cancelOpens: day.nullable(),
	cancelBy: day.nullable(),
	cancelReminder: day.nullable(),
};
const payment = {
	paidOn: day,
	cents: amount,
	bankId: id,
	reference: line,
	method: z.enum(["check", "external"]),
};
/** A check is called by its number, which is how its bank line is found. */
export const paymentName = (method: "check" | "external", reference: string) =>
	method === "check" && /^\d+$/.test(reference)
		? `Check ${reference}`
		: reference;
/** What an expense is called that was paid on the spot, without an invoice. */
export const paidNumber = (
	method: "check" | "external",
	reference: string,
	paidOn: string,
) => (method === "check" ? paymentName(method, reference) : `Paid ${paidOn}`);
export const command = z.discriminatedUnion("action", [
	z.strictObject({
		action: z.literal("bid"),
		vendorId: id,
		project: line,
		scope: required,
		basis: line,
		cents: amount,
		received: day,
	}),
	z.strictObject({
		action: z.literal("award"),
		bidId: id,
		resolutionId: id.nullable(),
		rationale: notes,
		...deadlines,
	}),
	// A contract that exists already, with or without what led to it.
	z.strictObject({
		action: z.literal("contract"),
		vendorId: id,
		project: line,
		scope: notes,
		basis: line,
		cents: amount,
		resolutionId: id.nullable(),
		rationale: notes,
		...deadlines,
		file: upload.optional(),
	}),
	z.strictObject({
		action: z.literal("record"),
		vendorId: id,
		bidId: id.nullable(),
		kind: z.enum(["insurance", "license", "tax", "agreement", "service"]),
		label: line,
		details: required,
		effective: day,
		expires: day.nullable(),
		remind: day.nullable(),
		replaces: id.nullable(),
		file: upload.optional(),
	}),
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
		// Goes on to whoever approves it.
		submit: z.boolean().optional(),
	}),
	z.strictObject({
		action: z.literal("reimburse"),
		claimantId: userId,
		...coding,
		evidence,
		// Goes on to whoever approves it.
		submit: z.boolean().optional(),
	}),
	z.strictObject({
		action: z.literal("credit"),
		originalId: id,
		invoiceNumber: line,
		description: required,
		cents: amount,
		serviceDate: day,
		evidence,
		// Goes on to whoever approves it.
		submit: z.boolean().optional(),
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
		...payment,
	}),
	// An expense that is paid already: the bill, its approval and the payment.
	z.strictObject({
		action: z.literal("spot"),
		// The same request twice records it once.
		requestId: id,
		vendorId: id,
		description: required,
		fundId: id,
		accountId: id,
		...payment,
		// It is not the one that looks like it.
		another: z.boolean(),
		evidence: upload.optional(),
	}),
	z.strictObject({
		action: z.literal("void"),
		...version,
		accountingDate: day,
		reason: line,
	}),
	z.strictObject({
		action: z.literal("voidPayment"),
		...version,
		paymentId: id,
		accountingDate: day,
		reason: line,
	}),
]);
export type Command = z.infer<typeof command>;
export const selection = z.strictObject({
	contracts: z.boolean().optional(),
	vendorId: id.optional(),
	private: z.boolean().optional(),
	mail: z.boolean().optional(),
	messageId: id.optional(),
	search: z.string().trim().max(100).optional(),
});
export type Selection = z.infer<typeof selection>;
