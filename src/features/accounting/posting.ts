import type { Purpose } from "./setup";

/** A side of an entry: an account chosen here, or one that the record names. */
type Side = (Purpose | { from: string })[];
/** What a fund deals with: invoices and payments, vendor bills, other funds. */
export type Uses = { billing: boolean; bills: boolean; transfers: boolean };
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
	// What a fund has to do with before it needs this.
	needs: keyof Uses;
	// Only an association that takes payments online needs it.
	online?: true;
};
export const postingEvents: PostingEvent[] = [
	{
		id: "invoice",
		needs: "billing",
		title: "Dues invoice or late charge",
		what: "Owners owe the amount from the day the invoice is issued.",
		debit: ["receivables"],
		credit: [{ from: "Income account of each invoice line" }],
		source: "invoice",
	},
	{
		id: "receipt",
		needs: "billing",
		title: "Check or cash received",
		what: "The payment settles invoices and waits to be deposited.",
		debit: ["undeposited"],
		credit: ["receivables", "unapplied"],
		source: "receipt",
		purpose: "undeposited",
	},
	{
		id: "deposit",
		needs: "billing",
		title: "Deposit at the bank",
		what: "Payments received move to the bank account of the deposit.",
		debit: [{ from: "Bank account of the deposit" }, "processorFees"],
		credit: ["undeposited"],
		source: "deposit",
	},
	{
		id: "online",
		needs: "billing",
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
		needs: "billing",
		title: "Processor fee",
		what: "What the processor keeps from a payment.",
		debit: ["processorFees"],
		credit: ["clearing"],
		source: "processor",
		online: true,
	},
	{
		id: "payout",
		needs: "billing",
		title: "Payout of the processor",
		what: "The processor pays what it holds to the bank account.",
		debit: [{ from: "Bank account of the payout" }],
		credit: ["clearing"],
		source: "payout",
		online: true,
	},
	{
		id: "returned",
		needs: "billing",
		title: "Returned check",
		what: "The owner owes the amount again.",
		debit: ["receivables"],
		credit: ["undeposited"],
		source: "returned",
	},
	{
		id: "bill",
		needs: "bills",
		title: "Vendor bill",
		what: "The association owes the vendor from the day of the bill.",
		debit: [{ from: "Expense account of the bill" }],
		credit: ["payables"],
		source: "payable",
	},
	{
		id: "payment",
		needs: "bills",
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
		needs: "transfers",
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
/**
 * Whether an event would fail without this account. A fund that never billed
 * anybody, for example, needs no account for what owners owe.
 */
export const needed = (
	event: PostingEvent,
	purpose: Purpose,
	uses: Uses | undefined,
	online = false,
) =>
	!!uses?.[event.needs] &&
	(!event.online || online) &&
	// A fee is kept from payments online, and from a deposit now and then.
	(purpose !== "processorFees" || online);
/** The accounts that a fund lacks for what it does already. */
export function postingGaps(
	mappings: { purpose: Purpose; accountId: string | null }[],
	uses: Uses | undefined,
	online = false,
) {
	return new Set(
		postingEvents.flatMap((event) =>
			[...event.debit, ...event.credit].filter(
				(side): side is Purpose =>
					typeof side === "string" &&
					needed(event, side, uses, online) &&
					!mappings.some((row) => row.purpose === side && row.accountId),
			),
		),
	);
}
