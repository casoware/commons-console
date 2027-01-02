import { inArray, type SQL, sql } from "drizzle-orm";
import { total } from "#/features/billing/model";
import { processorFees } from "./finance-schema";
import { AccountingError, type LedgerTransaction as Tx } from "./setup.server";

// The register line of a deposit, or its entry, register account and fund.
type Deposited =
	{ line: string } | { deposit: string; account: string; fund: string };
// With the entry that holds the expense, which can be the same one.
export type FeeLink = Deposited & { entry: string; cents: number };
// Records which deposits posted fees belong to. The journal holds the money.
export async function linkFees(
	tx: Tx,
	permitted: SQL<boolean>,
	links: FeeLink[],
) {
	if (!links.length) return;
	const saved =
		await tx.execute(sql`insert into ${processorFees} (line_id,entry_id,cents)
 select l.id,x.entry,x.cents from jsonb_to_recordset(${JSON.stringify(links)}::jsonb) x(line uuid,deposit uuid,account uuid,fund uuid,entry uuid,cents bigint)
 join journal_line l on l.side='debit' and (l.id=x.line or (l.entry_id=x.deposit and l.account_id=x.account and l.fund_id=x.fund))
 where ${permitted}`);
	if (saved.rowCount !== links.length)
		throw new AccountingError("The deposit of this fee is not available.");
}

// What a processor kept from each register line, and what it covered before
// that. A fee that was reversed no longer counts.
export async function feesOf(
	tx: Pick<Tx, "select">,
	allowed: SQL<boolean>,
	lineIds?: string[],
) {
	if (lineIds && !lineIds.length) return new Map<string, Fee>();
	const rows = await tx
		.select({
			lineId: processorFees.lineId,
			fee: sql<string>`sum(${processorFees.cents})`,
			// A fee matched to the bank later has its own line in the register. Then
			// the deposit was recorded in full.
			apart: sql<string>`coalesce(sum(${processorFees.cents}) filter (where exists(select 1 from journal_line own join journal_line held on held.id=processor_fee.line_id
 where own.entry_id=processor_fee.entry_id and own.account_id=held.account_id and own.fund_id=held.fund_id and own.side='credit')),0)`,
		})
		.from(processorFees)
		.where(
			sql`${allowed} and ${lineIds ? inArray(processorFees.lineId, lineIds) : sql`true`}
 and not exists(select 1 from journal_entry r where r.reversal_of=processor_fee.entry_id)`,
		)
		.groupBy(processorFees.lineId);
	return new Map(
		rows.map((r) => [
			r.lineId,
			{ fee: Number(r.fee), within: Number(r.fee) - Number(r.apart) },
		]),
	);
}
// `within` is the part of the fee that the register line leaves out.
export type Fee = { fee: number; within: number };
// What the payments came to, for a register line of this amount.
export const grossOf = (amount: number, { fee, within }: Fee) => ({
	gross: amount + within,
	fee,
});

export type FeeRow = {
	entry: string;
	day: string;
	reference: string;
	kind: string;
	gross: number;
	fee: number;
};
/**
 * What processors collected and kept in a period, entry by entry, and whatever
 * else the fee accounts hold. Together they are the change of those accounts.
 * A payout that covers several deposits has one row. What was undone counts
 * against the period in which it was undone.
 */
export async function feesBetween(
	tx: Pick<Tx, "execute">,
	allowed: SQL<boolean>,
	{ from, to, fundId }: { from: string; to: string; fundId?: string },
) {
	const own = (column: SQL) => (fundId ? sql`${column}=${fundId}` : sql`true`);
	const { rows: accounts } = await tx.execute<{ id: string }>(sql`
 select account_id as id from posting_mapping where ${allowed} and purpose='processorFees' and account_id is not null and ${own(sql`fund_id`)}
 union select l.account_id from journal_line l where ${allowed} and l.purpose='processorFees' and ${own(sql`l.fund_id`)}`);
	const ids = accounts.map((row) => row.id);
	const { rows: posted } = await tx.execute<{
		entry: string;
		day: string;
		reference: string;
		undoes: string | null;
		kept: string;
		rest: string | null;
		cash: string;
	}>(sql`
 select e.id as entry,e.accounting_date::text as day,e.reference,e.reversal_of as undoes,
 coalesce(sum(case when l.side='debit' then l.cents else -l.cents end) filter(where l.purpose='processorFees'),0)::text as kept,
 (sum(case when l.side='debit' then l.cents else -l.cents end) filter(where l.purpose is distinct from 'processorFees'))::text as rest,
 (select coalesce(sum(case when c.side='debit' then c.cents else -c.cents end),0) from journal_line c join bank_account b on b.account_id=c.account_id
 where c.entry_id=e.id and ${own(sql`c.fund_id`)})::text as cash
 from journal_entry e join journal_line l on l.entry_id=e.id
 where ${allowed} and e.accounting_date between ${from}::date and ${to}::date and l.account_id=any(${sql.param(ids)}::uuid[]) and ${own(sql`l.fund_id`)}
 group by e.id order by e.accounting_date,e.posted_at,e.id`);
	// The deposits that a fee belongs to, whenever they were recorded.
	const { rows: links } = await tx.execute<{
		line: string;
		entry: string;
		fee: string;
		amount: string;
		within: boolean;
		undone: boolean;
	}>(sql`
 select f.line_id as line,f.entry_id as entry,f.cents::text as fee,held.cents::text as amount,held.entry_id=f.entry_id as within,
 exists(select 1 from journal_entry undo where undo.reversal_of=f.entry_id) as undone
 from ${processorFees} f join journal_line held on held.id=f.line_id join journal_entry e on e.id=f.entry_id
 where ${allowed} and ${own(sql`held.fund_id`)} order by e.posted_at,f.id`);
	const gross = new Map<string, number>();
	const counted = new Set<string>();
	for (const link of links) {
		// A deposit counts once, with the first fee that still stands. One that was
		// undone cancels out with its own reversal.
		if (!link.undone && counted.has(link.line)) {
			gross.set(link.entry, gross.get(link.entry) ?? 0);
			continue;
		}
		if (!link.undone) counted.add(link.line);
		const within = links
			.filter((one) => one.line === link.line && one.within)
			.map((one) => Number(one.fee));
		gross.set(
			link.entry,
			total([gross.get(link.entry) ?? 0, Number(link.amount), ...within]),
		);
	}
	// Payments online, which the processor reports one by one.
	const { rows: online } = await tx.execute<{
		entry: string;
		day: string;
		reference: string;
		type: string;
		gross: string;
		fee: string;
	}>(sql`
 select e.id as entry,e.accounting_date::text as day,e.reference,m.movement->>'type' as type,m.movement->>'amount' as gross,m.movement->>'fee' as fee
 from processor_movement m join payment_attempt a on a.id=m.attempt_id join invoice i on i.id=a.invoice_id
 left join billing_receipt r on r.id=m.receipt_id
 join journal_entry e on e.id=coalesce(m.entry_id,case when (m.movement->>'amount')::bigint<0 then r.reversal_id else r.entry_id end)
 where ${allowed} and e.accounting_date between ${from}::date and ${to}::date and ${own(sql`i.fund_id`)} order by e.accounting_date,m.id`);
	const direct = new Set(online.map((row) => row.entry));
	const rows: FeeRow[] = online.map((row) => ({
		...row,
		kind: row.type,
		gross: Number(row.gross),
		fee: Number(row.fee),
	}));
	const others: Omit<FeeRow, "kind" | "gross">[] = [];
	for (const { undoes, kept, rest, cash, ...row } of posted) {
		const of = gross.get(undoes ?? row.entry);
		const known = of !== undefined || direct.has(row.entry);
		if (of !== undefined)
			rows.push({
				...row,
				kind: undoes ? "Undone" : "Deposit",
				gross: undoes ? -of : of,
				fee: Number(kept),
			});
		const left = Number(rest ?? 0) + (known ? 0 : Number(kept));
		// An entry made by hand or imported can hold the deposit and its fee, and
		// then it says itself what was collected.
		if (!known && left * Number(cash) > 0)
			rows.push({
				...row,
				kind: undoes ? "Undone" : "Deposit",
				gross: left + Number(cash),
				fee: left,
			});
		else if (left) others.push({ ...row, fee: left });
	}
	rows.sort((a, b) => a.day.localeCompare(b.day));
	return { accounts: ids, rows, others };
}
