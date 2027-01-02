import { type Purpose, purposes } from "./setup";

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
type Fund = { id: string; kind: string; active: boolean };
/**
 * What a fund will deal with, also before the first entry says so: dues and
 * bills go through the operating fund, and money moves once there are two funds.
 */
export function usesOf(
	fund: Fund,
	funds: Fund[],
	uses: Record<string, Uses | undefined>,
): Uses {
	const active = funds.filter((row) => row.active);
	const main = active.find((row) => row.kind === "operating") ?? active[0];
	const now = uses[fund.id];
	return {
		billing: now?.billing || main?.id === fund.id,
		bills: now?.bills || main?.id === fund.id,
		transfers: now?.transfers || active.length > 1,
	};
}
/**
 * Whether an event would fail without this account. A fund that never billed
 * anybody, for example, needs no account for what owners owe.
 */
export const needed = (
	event: PostingEvent,
	purpose: Purpose,
	uses: Uses,
	online = false,
) =>
	uses[event.needs] &&
	(!event.online || online) &&
	// A fee is kept from payments online, and from a deposit now and then.
	(purpose !== "processorFees" || online);
/** The accounts that a fund lacks for what it does already. */
export function postingGaps(
	mappings: { purpose: Purpose; accountId: string | null }[],
	uses: Uses,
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

// What an account for each purpose is usually called.
const wording: Partial<Record<Purpose, RegExp>> = {
	undeposited: /undeposited|not deposited/i,
	receivables: /receivable|owed by/i,
	clearing: /clearing|processor/i,
	payables: /payable|owed to/i,
	unapplied: /prepaid|paid ahead|unapplied|advance/i,
	balance: /fund balance|equity|net assets/i,
	processorFees: /process/i,
};
/** The account that is the obvious one for a purpose, if there is one. */
export function obviousAccount(
	purpose: Purpose,
	accounts: { id: string; name: string; kind: string; active: boolean }[],
	mappings: { purpose: Purpose; accountId: string | null }[],
	banks: { accountId: string }[],
) {
	const fitting = accounts.filter(
		(row) =>
			row.active &&
			row.kind === purposes[purpose][1] &&
			!banks.some((bank) => bank.accountId === row.id),
	);
	// Funds can share accounts, so what another fund uses comes first.
	const shared = mappings.find(
		(row) =>
			row.purpose === purpose &&
			fitting.some((one) => one.id === row.accountId),
	);
	if (shared?.accountId) return shared.accountId;
	const named = fitting.filter((row) => wording[purpose]?.test(row.name));
	return named.length === 1 ? named[0].id : undefined;
}
