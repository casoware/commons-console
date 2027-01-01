import { sql } from "drizzle-orm";
import type { Actor } from "#/features/access/access-sql.server";
import { changeFinance, modify } from "./finance.server";
import { AccountingError, type LedgerTransaction } from "./setup.server";

// Call before reversing an entry that moved a bank register, holding the
// association lock that completing a reconciliation also takes. A completed
// reconciliation stays as reviewed until someone reopens it. A cleared date
// recorded outside one is released with the correction.
export async function releaseBankLines(
	tx: LedgerTransaction,
	actor: Actor,
	entryId: string,
	record: string,
) {
	const { rows } = await tx.execute<{
		id: string;
		revision: number;
		cleared: boolean;
		statement: string | null;
	}>(sql`
 select l.id,coalesce(c.revision,0) as revision,c.cleared_on is not null as cleared,
 (select r.ends_on::text from bank_reconciliation r where r.reopened_at is null and exists(
 select 1 from jsonb_array_elements(r.statement->'matches') m where m->'lineIds' @> to_jsonb(l.id::text))
 order by r.ends_on desc limit 1) as statement
 from journal_line l join bank_account b on b.account_id=l.account_id
 left join lateral (select revision,cleared_on from clearance_event where line_id=l.id order by revision desc limit 1) c on true
 where ${modify(actor)} and l.entry_id=${entryId} order by l.position`);
	const matched = rows.find((row) => row.statement);
	if (matched)
		throw new AccountingError(
			`This ${record} is matched to the bank in the completed reconciliation ending ${matched.statement}. Reopen that reconciliation first.`,
		);
	for (const row of rows)
		if (row.cleared)
			await changeFinance(tx, actor, {
				action: "clear",
				lineId: row.id,
				revision: row.revision,
				clearedOn: null,
			});
}
