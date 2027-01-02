import { z } from "zod";
import { checkOf, nearDays } from "../accounting/statements";
import { total } from "../billing/model";
import { dayDistance } from "../payments/model";
import type { Statement } from "./statement";

const id = z.uuid(),
	date = z.iso.date(),
	reason = z.string().trim().min(1).max(240);
export const filters = z
	.strictObject({ from: date, to: date, fundId: id.optional() })
	.refine((v) => v.from <= v.to);
export type Filters = z.infer<typeof filters>;
export const period = z.strictObject({
	kind: z.enum(["month", "year"]),
	endsOn: date,
});
// A statement is its dates and balances. File and evidence are optional.
// Bank lines and their matches come from the account itself.
export const reconciliation = z
	.strictObject({
		bankId: id,
		importId: id.optional(),
		evidenceId: id.optional(),
		startsOn: date,
		endsOn: date,
		opening: z.int(),
		closing: z.int(),
		// Register lines that the statement shows and no bank line explains.
		ticked: z.array(id).max(2000).optional(),
	})
	.refine((v) => v.startsOn <= v.endsOn);
export type StatementInput = z.infer<typeof reconciliation>;
// What somebody has started and not finished. Nothing when they give it up.
export const draft = z
	.strictObject({ bankId: id, statement: reconciliation.nullable() })
	.refine((v) => !v.statement || v.statement.bankId === v.bankId);
export type Draft = z.infer<typeof draft>;
export type Reconciliation = StatementInput & {
	matches: { transactionId: string; lineIds: string[] }[];
};
// Imported ledger rows that cleared before the move, settled together at a
// balance the bank stated. Rows the bank had not seen yet are left outstanding.
export const settlement = z.strictObject({
	bankId: id,
	through: date,
	balance: z.int(),
	outstanding: z.array(id).max(500),
	evidenceId: id.optional(),
});
export type Settlement = z.infer<typeof settlement>;
export const command = z.discriminatedUnion("action", [
	z.strictObject({
		action: z.literal("settle"),
		id,
		settlement,
		basis: reason,
		digest: z.string().length(64),
	}),
	z.strictObject({
		action: z.literal("reconcile"),
		id,
		statement: reconciliation,
		digest: z.string().length(64),
	}),
	z.strictObject({
		action: z.literal("reopen"),
		id,
		target: z.enum(["reconciliation", "period"]),
		reason,
	}),
	z.strictObject({
		action: z.literal("close"),
		id,
		period,
		digest: z.string().length(64),
	}),
	// Closes the period again, with its statements as the books are now.
	z.strictObject({ action: z.literal("renew"), id, closing: id }),
	z.strictObject({ action: z.enum(["approve", "publish", "withdraw"]), id }),
]);
export type Command = z.infer<typeof command>;
export type BookLine = {
	id: string;
	entryId: string;
	day: string;
	reference: string;
	type: string;
	party: string;
	/** What it is, in words: which invoices a deposit paid, which bill. */
	about?: string;
	clearedOn?: string | null;
	amount: number;
	matched?: string;
	/** The entry this one reverses. */
	reverses?: string | null;
	/** Cancelled by a linked reversal. The bank showed neither. */
	reversed?: boolean;
	/** What the payments of a deposit came to, and what a processor kept. */
	gross?: number;
	fee?: number;
	/** The bank accounts between which the entry only moves our own money. */
	between?: string[];
	/** Recorded after the statement ended, for a line the bank already shows. */
	later?: boolean;
};
export type BankLine = {
	id: string;
	day: string;
	description: string;
	amount: number;
	payoutEntry?: string;
	/** The number of a check, when the bank says it. */
	check?: string;
	pending?: boolean;
	sources?: string[];
	recorded?: string;
	/** No line of the bank: somebody saw the entry on the statement. */
	ticked?: boolean;
};
export type ExcludedLine = BankLine & { reason: string };
export type Reconciled = {
	bank: BankLine[];
	book: BookLine[];
	adjustments: BookLine[];
	unmatched: BankLine[];
	transit: BookLine[];
	checks: BookLine[];
	later?: BookLine[];
	/** Reversed before either side reached the bank. They offset each other. */
	voided?: BookLine[];
	excluded?: ExcludedLine[];
	expected: number;
	statementVariance: number;
	bookVariance: number;
	bookBalance: number;
	priorBalance: number;
	openingVariance: number;
};
function sum(rows: { amount: number }[]) {
	return total(rows.map((r) => r.amount));
}
const words = (s: string) =>
	s
		.toLowerCase()
		.split(/[^a-z0-9]+/)
		.filter((w) => w.length > 2);
// Words that say what kind of line it is, not whose.
const generic = new Set(
	"ach and association bank card charge check checks credit debit deposit deposits dues entry fee fees for from incoming inv invoice invoices line mobile number online outgoing paid payment payments posted receipt ref reference returned savings checking the transaction transfer withdrawal xfer january february march april may june july august september october november december jan feb mar apr jun jul aug sep sept oct nov dec".split(
		" ",
	),
);
type Likeness = { reasons: string[]; named: boolean; days: number };
const likeness = ({ reasons, named, days }: Likeness) => [
	reasons.includes("Check") ? 0 : 1,
	days ? 1 : 0,
	named ? 0 : 1,
	Math.abs(days),
];
/**
 * Which of two entries a bank line more likely is: the one with the number of
 * its check, then one of the same day, then one that names the same payer or
 * payee, then the nearest day. Zero if nothing of this tells them apart.
 */
export function compareLikeness(a: Likeness, b: Likeness) {
	const other = likeness(b);
	return likeness(a).reduce(
		(order, value, index) => order || value - other[index],
		0,
	);
}
/**
 * The register entries that equal a bank line, the likeliest first. `days`
 * counts from the bank's date, and is negative for an entry recorded before it.
 */
export function suggest(row: BankLine, book: BookLine[]) {
	const candidates = book.filter(
		(b) =>
			!b.matched &&
			!b.reversed &&
			(!row.payoutEntry || row.payoutEntry === b.entryId),
	);
	const entries = new Map<string, BookLine[]>();
	for (const b of candidates)
		entries.set(b.entryId, [...(entries.get(b.entryId) ?? []), b]);
	const groups = [...entries.values()].filter((g) => g.length > 1);
	const values = [...groups, ...candidates.map((b) => [b])].filter(
		(g) => sum(g) === row.amount,
	);
	const description = words(row.description);
	return values
		.map((lines) => {
			const item = lines[0];
			const reasons = [];
			if (item.entryId === row.payoutEntry) reasons.push("Payout");
			// The same number on a check settles it. Another number speaks against.
			const number = checkOf({ description: item.reference });
			const otherCheck = !!row.check && !!number && number !== row.check;
			if (row.check && number === row.check) reasons.push("Check");
			const shared = (text: string) =>
				words(text).filter((w) => description.includes(w) && !generic.has(w));
			const reference = shared(item.reference);
			const party = shared(item.party);
			if (reference.length) reasons.push("Reference");
			if (party.length) reasons.push("Counterparty");
			if (Math.abs(dayDistance(item.day, row.day)) <= nearDays)
				reasons.push("Date");
			if (lines.length > 1) reasons.push("Split");
			return {
				lines,
				reasons,
				// An imported entry has the name only in its reference.
				named: [...reference, ...party].some((w) => /^[a-z]+$/.test(w)),
				otherCheck,
				days: dayDistance(row.day, item.day),
			};
		})
		.sort(
			(a, b) =>
				Number(a.otherCheck) - Number(b.otherCheck) ||
				compareLikeness(a, b) ||
				b.reasons.length - a.reasons.length,
		);
}
// An entry and its reversal cancel out when the bank never showed either.
function offsetting(open: BookLine[]) {
	return open
		.filter((line) => line.reverses)
		.map((line) => line.entryId)
		.filter((id, index, all) => all.indexOf(id) === index)
		.flatMap((id) => {
			const original = open.find((line) => line.entryId === id)?.reverses;
			const pair = open.filter(
				(line) => line.entryId === id || line.entryId === original,
			);
			return sum(pair) ? [] : pair;
		});
}
export function calculate(
	statement: Reconciliation,
	bank: BankLine[],
	book: BookLine[],
	priorBalance: number,
	openingEntries: number,
) {
	book = book.map((row) => ({ ...row, matched: undefined }));
	const used = new Set<string>(),
		matched = new Set<string>();
	const byId = new Map(book.map((r) => [r.id, r]));
	for (const match of statement.matches) {
		const transaction = bank.find((r) => r.id === match.transactionId);
		if (!transaction || matched.has(transaction.id)) return null;
		matched.add(transaction.id);
		const lines: BookLine[] = [];
		for (const lineId of match.lineIds) {
			const line = byId.get(lineId);
			if (
				!line ||
				used.has(lineId) ||
				(transaction.payoutEntry && transaction.payoutEntry !== line.entryId) ||
				bank.some(
					(t) => t.payoutEntry === line.entryId && t.id !== transaction.id,
				)
			)
				return null;
			used.add(lineId);
			line.matched = transaction.id;
			lines.push(line);
		}
		if (sum(lines) !== transaction.amount) return null;
	}
	const unmatched = bank.filter((row) => !matched.has(row.id));
	const open = book.filter((b) => !used.has(b.id));
	const voided = offsetting(open);
	const transit = open.filter((b) => !voided.includes(b) && b.amount > 0);
	const checks = open.filter((b) => !voided.includes(b) && b.amount < 0);
	const later = book.filter((b) => b.later);
	const expected = total([statement.opening, sum(bank)]);
	// The register as of the statement date leaves out later entries.
	const bookBalance = total([openingEntries, sum(book), -sum(later)]);
	const result: Reconciled = {
		bank,
		book,
		unmatched,
		transit,
		checks,
		later,
		voided,
		adjustments: book.filter((r) =>
			["adjustment", "fee", "interest"].includes(r.type),
		),
		expected,
		priorBalance,
		openingVariance: statement.opening - priorBalance,
		statementVariance: statement.closing - expected,
		bookBalance,
		bookVariance: total([
			statement.closing,
			sum(transit),
			sum(checks),
			-sum(later),
			-bookBalance,
		]),
	};
	return result;
}
export const isBalanced = (view: Reconciled) =>
	!view.unmatched.length &&
	!view.openingVariance &&
	!view.statementVariance &&
	!view.bookVariance;
export const reportNames = {
	balance: "Balance sheet",
	income: "Income and expenses",
	cash: "Cash flows",
	trial: "Trial balance",
	ledger: "General ledger",
	journal: "Journal",
	funds: "Fund activity",
	budget: "Budget variance",
	receivable: "Receivable aging",
	payable: "Payable aging",
	roll: "Assessment roll",
	payments: "Payment history",
	deposits: "Deposits",
	vendors: "Vendor totals",
	reconciliation: "Reconciliations",
	exceptions: "Treasurer review",
	carry: "Carry-forward",
};
export type ReportName = keyof typeof reportNames;
export const categories = Object.keys(reportNames) as ReportName[];
export type Row = {
	label: string;
	detail: string;
	amount: number;
	date?: string;
	// Who owes it or is owed, and the number of the invoice or the bill.
	who?: string;
	// The home it belongs to, or the payer where there is none.
	home?: string;
	// The fund that is owed or owes, by ID.
	fund?: string;
	number?: string;
	entry?: string;
	invoice?: string;
	payable?: string;
	statement?: string;
	reconciliation?: string;
	action?:
		| "billing"
		| "journal"
		| "statements"
		| "reconcile"
		| "processor"
		| "vendors";
};
export type Dataset = Record<ReportName, Row[]>;
export type Totals = {
	assets: number;
	liabilities: number;
	equity: number;
	income: number;
	expenses: number;
	cash: number;
};
export type Report = {
	filters: Filters;
	reports: Dataset;
	totals: Totals;
	privateVendors: boolean;
	// The statements of a closed period, as they were on that day.
	statements?: Statement[];
	// How many entries the books held through its last day. Entries are never
	// changed or taken out, so a higher number says that its statements are old.
	entries?: number;
};
export function signedInput(value: string) {
	const match = /^(-?)(\d{1,14})(?:\.(\d{1,2}))?$/.exec(value.trim());
	if (!match) return null;
	const n = BigInt(match[2]) * 100n + BigInt((match[3] ?? "").padEnd(2, "0"));
	return n > BigInt(Number.MAX_SAFE_INTEGER)
		? null
		: Number(n) * (match[1] ? -1 : 1);
}
