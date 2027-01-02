import { inArray, type SQL, sql } from "drizzle-orm";
import { reconciliations, stripePayouts } from "#/db/schema";
import { dayOf } from "#/features/properties/access.server";
import type { BookLine } from "#/features/reports/model";
import type { Comparison } from "./bank-balance";
import { laterBalance, statementFiles } from "./file-balance.server";
import {
	bankAccounts,
	bankBalances,
	bankMatches,
	bankTransactions,
	statementImports,
} from "./finance-schema";
import { journalEntries, journalLines } from "./schema";
import type { LedgerTransaction as Tx } from "./setup.server";
import { openBankLine } from "./statement-book.server";

const waiting = openBankLine;
const unposted = sql`(${bankTransactions.pending} and ${bankTransactions.resolution} is null)`;
const amount = sql`(case when l.side='debit' then l.cents else -l.cents end)`;

/**
 * The latest balance known from the bank for each account, which the feed
 * reported or a file ended with, with the register on
 * the same day and the lines only one side knows. It reads and never posts.
 */
export async function compareBalances(
	tx: Tx,
	view: SQL<boolean>,
	banks: (typeof bankAccounts.$inferSelect)[],
	book: Record<string, BookLine[]>,
	files: typeof statementFiles = statementFiles,
) {
	const result: Record<string, Comparison> = {};
	// Accounts for which only the file itself can still say what the bank held.
	const unread: string[] = [];
	if (!banks.length) return { compared: result, unread };
	const { rows: reported } = await tx.execute<{
		bank_id: string;
		cents: string;
		source: Comparison["source"];
		day: string;
	}>(sql`
 select b.bank_id,b.cents,b.source,b.day from ${bankAccounts} cross join lateral (
 (select one.bank_id,one.cents,'feed' as source,${dayOf(sql`one.reported_at`)} as day from ${bankBalances} one
  where one.bank_id=${bankAccounts.id} order by one.reported_at desc limit 1)
 union all (select file.bank_id,(file.last_balance->>'cents')::bigint,'file',file.last_balance->>'day' from ${statementImports} file
  where file.bank_id=${bankAccounts.id} and file.last_balance is not null order by file.last_balance->>'day' desc,file.created_at desc limit 1)
 order by day desc,source limit 1) b
 where ${view} and ${inArray(
		bankAccounts.id,
		banks.map((bank) => bank.id),
 )}`);
	const { rows: known } = await tx.execute<{
		bank_id: string;
		first: string | null;
		settled: boolean;
	}>(sql`
 select ${bankAccounts.id} as bank_id,(select min(t.occurred_on)::text from ${bankTransactions} t where t.bank_id=${bankAccounts.id}) as first,
 exists(select 1 from ${reconciliations} r where r.bank_id=${bankAccounts.id} and r.reopened_at is null) as settled
 from ${bankAccounts} where ${view} and ${inArray(
		bankAccounts.id,
		banks.map((bank) => bank.id),
 )}`);
	for (const { bank_id: bankId, first, settled } of known) {
		const bank = banks.find((row) => row.id === bankId);
		if (!bank) continue;
		const stated = reported.find((row) => row.bank_id === bank.id);
		const file = await laterBalance(tx, view, bank.id, stated?.day, files);
		const latest = file.last
			? { ...file.last, source: "file" as const }
			: stated;
		if (!latest) {
			if (file.ask) unread.push(bank.id);
			continue;
		}
		const { day } = latest;
		// An opening balance that was undone is none, and neither is its reversal.
		const {
			rows: [register],
		} = await tx.execute<{ opened: string | null; cents: string }>(sql`
 with held as (
 select e.kind,e.accounting_date,${amount} as cents from ${journalLines} l join ${journalEntries} e on e.id=l.entry_id
 left join ${journalEntries} original on original.id=e.reversal_of
 where ${view} and l.account_id=${bank.accountId} and original.kind is distinct from 'opening'
 and not (e.kind='opening' and exists(select 1 from ${journalEntries} undo where undo.reversal_of=e.id))
 ), opened as (select coalesce(${bank.zeroOpeningOn}::date,(select min(accounting_date) from held where kind='opening')) as day)
 select opened.day::text as opened,(select coalesce(sum(held.cents),0) from held where held.accounting_date between opened.day and ${day}::date)::text as cents from opened`);
		const {
			rows: [lines],
		} = await tx.execute<Record<string, string>>(sql`
 select count(*) filter(where ${waiting} and ${bankTransactions.occurredOn}<=${day}) as open,
 coalesce(sum(${bankTransactions.cents}) filter(where ${waiting} and ${bankTransactions.occurredOn}<=${day}),0)::text as open_cents,
 count(*) filter(where ${unposted}) as pending,coalesce(sum(${bankTransactions.cents}) filter(where ${unposted}),0)::text as pending_cents,
 count(*) filter(where not ${bankTransactions.pending} and ${bankTransactions.candidateId} is not null and ${bankTransactions.resolution} is null) as undecided
 from ${bankTransactions} where ${view} and ${bankTransactions.bankId}=${bank.id}`);
		// A matched pair can straddle the day: one side has it, the other not yet.
		const { rows: straddling } = await tx.execute<{
			early: boolean;
			cents: string;
		}>(sql`
 with pairs as (
 select m.transaction_id as line,m.line_id as entry_line from ${bankMatches} m where m.released_at is null
 union select p.bank_line_id,l.id from ${stripePayouts} p join ${journalLines} l on l.entry_id=p.entry_id and l.account_id=${bank.accountId} where p.bank_line_id is not null
 )
 select t.occurred_on<=${day}::date as early,sum(${amount})::text as cents from pairs
 join ${bankTransactions} t on t.id=pairs.line join ${journalLines} l on l.id=pairs.entry_line join ${journalEntries} e on e.id=l.entry_id
 where ${view} and t.bank_id=${bank.id} and (t.occurred_on<=${day}::date)<>(e.accounting_date<=${day}::date)
 group by t.id,early`);
		const early = straddling.filter((row) => row.early);
		const late = straddling.filter((row) => !row.early);
		// Before the first bank line nobody can say what the bank had shown.
		const since = settled ? null : first;
		const unseen = (book[bank.id] ?? []).filter(
			(row) => row.day <= day && (settled || (!!since && row.day >= since)),
		);
		const sum = (rows: { cents: string | number }[]) =>
			rows.reduce((n, row) => n + Number(row.cents), 0);
		result[bank.id] = {
			day,
			source: latest.source,
			bank: Number(latest.cents),
			register: register.opened === null ? null : Number(register.cents),
			since,
			notInRegister: {
				count: Number(lines.open) + early.length,
				cents: Number(lines.open_cents) + sum(early),
			},
			notAtBank: {
				count: unseen.length + late.length,
				cents: unseen.reduce((n, row) => n + row.amount, 0) + sum(late),
			},
			pending: {
				count: Number(lines.pending),
				cents: Number(lines.pending_cents),
			},
			undecided: Number(lines.undecided),
		};
	}
	return { compared: result, unread };
}
