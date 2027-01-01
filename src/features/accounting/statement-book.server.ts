import {
	and,
	asc,
	eq,
	isNull,
	ne,
	type SQL,
	type SQLWrapper,
	sql,
} from "drizzle-orm";
import { reconciliations, stripePayouts } from "#/db/schema";
import type { BookLine } from "#/features/reports/model";
import {
	bankMatches,
	bankTransactions,
	statementImports,
	statementRows,
} from "./finance-schema";
import { journalEntries as entries, journalLines as lines } from "./schema";
import type { LedgerTransaction as Tx } from "./setup.server";

// The source type of entries posted from a bank line.
export const lineSource = "bank-line";

// A posted line that counts toward its statement and nothing explains yet.
export const openBankLine = sql<boolean>`(not ${bankTransactions.pending}
 and (${bankTransactions.resolution}='distinct' or (${bankTransactions.resolution} is null and ${bankTransactions.candidateId} is null))
 and not exists(select 1 from ${bankMatches} where ${bankMatches.transactionId}=${bankTransactions.id} and ${bankMatches.releasedAt} is null))`;

// Lines from before the first day that only the feed brought and nobody has
// decided or used: no match, payout, recorded entry, reconciliation or file, and no other
// line that was merged into it or waits to be compared with it.
export const earlyLine = (startedOn: SQLWrapper) => {
	const t = bankTransactions;
	return sql<boolean>`(${t.occurredOn}<${startedOn} and ${t.resolution} is null
 and exists(select 1 from ${statementRows} r where r.transaction_id=${t.id})
 and not exists(select 1 from ${statementRows} r join ${statementImports} i on i.id=r.import_id where r.transaction_id=${t.id} and i.format<>'feed')
 and not exists(select 1 from ${bankMatches} m where m.transaction_id=${t.id} and m.released_at is null)
 and not exists(select 1 from ${stripePayouts} p where p.bank_line_id=${t.id})
 and not exists(select 1 from ${bankTransactions} other where other.candidate_id=${t.id} and (other.resolution is null or other.resolution in ('duplicate','advance')))
 and not exists(select 1 from ${reconciliations} c cross join lateral jsonb_array_elements(c.statement->'matches') used
 where c.reopened_at is null and used->>'transactionId'=${t.id}::text))`;
};

// Register lines of one bank account that no bank line explains. An undone
// entry and its reversal offset each other and explain nothing. Other reversed
// pairs stay selectable, in case the bank did show both, but are marked. An
// opening balance and its correction are never bank activity.
export async function openBook(
	tx: Tx,
	allowed: SQL<boolean>,
	accountId: string,
	through?: string,
) {
	const rows = await tx
		.select({
			id: lines.id,
			entryId: lines.entryId,
			cents: lines.cents,
			side: lines.side,
			day: entries.accountingDate,
			reference: entries.reference,
			kind: entries.kind,
			source: entries.sourceType,
			sourceId: entries.sourceId,
			reversalOf: entries.reversalOf,
		})
		.from(lines)
		.innerJoin(entries, eq(entries.id, lines.entryId))
		.leftJoin(stripePayouts, eq(stripePayouts.entryId, entries.id))
		.where(
			and(
				allowed,
				eq(lines.accountId, accountId),
				ne(entries.kind, "opening"),
				sql`not exists(select 1 from journal_entry o where o.id=${entries.reversalOf} and o.kind='opening')`,
				isNull(stripePayouts.bankLineId),
				sql`not exists(select 1 from ${bankMatches} where ${bankMatches.lineId}=${lines.id} and ${bankMatches.releasedAt} is null)`,
				sql`not exists(select 1 from ${reconciliations} r cross join lateral jsonb_array_elements(r.statement->'matches') m where r.reopened_at is null and m->'lineIds' ? ${lines.id}::text)`,
				sql`not exists(select 1 from journal_entry undone join journal_entry undo on undo.reversal_of=undone.id where undone.source_type=${lineSource} and ${entries.id} in (undone.id,undo.id))`,
			),
		)
		.orderBy(asc(entries.accountingDate), asc(lines.id));
	const open = new Set(rows.map((row) => row.entryId));
	const reversed = new Set(
		rows.flatMap(({ entryId, reversalOf }) =>
			reversalOf && open.has(reversalOf) ? [entryId, reversalOf] : [],
		),
	);
	const listed = rows.filter((row) => !through || row.day <= through);
	return listed.map((row): BookLine & { sourceId: string } => ({
		id: row.id,
		entryId: row.entryId,
		sourceId: row.sourceId,
		day: row.day,
		reference: row.reference,
		type: row.kind === "source" ? row.source : row.kind,
		party: "",
		amount: row.side === "debit" ? row.cents : -row.cents,
		reversed: reversed.has(row.entryId) || undefined,
	}));
}
