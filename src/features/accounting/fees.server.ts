import { inArray, type SQL, sql } from "drizzle-orm";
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
