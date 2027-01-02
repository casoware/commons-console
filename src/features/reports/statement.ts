// A financial statement as data: what the screen, the PDF and the CSV all show.
import { z } from "zod";

export const reportTitles = {
	balance: "Balance sheet",
	income: "Income and expenses",
	cash: "Statement of cash flows",
	reserve: "Reserve fund activity",
	receivable: "Owed by owners, by age",
	payable: "Owed to vendors, by age",
	control: "Control accounts",
	trial: "Trial balance",
	ledger: "General ledger",
	reconciliation: "Bank reconciliation",
	payments: "Payments received",
	deposits: "Deposits and payouts",
	roll: "Assessment roll",
	fees: "Processor fees",
	vendors: "Paid to vendors",
} as const;
export type ReportId = keyof typeof reportTitles;
export const reportIds = Object.keys(reportTitles) as ReportId[];
export const reportGroups: [string, ReportId[]][] = [
	["Statements", ["balance", "income", "cash", "reserve"]],
	["Owed", ["receivable", "payable", "control"]],
	["Books", ["trial", "ledger", "reconciliation"]],
	["Lists", ["payments", "deposits", "roll", "fees", "vendors"]],
];
/** Reports about one day. The others are about a period. */
export const ofOneDay: ReportId[] = [
	"balance",
	"trial",
	"receivable",
	"payable",
	"control",
];
/** Reports about vendor bills, which take rights of their own. */
export const ofBills: ReportId[] = ["payable", "vendors"];
/** Reports that can show every fund in a column of its own. */
export const perFund: ReportId[] = ["balance", "income", "cash"];
export const comparisons = {
	prior: "Period before",
	year: "Year before",
	budget: "Budget",
} as const;
export type Comparison = keyof typeof comparisons;
/** What a report can be compared with. */
export const comparable: Partial<Record<ReportId, Comparison[]>> = {
	balance: ["prior", "year"],
	income: ["prior", "year", "budget"],
	cash: ["prior", "year"],
	reserve: ["prior", "year"],
};

const code = z.string().trim().min(1).max(20);
/** What somebody asks for. Accounts and funds go by their codes. */
export const statementRequest = z
	.strictObject({
		report: z.enum(reportIds),
		from: z.iso.date(),
		to: z.iso.date(),
		fund: code.optional(),
		compare: z.enum(["prior", "year", "budget"]).optional(),
		split: z.literal("funds").optional(),
		// What owners owe with one line for each home instead of each invoice, or
		// with one for each age and no names.
		per: z.enum(["home", "age"]).optional(),
		// The general ledger of one account, or the bank account of a
		// reconciliation that ends on the last day.
		account: code.optional(),
	})
	.refine((v) => v.from <= v.to);
export type StatementRequest = z.infer<typeof statementRequest>;

export type Column = {
	title: string;
	kind: "text" | "amount" | "share";
	// The days and the fund its amounts are from, to find the entries.
	from?: string;
	to?: string;
	fund?: string;
	// A zero is what somebody came to see, and is written out.
	zeros?: true;
};
export type Cell = string | number | null;
export type Line = {
	// A check is zero when the figures above agree with something else.
	kind: "section" | "line" | "subtotal" | "total" | "check";
	label: string;
	level?: number;
	cells?: Cell[];
	// Why it is here although it can be zero. Then the zero is written out.
	hint?: string;
	// What stands behind it.
	account?: string;
	// The code of its fund, where that is not the one of the column.
	fund?: string;
	entry?: string;
	invoice?: string;
	payable?: string;
};
export type Statement = {
	report: ReportId;
	association: string;
	title: string;
	period: string;
	basis: string;
	// What the first column names.
	about: string;
	columns: Column[];
	lines: Line[];
	notes: string[];
	// What it says without any lines, when that is not simply nothing.
	empty?: string;
	// Another report that holds what the last note is about.
	see?: StatementRequest;
	// The last line of every page: what day the figures are of.
	footer: string;
	// Owners get it too: a part of the packet of a closed period.
	owners?: true;
	// Why a statement that was kept no longer holds.
	outdated?: string;
};

const day = new Intl.DateTimeFormat("en-US", {
	dateStyle: "long",
	timeZone: "UTC",
});
export const longDay = (date: string) => day.format(new Date(date));
export const periodText = (from: string, to: string) =>
	from === to ? longDay(to) : `${longDay(from)} to ${longDay(to)}`;

/** An amount in a statement: negative in parentheses, nothing as a dash. */
export function amountText(cents: number) {
	if (!cents) return "–";
	const value = Math.abs(cents);
	const text = `${Math.floor(value / 100).toLocaleString("en-US")}.${String(value % 100).padStart(2, "0")}`;
	return cents < 0 ? `(${text})` : text;
}
export const emptyText = ({ empty }: Pick<Statement, "empty">) =>
	empty ?? "Nothing in this period.";
export const shareText = (share: number) => `${Math.round(share)}%`;
export function cellText(
	cell: Cell | undefined,
	column: Column,
	line?: Pick<Line, "hint" | "kind">,
) {
	if (cell === null || cell === undefined) return "";
	if (typeof cell === "string") return cell;
	if (column.kind === "share") return shareText(cell);
	return !cell && (column.zeros || line?.hint || line?.kind === "check")
		? "0.00"
		: amountText(cell);
}

/** The figures as a sheet: amounts as plain numbers in dollars. */
export function sheetOf(statement: Statement) {
	return {
		header: [
			statement.about,
			...statement.columns.map((column) => column.title),
		],
		rows: statement.lines.map((line) => [
			line.label,
			...statement.columns.map((column, index) => {
				const cell = line.cells?.[index] ?? "";
				return typeof cell === "number" && column.kind === "amount"
					? (cell / 100).toFixed(2)
					: typeof cell === "number"
						? shareText(cell)
						: cell;
			}),
		]),
	};
}
