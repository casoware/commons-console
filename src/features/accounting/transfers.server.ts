import { type SQL, sql } from "drizzle-orm";
import { dayDistance } from "#/features/payments/model";
import type { LedgerTransaction as Tx } from "./setup.server";
import { pairDays } from "./statements";

const signed = sql`case when l.side='debit' then l.cents else -l.cents end`;
// Accounts that other records post to. They say what the money was for.
const controls = sql`('undeposited','receivables','clearing','payables','unapplied')`;
type Entry = {
	id: string;
	day: string;
	undoes: string | null;
	undone: boolean;
	// What it did at the bank, and in which accounts.
	cents: string;
	banks: string[];
	funds: number;
	// The one other account it used, if there is one.
	through: string | null;
};
/**
 * The entries that only move the association's own money, with the bank accounts
 * they move it between. An entry is known by what it does, whoever wrote it and
 * whatever its type says. One entry can hold both sides, or an account between
 * them can: one entry takes the money out of a bank account, and another puts
 * the same amount into a second one. An opening balance is never a transfer.
 */
export async function findTransfers(
	tx: Pick<Tx, "execute">,
	view: SQL<boolean>,
) {
	const { rows } = await tx.execute<Entry>(sql`
 select e.id,e.accounting_date::text as day,e.reversal_of as undoes,
 exists(select 1 from journal_entry undo where undo.reversal_of=e.id) as undone,
 coalesce(sum(${signed}) filter(where b.id is not null),0)::text as cents,
 coalesce(jsonb_agg(distinct l.account_id) filter(where b.id is not null),'[]') as banks,
 count(distinct l.fund_id)::integer as funds,
 case when count(distinct l.account_id) filter(where b.id is null)=1 then (array_agg(l.account_id) filter(where b.id is null))[1] end as through
 from journal_entry e join journal_line l on l.entry_id=e.id join ledger_account a on a.id=l.account_id
 left join bank_account b on b.account_id=l.account_id left join journal_entry o on o.id=e.reversal_of
 where ${view} and coalesce(o.kind,e.kind)<>'opening'
 group by e.id having bool_and(b.id is not null or (a.kind not in ('income','expense')
 and l.property_id is null and l.payer_id is null and l.vendor_id is null
 and not exists(select 1 from posting_mapping m where m.account_id=l.account_id and m.purpose in ${controls})))
 order by e.accounting_date,e.id`);
	const found = new Map<string, string[]>();
	const halves: Entry[] = [];
	for (const row of rows)
		if (Number(row.cents)) {
			if (row.through && row.banks.length === 1) halves.push(row);
		} else if (row.funds > 1 || row.banks.length > 1)
			found.set(row.id, row.banks);
	// Each half takes the nearest other half, and none is used twice. What was
	// undone pairs only with what is left, so that a corrected half finds the
	// one that still counts.
	const pair = (list: Entry[]) => {
		const near = list
			.filter((one) => Number(one.cents) < 0)
			.flatMap((from) =>
				list.flatMap((to) => {
					const days = Math.abs(dayDistance(from.day, to.day));
					return Number(to.cents) === -Number(from.cents) &&
						to.through === from.through &&
						to.banks[0] !== from.banks[0] &&
						days <= pairDays
						? [{ from, to, days }]
						: [];
				}),
			)
			.sort((a, b) => a.days - b.days);
		for (const { from, to } of near) {
			if (found.has(from.id) || found.has(to.id)) continue;
			for (const one of [from, to])
				found.set(one.id, [from.banks[0], to.banks[0]]);
		}
	};
	const first = halves.filter((row) => !row.undoes);
	pair(first.filter((row) => !row.undone));
	pair(first.filter((row) => !found.has(row.id)));
	for (const row of halves) {
		const moved = row.undoes && found.get(row.undoes);
		if (moved) found.set(row.id, moved);
	}
	return found;
}
