import {
	and,
	eq,
	inArray,
	isNotNull,
	isNull,
	type SQL,
	sql,
} from "drizzle-orm";
import {
	archiveRecords as archive,
	bankAccounts,
	journalEntries,
	journalLines,
} from "#/db/schema";
import { formatAmount } from "../accounting/journal";
import { balances, type Tx } from "../billing/context.server";
import { dayDistance } from "../payments/model";
import { groupBy, key } from "./cells";
import type { Outcome } from "./history-model";

// What a payment does under full history when the imported ledger already holds
// its money. The ledger row debited the bank and credited an account. The
// payment debits that same account and credits the receivable, so cash and the
// account are each counted once and only the receivable changes.
export type Settlement = {
	fundId: string;
	day: string;
	cents: number;
	debit: string;
	bills: {
		id: string;
		payerId: string;
		parts: { position: number; cents: number }[];
	}[];
};
export type Paid = {
	row: typeof archive.$inferInsert;
	outcome: Outcome;
	issue: (text: string) => void;
	day: string;
	cents: number;
	// The ledger row, charge and account as the file names them.
	deposit: string;
	charge: string;
	account?: string;
	settlement?: Settlement;
};
// A check reaches the bank some days after it is written. Exports that date a
// payment by its entry can also be a little late.
const after = 10,
	before = 3;

async function deposits(tx: Tx, gate: SQL<boolean>) {
	const banks = new Set(
		(
			await tx
				.select({ id: bankAccounts.accountId })
				.from(bankAccounts)
				.where(gate)
		).map((r) => r.id),
	);
	const lines = await tx
		.select({
			id: archive.id,
			external: archive.external,
			label: archive.label,
			category: archive.category,
			signed: archive.cents,
			day: journalEntries.accountingDate,
			side: journalLines.side,
			cents: journalLines.cents,
			accountId: journalLines.accountId,
			fundId: journalLines.fundId,
		})
		.from(archive)
		.innerJoin(journalEntries, eq(journalEntries.id, archive.entryId))
		.innerJoin(journalLines, eq(journalLines.entryId, journalEntries.id))
		.where(
			and(
				gate,
				isNull(archive.undoneAt),
				inArray(archive.category, ["bank", "journal"]),
				sql`not exists(select 1 from journal_entry r where r.reversal_of=${journalEntries.id})`,
			),
		)
		.orderBy(journalEntries.accountingDate, archive.row, archive.id);
	const claimed = new Map(
		(
			await tx
				.select({
					id: archive.ledgerId,
					cents: sql<string>`sum(${archive.cents})`,
				})
				.from(archive)
				.where(and(gate, isNull(archive.undoneAt), isNotNull(archive.ledgerId)))
				.groupBy(archive.ledgerId)
		).map((r) => [r.id, Number(r.cents)]),
	);
	return [...groupBy(lines, (r) => r.id).values()].flatMap((entry) => {
		const debit = entry.find((l) => l.side === "debit"),
			credit = entry.find((l) => l.side === "credit");
		if (!debit || !credit || entry.length !== 2) return [];
		const incoming =
			debit.category === "bank"
				? (debit.signed ?? 0) > 0
				: banks.has(debit.accountId);
		// A transfer between two bank accounts is not an owner's payment.
		if (!incoming || banks.has(credit.accountId)) return [];
		const { id, external, label, day, cents } = debit;
		const { accountId, fundId } = credit;
		return [
			{
				id,
				external,
				label,
				day,
				cents,
				accountId,
				fundId,
				claimed: claimed.get(id) ?? 0,
			},
		];
	});
}

async function billedCharges(tx: Tx, gate: SQL<boolean>) {
	const rows = await tx
		.select({
			invoice: archive.invoiceId,
			group: archive.groupKey,
			external: archive.external,
			open: archive.openCents,
		})
		.from(archive)
		.where(
			and(
				gate,
				isNull(archive.undoneAt),
				eq(archive.category, "invoice"),
				archive.billed,
				isNotNull(archive.invoiceId),
			),
		);
	const sources = groupBy(rows, (r) => r.invoice);
	if (!sources.size) return [];
	return (await balances(tx, gate, [...sources.keys()])).flatMap((bill) => {
		const own = sources.get(bill.id) ?? [];
		if (bill.voidEntryId) return [];
		const known = own.every((r) => r.open !== null);
		const open = own.reduce((sum, r) => sum + (r.open ?? 0), 0);
		return [
			{
				...bill,
				due: bill.installments[0]?.dueOn ?? bill.issueDate,
				// What the source still shows as owed, if it says so. No payment is
				// applied below it.
				open: known ? open : null,
				names: new Set(
					[bill.displayNumber, ...own.flatMap((r) => [r.external, r.group])]
						.filter((name) => name !== null)
						.map(key),
				),
			},
		];
	});
}

export async function settlePayments(tx: Tx, gate: SQL<boolean>, paid: Paid[]) {
	const warnings: string[] = [],
		blockers: string[] = [];
	const book = await deposits(tx, gate);
	if (!book.length) {
		blockers.push(
			"Import the bank ledger and add its bank registers before these payments.",
		);
		return { warnings, blockers, applied: 0, untied: 0 };
	}
	const tie = (
		item: Paid,
		deposit: (typeof book)[number],
		basis: "named" | "matched",
	) => {
		item.row.ledgerId = deposit.id;
		item.row.ledgerBasis = basis;
		deposit.claimed += item.cents;
	};
	for (const item of paid) {
		if (!item.deposit) continue;
		const named = book.filter((d) => key(d.external) === key(item.deposit));
		if (named.length !== 1)
			item.issue(`No deposit in the imported ledger is "${item.deposit}".`);
		else if (named[0].claimed + item.cents > named[0].cents)
			item.issue(
				`The payments for ledger row "${item.deposit}" exceed its ${formatAmount(named[0].cents)}.`,
			);
		else tie(item, named[0], "named");
	}
	// The ledger often holds one deposit for the checks of a day. Compare the day
	// first, then each payment.
	const match = (items: Paid[]) => {
		const amount = items.reduce((sum, item) => sum + item.cents, 0);
		const [found] = book
			.filter((d) => !d.claimed && d.cents === amount)
			.map((deposit) => ({
				deposit,
				distance: dayDistance(items[0].day, deposit.day),
			}))
			.filter((d) => d.distance >= -before && d.distance <= after)
			.sort(
				(a, b) =>
					Math.abs(a.distance) - Math.abs(b.distance) ||
					b.distance - a.distance,
			);
		if (found) for (const item of items) tie(item, found.deposit, "matched");
	};
	const free = () => paid.filter((item) => !item.deposit && !item.row.ledgerId);
	for (const items of groupBy(free(), (item) => item.day).values())
		match(items);
	for (const item of free()) match([item]);

	const bills = await billedCharges(tx, gate);
	const left = new Map(bills.map((b) => [b.id, b.remaining - (b.open ?? 0)]));
	const used = new Map<string, number>();
	let applied = 0;
	for (const item of [...paid].sort(
		(a, b) => a.day.localeCompare(b.day) || a.row.row - b.row.row,
	)) {
		const { row, outcome, charge } = item;
		const own = bills.filter(
			(b) =>
				row.propertyId &&
				b.propertyId === row.propertyId &&
				(charge ? b.names.has(key(charge)) : b.issueDate <= item.day),
		);
		own.sort((a, b) => a.due.localeCompare(b.due) || a.number - b.number);
		const open = own.filter((b) => (left.get(b.id) ?? 0) > 0);
		const same = open.filter((b) => b.fundId === open[0].fundId);
		let rest = item.cents;
		const chosen: Settlement["bills"] = [];
		for (const bill of same) {
			let take = Math.min(rest, left.get(bill.id) ?? 0);
			const parts: { position: number; cents: number }[] = [];
			left.set(bill.id, (left.get(bill.id) ?? 0) - take);
			rest -= take;
			for (const part of bill.installments) {
				const slot = `${bill.id}/${part.position}`;
				const cents = Math.min(take, part.remaining - (used.get(slot) ?? 0));
				if (cents <= 0) continue;
				used.set(slot, (used.get(slot) ?? 0) + cents);
				parts.push({ position: part.position, cents });
				take -= cents;
			}
			if (parts.length)
				chosen.push({ id: bill.id, payerId: bill.payerId, parts });
		}
		const ledger = () => book.find((d) => d.id === row.ledgerId);
		const cents = item.cents - rest;
		if (cents) {
			const { fundId } = same[0];
			const held = ledger();
			if (held && held.fundId !== fundId) {
				if (row.ledgerBasis === "named")
					item.issue("The deposit and the charge belong to different funds.");
				held.claimed -= item.cents;
				row.ledgerId = undefined;
				row.ledgerBasis = undefined;
			}
			const debit = ledger()?.accountId ?? item.account;
			if (!debit)
				item.issue(
					"Choose the account the ledger used for owner payments. This payment is not matched to a ledger row.",
				);
			else
				item.settlement = {
					fundId,
					cents,
					debit,
					bills: chosen,
					// Before the charge exists there is no receivable to settle.
					day: [
						item.day,
						...same
							.filter((b) => chosen.some((c) => c.id === b.id))
							.map((b) => b.issueDate),
					].sort()[chosen.length],
				};
			applied += cents;
		}
		const numbers = same
			.filter((b) => chosen.some((c) => c.id === b.id))
			.map((b) => b.displayNumber)
			.join(", ");
		outcome.outcome = cents
			? `Applies ${formatAmount(cents)} to ${numbers}${rest ? ` · ${formatAmount(rest)} kept as history` : ""}`
			: `Keeps ${formatAmount(item.cents)} as history · ${charge ? `no open imported charge for "${charge}"` : "no open imported charge"}`;
		const tied = ledger();
		outcome.notes.push(
			tied
				? `In the ledger: ${tied.label}, ${tied.day}, ${formatAmount(tied.cents)}${row.ledgerBasis === "matched" ? " · matched by amount and date" : ""}`
				: "Not matched to a ledger row",
		);
	}
	const untied = paid.filter((item) => !item.row.ledgerId);
	const loose = untied.reduce((sum, item) => sum + item.cents, 0);
	if (untied.length)
		warnings.push(
			`${untied.length} ${untied.length === 1 ? "payment is" : "payments are"} not matched to a ledger row, ${formatAmount(loose)} in all. Check that the ledger holds this money.`,
		);
	const wrong = bills.flatMap((b) => {
		const owed = (left.get(b.id) ?? 0) + (b.open ?? 0);
		return b.open !== null && owed !== b.open
			? [
					`${b.displayNumber} for ${b.snapshot.property}: ${formatAmount(owed)} here, ${formatAmount(b.open)} in the source`,
				]
			: [];
	});
	if (wrong.length)
		warnings.push(
			`${wrong.length} ${wrong.length === 1 ? "invoice differs" : "invoices differ"} from the open amount of the source after these payments. ${wrong.slice(0, 10).join(". ")}.`,
		);
	return { warnings, blockers, applied, untied: loose };
}
