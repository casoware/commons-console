import type { Purpose } from "./setup";

/** A side of an entry: an account chosen here, or one that the record names. */
type Side = (Purpose | { from: string })[];
/** What the application posts by itself. */
export type PostingEvent = {
	id: string;
	title: string;
	what: string;
	debit: Side;
	credit: Side;
	// Which entries show it: where they come from, and an account they use.
	source: string;
	purpose?: Purpose;
	// Only an association that takes payments online needs it.
	online?: true;
	// Only an entry between two funds needs it.
	apart?: true;
};
export const postingEvents: PostingEvent[] = [
	{
		id: "invoice",
		title: "Dues invoice or late charge",
		what: "Owners owe the amount from the day the invoice is issued.",
		debit: ["receivables"],
		credit: [{ from: "Income account of each invoice line" }],
		source: "invoice",
	},
	{
		id: "receipt",
		title: "Check or cash received",
		what: "The payment settles invoices and waits to be deposited.",
		debit: ["undeposited"],
		credit: ["receivables", "unapplied"],
		source: "receipt",
		purpose: "undeposited",
	},
	{
		id: "deposit",
		title: "Deposit at the bank",
		what: "Payments received move to the bank account of the deposit.",
		debit: [{ from: "Bank account of the deposit" }, "processorFees"],
		credit: ["undeposited"],
		source: "deposit",
	},
	{
		id: "online",
		title: "Online payment",
		what: "The payment settles invoices and waits at the processor.",
		debit: ["clearing"],
		credit: ["receivables", "unapplied"],
		source: "receipt",
		purpose: "clearing",
		online: true,
	},
	{
		id: "fee",
		title: "Processor fee",
		what: "What the processor keeps from a payment.",
		debit: ["processorFees"],
		credit: ["clearing"],
		source: "processor",
		online: true,
	},
	{
		id: "payout",
		title: "Payout of the processor",
		what: "The processor pays what it holds to the bank account.",
		debit: [{ from: "Bank account of the payout" }],
		credit: ["clearing"],
		source: "payout",
		online: true,
	},
	{
		id: "returned",
		title: "Returned check",
		what: "The owner owes the amount again.",
		debit: ["receivables"],
		credit: ["undeposited"],
		source: "returned",
	},
	{
		id: "bill",
		title: "Vendor bill",
		what: "The association owes the vendor from the day of the bill.",
		debit: [{ from: "Expense account of the bill" }],
		credit: ["payables"],
		source: "payable",
	},
	{
		id: "payment",
		title: "Payment of a bill",
		what: "The bill is settled from a bank account.",
		debit: ["payables"],
		credit: [{ from: "Bank account of the payment" }],
		source: "payable.payment",
	},
	{
		id: "transfer",
		title: "Transfer between funds",
		what: "Money moves to another fund, and both funds stay balanced.",
		debit: ["balance"],
		credit: ["balance"],
		source: "bank-line",
		purpose: "balance",
		apart: true,
	},
];
/** The accounts that something posts to. The others are never read. */
export const postingPurposes = [
	...new Set(
		postingEvents
			.flatMap(({ debit, credit }) => [...debit, ...credit])
			.filter((side): side is Purpose => typeof side === "string"),
	),
];
