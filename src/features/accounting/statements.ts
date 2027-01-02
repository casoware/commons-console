import { z } from "zod";
import type { ExceptionReason } from "./simplefin";

const header = z.string().trim().min(1).max(100);
export const mappingSchema = z
	.strictObject({
		date: header,
		description: header,
		order: z.enum(["mdy", "dmy", "iso"]),
		amount: header.optional(),
		debit: header.optional(),
		credit: header.optional(),
		checkNumber: header.optional(),
		reference: header.optional(),
		balance: header.optional(),
		externalId: header.optional(),
		status: header.optional(),
	})
	.refine((m) =>
		m.amount ? !m.debit && !m.credit : Boolean(m.debit && m.credit),
	);
export type StatementMapping = z.infer<typeof mappingSchema>;
export const mappingColumns = {
	date: "Date",
	description: "Description",
	amount: "Signed amount",
	debit: "Money out",
	credit: "Money in",
	checkNumber: "Check number",
	reference: "Reference number",
	externalId: "Transaction ID",
	status: "Status",
	balance: "Running balance",
} satisfies Record<Exclude<keyof StatementMapping, "order">, string>;
type Draft = Partial<StatementMapping>;
const fields = Object.keys(mappingColumns) as (keyof typeof mappingColumns)[];
/** Says which column of the file a choice of columns reads twice. */
export function usedTwice(mapping: Draft) {
	const seen = new Map<string, string>();
	for (const key of fields) {
		const name = mapping[key];
		if (!name) continue;
		const other = seen.get(plainText(name));
		if (other)
			return `The column “${name}” is chosen twice, as “${other}” and as “${mappingColumns[key]}”. Each column can be one thing. Choose another one, or leave one of them out.`;
		seen.set(plainText(name), mappingColumns[key]);
	}
}
/**
 * The columns an earlier file was read with, for a file that has all of them.
 * What that file was read without comes from the suggestion, if its column is
 * still free.
 */
export function rememberedMapping(
	before: StatementMapping,
	{ columns, guess }: Pick<StatementColumns, "columns" | "guess">,
): Draft | undefined {
	const names = new Set(columns.map(plainText));
	if (
		usedTwice(before) ||
		fields.some((key) => before[key] && !names.has(plainText(before[key])))
	)
		return;
	const draft: Draft = { ...before };
	for (const key of [
		"externalId",
		"checkNumber",
		"reference",
		"balance",
	] as const)
		if (
			!draft[key] &&
			guess[key] &&
			!usedTwice({ ...draft, [key]: guess[key] })
		)
			draft[key] = guess[key];
	return draft;
}
/** The first choice that decides what the lines are and differs, in words. */
export function otherColumns(
	before: StatementMapping | null,
	now: StatementMapping | undefined,
) {
	if (!before || !now) return;
	const key = (
		["date", "description", "amount", "debit", "credit", "status"] as const
	).find((one) => plainText(before[one] ?? "") !== plainText(now[one] ?? ""));
	const again = "Choose the same again, or close this.";
	if (key)
		return `This file was added before with ${before[key] ? `“${before[key]}”` : "no column"} as “${mappingColumns[key]}”. ${again}`;
	if (before.order !== now.order)
		return `This file was added before with its dates read in another order. ${again}`;
}
// Inspecting reads the columns of a CSV before a mapping exists.
export const statementRequest = z
	.strictObject({
		bankId: z.uuid(),
		format: z.enum(["csv", "ofx"]),
		inspect: z.literal(true).optional(),
		mapping: mappingSchema.optional(),
		confirmation: z
			.string()
			.regex(/^[a-f0-9]{64}$/)
			.optional(),
		// Also fill in what lines that are here already lack.
		fill: z.literal(true).optional(),
	})
	.refine((input) =>
		input.inspect
			? input.format === "csv" && !input.mapping && !input.confirmation
			: (input.format === "csv") === Boolean(input.mapping),
	);
export type StatementRequest = z.infer<typeof statementRequest>;
export const maxBytes = 2 * 1024 * 1024;
export const lineSchema = z.strictObject({
	occurredOn: z.iso.date().refine((d) => !d.startsWith("0000")),
	cents: z.int().refine((n) => n !== 0),
	externalId: z.string().min(1).max(300).nullable(),
	description: z.string().trim().min(1).max(500),
	checkNumber: z.string().max(40).nullish(),
	reference: z.string().max(200).nullish(),
	pending: z.boolean(),
	rowNumber: z.int().positive(),
});
export type StatementLine = z.infer<typeof lineSchema>;
/** A line that cannot be a bank line, as its source wrote it, and why. */
export type SetAside = {
	lineKey: string;
	reason: ExceptionReason;
	occurredOn: string | null;
	amount: string;
	description: string;
};
/** A balance that the bank states for the last day of a month. */
export type MonthEnd = { day: string; cents: number };
export type StatementColumns = {
	columns: string[];
	// The columns that hold dates. A bank can list when a line was posted and
	// when it counts.
	dates: string[];
	sample: string[][];
	guess: Partial<StatementMapping>;
};
export type StatementPreview = {
	confirmation: string;
	check: StatementCheck;
	lines: StatementLine[];
	// Zero amounts. They move no money, so they are kept apart.
	aside: SetAside[];
	totalCents: number;
	bankSuffix?: string;
	// What the running balance says, when the file has one.
	balance?: {
		rows: number;
		wrong: number;
		monthEnds: MonthEnd[];
		// The last one in the file, if all of them agree.
		last?: MonthEnd;
	};
};
/** What a file can add to lines that are here already, where it is empty. */
export const fillable = {
	checkNumber: "check number",
	reference: "reference number",
	externalId: "transaction ID",
} as const;
export type Fillable = keyof typeof fillable;
/** What an import would do with each row, by its number in the file. */
export type StatementCheck = {
	outcomes: Record<number, "existing" | "advanced" | "review" | "new">;
	// The whole file was added before.
	before: boolean;
	// Why a file that was added before cannot be added this way.
	refusal?: string;
	// Lines that are here already and lack something the file has.
	missing: { lines: number } & Record<Fillable, number>;
	// The file was added before without its running balance.
	gains: boolean;
	// For each column with dates, how many rows are on the same day as a line of
	// the same amount that is here.
	pairs: { column: string; rows: number }[];
};

export const recordKinds = {
	fee: "Bank fee",
	interest: "Interest earned",
	transfer: "Transfer between our accounts",
	other: "Something else",
} as const;
export type RecordKind = keyof typeof recordKinds;
// How far apart two dates can be for the same event, and how late an entry
// can be recorded after the bank shows it.
export const nearDays = 3;
export const pairDays = 10;
export const lateDays = 31;
// How long a check can take to arrive.
export const checkDays = 120;

type Decided = {
	id: string;
	candidateId: string | null;
	resolution: string | null;
};
export const isUndecided = (row: Decided) =>
	Boolean(row.candidateId) && !row.resolution;
export const isOpen = (row: Decided) =>
	row.resolution === "distinct" || (!row.resolution && !row.candidateId);
export const isMerged = (row: Decided) =>
	row.resolution === "duplicate" || row.resolution === "advance";
/** A pending line that the application itself took for a posted one. */
export const isJoined = (
	row: Decided & { pending: boolean; decidedBy: string | null },
) => row.pending && row.resolution === "duplicate" && !row.decidedBy;
// Several sources can describe one bank line. Follow merges to the kept one.
export function keptLine<T extends Decided>(rows: Map<string, T>, row: T) {
	let current = row;
	for (let steps = 0; isMerged(current) && steps < rows.size; steps++) {
		const next = rows.get(current.candidateId ?? "");
		if (!next) break;
		current = next;
	}
	return current;
}

export const plainText = (value: string) =>
	value.trim().toLowerCase().replace(/\s+/g, " ");
export const noText = "No description";
const words = (value: string) =>
	plainText(value)
		.replace(plainText(noText), "")
		.split(/[^a-z0-9]+/)
		.filter((word) => word.length > 2);
type Numbered = {
	description: string;
	checkNumber?: string | null;
	// An earlier version wrote the number of a file behind the description.
	appended?: string | null;
};
/** The number of a check that only the description says. */
export const saidCheck = ({ description, appended }: Numbered) =>
	(
		/\b(?:check|chk|ck)\b[\s:.#·]*(?:(?:no|number)\b[\s:.#·]*)?(\d{2,})\b(?![/.,-]\d)/i.exec(
			description,
		)?.[1] ??
		appended ??
		undefined
	)?.replace(/^0+(?=\d)/, "");
/** The number of the check, from its own field or as the text says it. */
export const checkOf = (line: Numbered) =>
	line.checkNumber?.replace(/^0+(?=\d)/, "") || saidCheck(line);
/** Everything a line says, in one text to compare with. */
export const fullText = (line: Numbered) =>
	line.checkNumber
		? `${line.description} check ${checkOf(line)}`
		: line.description;
// Two checks for one amount are different events when their numbers differ.
export function differentChecks(a: string, b: string) {
	const number = (text: string) =>
		words(text).filter((word) => /^\d{3,}$/.test(word));
	const [left, right] = [number(a), number(b)];
	return (
		[a, b].every((text) => /\b(check|chk|ck)\b/i.test(text)) &&
		left.length > 0 &&
		right.length > 0 &&
		!left.some((word) => right.includes(word))
	);
}
export function compatibleText(a: string, b: string) {
	const left = words(a),
		right = words(b);
	return (
		!differentChecks(a, b) &&
		(!left.length || !right.length || left.some((word) => right.includes(word)))
	);
}
