import { z } from "zod";
import { importedLate } from "../billing/model";
import type { TransferKind } from "../ownership/model";
import { dates, from, note } from "./input";
import { publicPlan, titlePlan } from "./public-model";

export const categories = {
	invoice: "Open charge",
	credit: "Credit held for an owner",
	opening: "Opening balance",
	bank: "Bank or ledger row",
	journal: "Past journal posting",
	payment: "Payment received",
	vendor: "Vendor",
	budget: "Budget",
	statement: "Statement",
	document: "Document",
	notice: "Notice",
	request: "Request",
	gap: "Gap in the records",
};
export type Category = keyof typeof categories;
export const charges = {
	assessment: "Assessment",
	late: importedLate,
	legal: "Legal cost",
	other: "Other charge",
};
export type Charge = keyof typeof charges;
export const columns = {
	category: "Record type",
	id: "Record ID",
	date: "Date",
	due: "Due date",
	label: "Description",
	details: "Details",
	amount: "Amount (USD)",
	charge: "Charge type",
	late: "Late fees in the amount",
	legal: "Legal cost in the amount",
	open: "Still open (USD)",
	invoice: "Invoice number or period",
	belongs: "Invoice a late fee is for",
	street: "Street address",
	lot: "Lot ID",
	payer: "Payer name",
	person: "Person ID",
	fund: "Fund code",
	bank: "Bank account",
	contra: "Category or other account",
	inflow: "Money in (USD)",
	outflow: "Money out (USD)",
	lateAccount: "Income account for late fees",
	legalAccount: "Income account for legal cost",
	deposit: "Ledger row ID",
	fee: "Processing fee (USD)",
	offset: "Offset account code",
	debit: "Debit account code",
	credit: "Credit account code",
	cents: "Amount in cents",
	attachment: "Supporting file",
};
export type Column = keyof typeof columns;
export const accountColumns = {
	code: "Account code",
	name: "Account name",
	kind: "Account type",
	parent: "Parent account",
};
export type AccountColumn = keyof typeof accountColumns;
const date = z.iso.date().refine((x) => !x.startsWith("0000"));
export const strategies = {
	opening: "Agreed opening balances",
	full: "Full history",
};
const table = {
	sheet: z.int().min(0).max(31),
	header: z.int().min(0).max(4998),
};
const cents = z.int().positive();
export const exception = z.union([
	z.strictObject({ row: z.int().positive(), skip: note }),
	z
		.strictObject({
			row: z.int().positive(),
			late: cents.optional(),
			legal: cents.optional(),
		})
		.refine((r) => r.late || r.legal),
]);
export type Exception = z.infer<typeof exception>;
const exceptions = z
	.array(exception)
	.max(500)
	.refine((rows) => new Set(rows.map((r) => r.row)).size === rows.length)
	.optional();
const basis = {
	sourceId: z.uuid(),
	agreement: note,
	strategy: z.enum(["opening", "full"]).optional(),
	cutover: date.optional(),
};
export const options = z
	.strictObject({
		...basis,
		plan: z.discriminatedUnion("type", [
			z.strictObject({ type: z.literal("roster"), previewId: z.uuid() }),
			z.strictObject({
				type: z.literal("records"),
				...table,
				dates: dates.optional(),
				mapping: z.partialRecord(
					z.enum(Object.keys(columns) as Column[]),
					from,
				),
				rows: exceptions,
				// Who owes an open charge when a home has several owners and no
				// billing recipient.
				several: z.literal("first").optional(),
				// The amount of a charge is what was billed, not what is still
				// open. Imported payments reduce it.
				billed: z.literal(true).optional(),
				// Under full history: whether the imported ledger already holds the
				// money of these payments, or each payment posts on its own.
				payments: z.enum(["ledger", "post"]).optional(),
				// What a deposit is short of the payments that name it is the fee a
				// processor kept.
				fees: z.literal("difference").optional(),
			}),
			// Fees of payments that are already imported. Posts a correction for
			// each deposit and leaves the payments as they are.
			z.strictObject({
				type: z.literal("fees"),
				...table,
				mapping: z.strictObject({
					id: from.optional(),
					deposit: from.optional(),
					fee: from.optional(),
				}),
				rows: exceptions,
			}),
			z.strictObject({
				type: z.literal("accounts"),
				...table,
				mapping: z.strictObject({
					name: from,
					kind: from,
					code: from.optional(),
					parent: from.optional(),
				}),
				rows: exceptions,
			}),
			publicPlan,
			titlePlan,
		]),
	})
	// Only dated records need the cutover. Homes, people and accounts do not.
	.refine(
		(o) =>
			(o.plan.type === "records") === Boolean(o.strategy) &&
			!o.strategy === !o.cutover,
	);
export type Options = z.infer<typeof options>;
// The balances a declaration asks for. Opening equity is the offset of every
// other balance. Under full history income and expense follow from the bank,
// receivable and liability balances, and no statement shows their total.
export const stated = (strategy: "opening" | "full", kind: string) =>
	strategy === "full"
		? kind === "asset" || kind === "liability"
		: kind !== "equity";
const whole = z.string().regex(/^\d{1,25}$/);
export const confirmation = z.strictObject({
	snapshot: z.string().length(64),
	rows: z.int().positive(),
	debits: whole,
	archived: whole,
	attachments: z.int().min(0),
	// The operator read the warnings of the rehearsal and accepts them.
	accepted: z.literal(true).optional(),
});
export type Confirmation = z.infer<typeof confirmation>;
export const openingLine = z.strictObject({
	fund: z.string().max(20),
	account: z.string().max(20),
	// Debit balances are positive.
	cents: z.string().regex(/^-?\d{1,25}$/),
	// For a bank account, the date of the statement the balance comes from.
	asOf: date.optional(),
});
export type OpeningLine = z.infer<typeof openingLine>;
export const historyAction = z.discriminatedUnion("kind", [
	z.strictObject({ kind: z.literal("rehearse"), options }),
	z.strictObject({ kind: z.literal("apply"), options, confirmation }),
	z.strictObject({ kind: z.literal("undo"), id: z.uuid(), reason: note }),
	z.strictObject({
		kind: z.literal("declare"),
		strategy: z.enum(["opening", "full"]),
		cutover: date,
		agreement: note,
		lines: z.array(openingLine).max(1000),
		// Accepts a bank balance from a statement older than the cutover.
		accepted: z.literal(true).optional(),
	}),
	z.strictObject({ kind: z.literal("resolve"), id: z.uuid(), reason: note }),
]);
export type HistoryAction = z.infer<typeof historyAction>;
export type Totals = Omit<
	Confirmation,
	"snapshot" | "archived" | "accepted"
> & {
	counts: Record<string, number>;
	skipped: number;
	lots: number;
	people: number;
	credits: string;
	invoices: string;
	// Absent from batches applied by earlier versions.
	archived?: string;
	unowned?: number;
	// Bank and ledger rows by direction.
	inflow?: string;
	outflow?: string;
	// Payments under full history: applied to imported charges, and not found in
	// the imported ledger.
	applied?: string;
	untied?: string;
	// What processors kept.
	fees?: string;
	// What the operator read and accepted before applying.
	accepted?: string[];
};
export type Created = {
	homes: string[];
	people: string[];
	links: string[];
	// Ownership that had already ended when it was imported.
	past?: string[];
	recipients: string[];
	choices: number[];
	vendors: string[];
	accounts: string[];
	// Counted for the rehearsal. The archive rows link to the postings.
	invoices: number;
	credits: number;
	// Absent from batches applied by earlier versions.
	payments?: number;
	entries: number;
	// What a batch of public records added. Its rows carry the batch.
	parcels?: number;
	assessments?: number;
	transfers?: number;
	instruments?: number;
	filings?: number;
	// Parcels on record whose blank lot this batch filled in.
	lots?: string[];
	// Payments this batch tied to a deposit or gave a fee, as they were before.
	tied?: {
		id: string;
		ledgerId: string | null;
		ledgerBasis: "named" | "matched" | null;
		feeCents: number | null;
	}[];
	// Relationships this batch ended, with what it took from them.
	ended?: {
		id: string;
		on: string;
		until: string | null;
		contact?: { primary: boolean; createdBy: string; createdAt: string };
	}[];
	// Relationships whose first day this batch corrected, with the day before.
	started?: { id: string; on: string; from: string | null }[];
};
export type Outcome = {
	row: number;
	label: string;
	outcome: string;
	notes: string[];
	issues: string[];
	// What the operator can decide about this row of a public record.
	ask?: {
		home: string | null;
		common: boolean;
		kind: TransferKind | null;
		// Transfers of the same home that this row may describe.
		same: { value: string; label: string }[];
		// What other rows may share with this one, so that one answer can hold for
		// all of them.
		like: { what: "parcel" | "deed" | "address"; key: string }[];
		// An owner nobody recognized, who may be the association.
		owner?: string;
	};
};
export type Posting = {
	fund: string;
	account: string;
	name: string;
	debit: string;
	credit: string;
};
export type Result = {
	id: string | null;
	snapshot: string;
	totals: Totals;
	blockers: string[];
	warnings: string[];
	rows: Outcome[];
	created: Created | null;
	postings: Posting[];
	// The sheet rehearsed is in the books already, so there is nothing to apply.
	applied?: {
		at: Date;
		financial: boolean;
		// Why its batch cannot be undone now.
		kept: string | null;
	};
};
