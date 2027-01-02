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
import { shareFee } from "../accounting/fees";
import { formatAmount } from "../accounting/journal";
import { balances, type Tx } from "../billing/context.server";
import { total } from "../billing/model";
import { dayDistance } from "../payments/model";
import { groupBy, key } from "./cells";
import { check } from "./files.server";
import type { Created, Outcome } from "./history-model";

// A record without an ID of its own is known by its row in the file.
export const rowId = (
	{ sourceId }: { sourceId: string },
	sheet: number,
	row: number,
) => `${sourceId.slice(0, 8)}${sheet ? `-${sheet + 1}` : ""}/${row}`;
export const noFeeAccount = (fund: string) =>
	`Map processor fees for fund ${fund} to an expense account in Accounting, under Automatic posting.`;
// Sets the deposit and the fee of imported payments, or puts them back.
export async function retie(
	tx: Tx,
	gate: SQL<boolean>,
	rows: NonNullable<Created["tied"]>,
) {
	if (!rows.length) return;
	const done =
		await tx.execute(sql`update ${archive} set ledger_id=x."ledgerId",ledger_basis=x."ledgerBasis",fee_cents=x."feeCents"
 from jsonb_to_recordset(${JSON.stringify(rows)}::jsonb) x(id uuid,"ledgerId" uuid,"ledgerBasis" text,"feeCents" bigint)
 where ${archive.id}=x.id and ${archive.category}='payment' and ${archive.undoneAt} is null and ${gate}`);
	check(done.rowCount === rows.length);
}

// What a payment does under full history when the imported ledger already holds
// its money. The ledger row debited the bank and credited an account. The
// payment debits that same account and credits the receivable, so cash and the
// account are each counted once and only the receivable changes. A fee the
// processor kept is an expense, and the account loses that much less.
export type Settlement = {
	fundId: string;
	day: string;
	// What the payment settles, and the fee. Either can be zero.
	cents: number;
	fee: number;
	// The register line of the deposit, if the ledger shows it.
	line?: string;
	// What leaves each account of the deposit. Negative where the fee is larger.
	from: { accountId: string; cents: number }[];
	bills: {
		id: string;
		payerId: string;
		parts: { position: number; cents: number }[];
	}[];
};
// A payment and the deposit it belongs to.
export type Tied = {
	row: Pick<typeof archive.$inferInsert, "ledgerId" | "ledgerBasis">;
	issue: (text: string) => void;
	day: string;
	cents: number;
	// What the file says the processor kept, or the share of the difference.
	fee: number;
	stated: boolean;
	// The ledger row as the file names it.
	deposit: string;
};
export type Paid = Tied & {
	row: typeof archive.$inferInsert;
	outcome: Outcome;
	// The charge and account as the file names them.
	charge: string;
	account?: string;
	settlement?: Settlement;
};
export type Deposit = {
	id: string;
	// The register line of the deposit.
	line: string;
	external: string;
	label: string;
	day: string;
	fundId: string;
	// What the entry credited, which the payments of the deposit account for.
	cents: number;
	credits: { accountId: string; cents: number; left: number }[];
	// The fee the ledger row itself holds.
	fee: number;
	claimed: number;
};
// A check reaches the bank some days after it is written. Exports that date a
// payment by its entry can also be a little late.
const after = 10,
	before = 3;

export async function deposits(tx: Tx, gate: SQL<boolean>): Promise<Deposit[]> {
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
			line: journalLines.id,
			external: archive.external,
			label: archive.label,
			category: archive.category,
			signed: archive.cents,
			fee: archive.feeCents,
			day: journalEntries.accountingDate,
			position: journalLines.position,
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
		.orderBy(
			journalEntries.accountingDate,
			archive.row,
			archive.id,
			journalLines.position,
		);
	const claimed = new Map(
		(
			await tx
				.select({
					id: archive.ledgerId,
					cents: sql<string>`sum(${archive.cents}-coalesce(${archive.feeCents},0))`,
				})
				.from(archive)
				.where(
					and(
						gate,
						isNull(archive.undoneAt),
						isNotNull(archive.ledgerId),
						eq(archive.category, "payment"),
					),
				)
				.groupBy(archive.ledgerId)
		).map((r) => [r.id, Number(r.cents)]),
	);
	return [...groupBy(lines, (r) => r.id).values()].flatMap((entry) => {
		const [debit] = entry,
			credits = entry.filter((l) => l.side === "credit");
		if (debit.side !== "debit" || !credits.length) return [];
		const incoming =
			debit.category === "bank"
				? (debit.signed ?? 0) > 0
				: banks.has(debit.accountId);
		// A transfer between two bank accounts is not an owner's payment.
		if (!incoming || credits.some((l) => banks.has(l.accountId))) return [];
		const { id, line, external, label, day, fundId } = debit;
		const sums = new Map<string, number>();
		for (const l of credits)
			sums.set(l.accountId, (sums.get(l.accountId) ?? 0) + l.cents);
		return [
			{
				id,
				line,
				external,
				label,
				day,
				fundId,
				cents: credits.reduce((sum, l) => sum + l.cents, 0),
				credits: [...sums].map(([accountId, cents]) => ({
					accountId,
					cents,
					left: cents,
				})),
				fee: debit.fee ?? 0,
				claimed: claimed.get(id) ?? 0,
			},
		];
	});
}

const named = (d: Deposit) =>
	`${d.external} of ${d.day}${d.label === d.external ? "" : `, ${d.label}`}`;
const listing = (items: string[]) =>
	`${items.slice(0, 10).join(". ")}${items.length > 10 ? `. And ${items.length - 10} more` : ""}.`;
// What a payment takes from its deposit.
const net = (item: Tied, deposit: Deposit) =>
	deposit.fee ? item.cents : item.cents - item.fee;

// Finds the deposit of each payment: the one it names, else one with the same
// amount and nearly the same date. With `difference`, what a named deposit is
// short of its payments is the fee the processor kept.
export function tie(book: Deposit[], paid: Tied[], difference: boolean) {
	const warnings: string[] = [];
	const join = (item: Tied, deposit: Deposit, basis: "named" | "matched") => {
		// The ledger row already holds this fee.
		if (deposit.fee) item.fee = 0;
		item.row.ledgerId = deposit.id;
		item.row.ledgerBasis = basis;
		deposit.claimed += net(item, deposit);
	};
	const ledger = groupBy(book, (d) => key(d.external));
	const touched: Deposit[] = [];
	const shared: { deposit: Deposit; fee: number; cents: number }[] = [];
	for (const items of groupBy(
		paid.filter((item) => item.deposit),
		(item) => key(item.deposit),
	).values()) {
		const [{ deposit: name }] = items;
		const [found, ...others] = ledger.get(key(name)) ?? [];
		if (!found || others.length) {
			for (const item of items)
				item.issue(`No deposit in the imported ledger is "${name}".`);
			continue;
		}
		const room = found.cents - found.claimed;
		const over = items.reduce((sum, item) => sum + net(item, found), 0) - room;
		const open = items.filter((item) => !item.stated);
		const cents = open.reduce((sum, item) => sum + item.cents, 0);
		if (difference && !found.fee && over > 0 && over < cents) {
			const parts = shareFee(
				over,
				open.map((item) => item.cents),
			);
			for (const [i, item] of open.entries()) item.fee = parts[i];
			shared.push({ deposit: found, fee: over, cents });
		}
		for (const item of items)
			if (found.claimed + net(item, found) > found.cents)
				item.issue(
					`The payments for ledger row "${name}" exceed its ${formatAmount(found.cents)}${difference ? "" : ` by ${formatAmount(over)}. If a processor kept the difference, map its fee or count the difference as the fee`}.`,
				);
			else join(item, found, "named");
		touched.push(found);
	}
	// The ledger often holds one deposit for the checks of a day. Compare the day
	// first, then each payment.
	const match = (items: Tied[]) => {
		const [nearest] = book
			.filter(
				(d) =>
					!d.claimed &&
					d.cents === items.reduce((sum, item) => sum + net(item, d), 0),
			)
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
		if (nearest)
			for (const item of items) join(item, nearest.deposit, "matched");
	};
	const free = () => paid.filter((item) => !item.deposit && !item.row.ledgerId);
	for (const items of groupBy(free(), (item) => item.day).values())
		match(items);
	for (const item of free()) match([item]);

	if (shared.length) {
		const rate = (s: (typeof shared)[number]) => s.fee / s.cents;
		const top = shared.reduce((a, b) => (rate(b) > rate(a) ? b : a));
		warnings.push(
			`The difference between the payments and the bank counts as the processing fee of ${shared.length} ${shared.length === 1 ? "deposit" : "deposits"}, ${formatAmount(shared.reduce((sum, s) => sum + s.fee, 0))} in all. The largest is ${(rate(top) * 100).toFixed(2)}% of its payments: ${formatAmount(top.fee)} on ${named(top.deposit)}. A payment listed twice or under the wrong deposit would look the same.`,
		);
	}
	const short = touched.filter((d) => d.claimed < d.cents);
	if (short.length)
		warnings.push(
			`${short.length} ${short.length === 1 ? "deposit does" : "deposits do"} not tie. The payments of this file come to less than the bank received: ${listing(short.map((d) => `${named(d)}: ${formatAmount(d.claimed)} of ${formatAmount(d.cents)}`))}`,
		);
	return warnings;
}

// Takes an amount from the accounts a deposit credited, in proportion to what
// is left there, so that a deposit split between income accounts keeps its split.
export function draw(deposit: Deposit, cents: number) {
	const { credits } = deposit;
	if (credits.length === 1) return [{ accountId: credits[0].accountId, cents }];
	const left = credits.map((c) => Math.max(0, c.left));
	const enough = left.reduce((sum, n) => sum + n, 0) >= Math.abs(cents);
	const parts = shareFee(
		Math.abs(cents),
		cents > 0 && enough ? left : credits.map((c) => c.cents),
	);
	return credits.flatMap((credit, i) => {
		const taken = Math.sign(cents) * parts[i];
		credit.left -= taken;
		return taken ? [{ accountId: credit.accountId, cents: taken }] : [];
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

export async function settlePayments(
	tx: Tx,
	gate: SQL<boolean>,
	paid: Paid[],
	difference: boolean,
) {
	const book = await deposits(tx, gate);
	if (!book.length)
		return {
			warnings: [],
			blockers: [
				"Import the bank ledger and add its bank registers before these payments.",
			],
			applied: 0,
			untied: 0,
			fees: 0,
		};
	const warnings = tie(book, paid, difference);

	const bills = await billedCharges(tx, gate);
	// What the file shows as paid was paid on the installments. A late charge came
	// with this application.
	const left = new Map(
		bills.map((b) => [
			b.id,
			total(b.installments.map((part) => part.remaining)) - (b.open ?? 0),
		]),
	);
	const used = new Map<string, number>();
	let applied = 0,
		fees = 0;
	const kept: Paid[] = [];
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
		const held = ledger();
		if (cents && held && held.fundId !== same[0].fundId) {
			if (row.ledgerBasis === "named")
				item.issue("The deposit and the charge belong to different funds.");
			held.claimed -= net(item, held);
			row.ledgerId = undefined;
			row.ledgerBasis = undefined;
		}
		const tied = ledger();
		// A fee needs a deposit or a charge to show where the money went.
		if (item.fee && !tied && !cents) kept.push(item);
		else if (cents || item.fee) {
			const account = tied ? undefined : item.account;
			if (!tied && !account)
				item.issue(
					"Choose the account the ledger used for owner payments. This payment is not matched to a ledger row.",
				);
			const left = cents - item.fee;
			item.settlement = {
				fundId: cents ? same[0].fundId : (tied?.fundId ?? ""),
				cents,
				fee: item.fee,
				line: tied?.line,
				from: !left
					? []
					: tied
						? draw(tied, left)
						: account
							? [{ accountId: account, cents: left }]
							: [],
				bills: chosen,
				// Before the charge exists there is no receivable to settle.
				day: [
					item.day,
					...same
						.filter((b) => chosen.some((c) => c.id === b.id))
						.map((b) => b.issueDate),
				].sort()[chosen.length],
			};
			row.feeCents = item.fee || (item.stated ? 0 : null);
			applied += cents;
			fees += item.fee;
		}
		const numbers = same
			.filter((b) => chosen.some((c) => c.id === b.id))
			.map((b) => b.displayNumber)
			.join(", ");
		outcome.outcome = cents
			? `Applies ${formatAmount(cents)} to ${numbers}${rest ? ` · ${formatAmount(rest)} kept as history` : ""}`
			: `Keeps ${formatAmount(item.cents)} as history · ${charge ? `no open imported charge for "${charge}"` : "no open imported charge"}`;
		if (item.settlement?.fee)
			outcome.notes.push(`Processing fee ${formatAmount(item.fee)}`);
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
	if (kept.length)
		warnings.push(
			`The fee of ${kept.length} ${kept.length === 1 ? "payment is" : "payments are"} not posted, ${formatAmount(kept.reduce((sum, item) => sum + item.fee, 0))} in all. These payments match no ledger row and no charge.`,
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
	return { warnings, blockers: [], applied, untied: loose, fees };
}
