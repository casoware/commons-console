import { z } from "zod";

const header = z.string().trim().min(1).max(100);
export const mappingSchema = z
	.strictObject({
		date: header,
		description: header,
		order: z.enum(["mdy", "dmy", "iso"]),
		amount: header.optional(),
		debit: header.optional(),
		credit: header.optional(),
		externalId: header.optional(),
		status: header.optional(),
	})
	.refine((m) =>
		m.amount ? !m.debit && !m.credit : Boolean(m.debit && m.credit),
	);
export type StatementMapping = z.infer<typeof mappingSchema>;
export const statementRequest = z
	.strictObject({
		bankId: z.uuid(),
		format: z.enum(["csv", "ofx"]),
		mapping: mappingSchema.optional(),
		confirmation: z
			.string()
			.regex(/^[a-f0-9]{64}$/)
			.optional(),
	})
	.refine((input) => (input.format === "csv") === Boolean(input.mapping));
export const maxBytes = 2 * 1024 * 1024;
export const lineSchema = z.strictObject({
	occurredOn: z.iso.date().refine((d) => !d.startsWith("0000")),
	cents: z.int().refine((n) => n !== 0),
	externalId: z.string().min(1).max(300).nullable(),
	description: z.string().trim().min(1).max(500),
	pending: z.boolean(),
	rowNumber: z.int().positive(),
});
export type StatementLine = z.infer<typeof lineSchema>;
export type StatementPreview = {
	confirmation: string;
	lines: StatementLine[];
	totalCents: number;
	bankSuffix?: string;
};
