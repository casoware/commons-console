import { sql } from "drizzle-orm";
import { type Actor, can } from "../access/access-sql.server";
import { rights, type Tx } from "./rights.server";
export async function timeline(tx: Tx, a: Actor) {
	const access = rights(a).bills;
	// Only the posted cash side contributes to spend. An applied credit
	// reduces the bill without creating another bank payment. A voided payment
	// comes off in the year its reversal posts, as it does in the ledger.
	const years = (
		await tx.execute<{
			vendor: string;
			through: string;
			starts: string;
			cents: string;
			download: boolean;
		}>(sql`
 select p.vendor_id as vendor,fp.year_end::text as through,
 (select min(starts_on)::text from fiscal_period calendar where calendar.year_end=fp.year_end) as starts,
 sum(case when l.side='credit' then l.cents else -l.cents end)::text as cents,${can(a, "accounting.export")} as download
 from payable_payment pm join payable p on p.id=pm.payable_id join journal_entry j on j.id in (pm.entry_id,pm.void_entry_id)
 join fiscal_period fp on fp.id=j.period_id
 join journal_line l on l.entry_id=j.id
 join bank_account b on b.id=pm.bank_id and b.account_id=l.account_id
 where p.vendor_id is not null and ${access}
 group by p.vendor_id,fp.year_end order by fp.year_end desc`)
	).rows;
	const matches = (
		await tx.execute<{
			line: string;
			bank: string;
			day: string;
			statement: string | null;
			transaction: string;
		}>(sql`
 select l.id as line,r.bank_id as bank,r.ends_on::text as day,r.import_id as statement,m->>'transactionId' as transaction
 from bank_reconciliation r cross join lateral jsonb_array_elements(r.statement->'matches') m
 cross join lateral jsonb_array_elements_text(m->'lineIds') line_id
 join journal_line l on l.id=line_id::uuid
 join payable_payment pm on pm.entry_id=l.entry_id
 where r.reopened_at is null and pm.bank_id=r.bank_id and l.side='credit' and ${access}`)
	).rows;
	return { years, matches };
}
