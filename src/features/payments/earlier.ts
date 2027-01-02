// The sheet of earlier balances: what the command writes for somebody to
// complete, and what it reads back. One row is a home, an invoice, a late fee
// on an invoice, or a month to charge.
import { z } from "zod";

export const sheetColumns = [
	"type",
	"home",
	"invoice",
	"line",
	"month",
	"into",
	"rule",
	"hold",
	"amount",
	"open",
	"issued",
	"due",
	"description",
	"note",
] as const;
/** What is read back. The other columns are there to help. */
export const taken = [
	"type",
	"home",
	"invoice",
	"line",
	"month",
	"into",
	"rule",
	"hold",
] as const;
export type SheetRow = Record<(typeof sheetColumns)[number], string>;

const reference = (prefix: string) =>
	z
		.string()
		.transform((value) => value.toUpperCase())
		.pipe(z.string().regex(new RegExp(`^${prefix}-[0-9A-Z]{4,12}$`)));
const empty = z.literal("");
const home = z.union([empty, reference("HOME")]);
const month = z.string().regex(/^[0-9]{4}-(0[1-9]|1[0-2])$/);
// Amounts, dates and descriptions are there to read. Nothing is taken from them.
const shape = z.object({
	home,
	invoice: z.union([empty, reference("INV")]),
	line: z.union([empty, z.string().regex(/^[1-9][0-9]{0,3}$/)]),
	month: z.union([empty, month]),
	into: z.union([empty, reference("INV")]),
	rule: z.union([
		empty,
		z
			.string()
			.transform((value) => value.toLowerCase())
			.pipe(z.enum(["yes", "no"])),
	]),
	hold: z.string().max(300),
});
const row = z.discriminatedUnion("type", [
	shape.extend({ type: z.literal("home"), home: reference("HOME") }),
	shape.extend({ type: z.literal("assessment"), invoice: reference("INV") }),
	shape.extend({ type: z.literal("fee"), invoice: reference("INV") }),
	shape.extend({
		type: z.literal("catchup"),
		invoice: reference("INV"),
		month,
	}),
	// Stays as it is.
	shape.extend({ type: z.literal("other") }),
]);
export type Decision = z.infer<typeof row> & { at: number };

/** Reads the completed sheet. Each problem names its row, as a sheet counts them. */
export function readDecisions(rows: Record<string, string>[]) {
	const decisions: Decision[] = [];
	const problems: string[] = [];
	const seen = new Map<string, number>();
	for (const [index, cells] of rows.entries()) {
		const at = index + 2;
		const values = Object.fromEntries(
			taken.map((name) => [name, (cells[name] ?? "").trim()]),
		);
		const parsed = row.safeParse({
			...values,
			type: values.type.toLowerCase(),
		});
		if (!parsed.success) {
			const [issue] = parsed.error.issues;
			problems.push(`Row ${at}: check “${issue?.path.join(" ") || "type"}”.`);
			continue;
		}
		const decision = { ...parsed.data, at };
		const { type, invoice, line, month } = decision;
		const key =
			type === "home"
				? decision.home
				: type === "fee"
					? `${type}/${invoice}/${line || 1}`
					: type === "catchup"
						? `${type}/${invoice}/${month}`
						: `${type}/${invoice}`;
		const first = type === "other" ? undefined : seen.get(key);
		if (first) {
			problems.push(`Row ${at}: repeats row ${first}.`);
			continue;
		}
		seen.set(key, at);
		decisions.push(decision);
	}
	return { decisions, problems };
}

/** The month that a description names, such as "late fee 2026-03". */
export const monthIn = (text: string) =>
	/(?<!\d)(\d{4}-(?:0[1-9]|1[0-2]))(?![\d])/.exec(text)?.[1] ?? "";
export const looksLate = (
	items: { description: string; accountId: string }[],
	accounts: ReadonlySet<string>,
) =>
	items.length > 0 &&
	items.every(
		(item) =>
			/\blate\b/i.test(item.description) || accounts.has(item.accountId),
	);
export const looksLegal = (items: { description: string }[]) =>
	items.every((item) =>
		/\b(legal|attorneys?|lawyers?|court)\b/i.test(item.description),
	);

/**
 * Says which late fee each payment on the old invoice paid: the installments and
 * the lines lie side by side, both from the earliest on.
 */
export function shareOut<
	L extends { cents: number },
	P extends { from: number; cents: number },
>(lines: L[], payments: P[]) {
	const shares: { line: L; payment: P; cents: number }[] = [];
	for (const payment of payments) {
		let start = 0;
		for (const line of lines) {
			const cents =
				Math.min(payment.from + payment.cents, start + line.cents) -
				Math.max(payment.from, start);
			if (cents > 0) shares.push({ line, payment, cents });
			start += line.cents;
		}
	}
	return shares;
}
