import {
	and,
	asc,
	eq,
	inArray,
	isNull,
	ne,
	type SQL,
	type SQLWrapper,
	sql,
} from "drizzle-orm";
import {
	payablePayments,
	payables,
	receipts,
	reconciliations,
	stripePayouts,
} from "#/db/schema";
import type { Actor } from "#/features/access/access-sql.server";
import { rights } from "#/features/vendors/rights.server";
import type { Register } from "./entry-sets";
import {
	bankAccounts,
	bankMatches,
	bankTransactions,
	statementImports,
	statementRows,
} from "./finance-schema";
import { origin } from "./journal";
import { matchingOn, type System } from "./poster.server";
import {
	journalEntries as entries,
	ledgerAccounts,
	journalLines as lines,
} from "./schema";
import type { LedgerTransaction as Tx } from "./setup.server";
import { findTransfers } from "./transfers.server";

// The source type of entries posted from a bank line.
export const lineSource = "bank-line" as const;

// A posted line that counts toward its statement and nothing explains yet.
export const openBankLine = sql<boolean>`(not ${bankTransactions.pending}
 and (${bankTransactions.resolution}='distinct' or (${bankTransactions.resolution} is null and ${bankTransactions.candidateId} is null))
 and not exists(select 1 from ${bankMatches} where ${bankMatches.transactionId}=${bankTransactions.id} and ${bankMatches.releasedAt} is null)
 and not exists(select 1 from ${stripePayouts} where ${stripePayouts.bankLineId}=${bankTransactions.id}))`;
// The same, and a posted line that could be a copy of another until somebody
// decides. These are the lines that need an answer.
export const reviewBankLine = sql<boolean>`(${openBankLine} or (not ${bankTransactions.pending}
 and ${bankTransactions.candidateId} is not null and ${bankTransactions.resolution} is null))`;

// The number that an earlier version wrote behind the description of a line,
// because its file had a column for check numbers.
export const appendedCheck = sql<
	string | null
>`(select max(substring(r.description from ' · 0*([1-9][0-9]+)$')) from statement_row r join statement_import i on i.id=r.import_id
 where r.transaction_id=bank_transaction.id and r.check_number is null and i.mapping ? 'checkNumber')`;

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

export type RegisterLine = Register & { sourceId: string; accountId: string };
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
			// The whole entry without its words.
			kin: sql<string>`(select md5(string_agg(concat_ws(':',o.account_id,o.fund_id,o.side,o.cents),',' order by o.account_id,o.fund_id,o.side,o.cents)) from journal_line o where o.entry_id=${entries.id})`,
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
				// Money that changed its fund and stayed where it is.
				sql`(select sum(case when o.side='debit' then o.cents else -o.cents end) from journal_line o where o.entry_id=${entries.id} and o.account_id=${accountId})<>0`,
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
	return listed.map(
		(row): RegisterLine => ({
			id: row.id,
			accountId,
			entryId: row.entryId,
			sourceId: row.sourceId,
			day: row.day,
			reference: row.reference,
			type: row.kind === "source" ? row.source : row.kind,
			party: "",
			amount: row.side === "debit" ? row.cents : -row.cents,
			reversed: reversed.has(row.entryId) || undefined,
			kin: row.kin,
		}),
	);
}

/**
 * Says what each register line is: the invoices that a deposit paid and by whom,
 * or the bill that a payment settled. Bills only for somebody who may see them.
 */
export async function describeBook(
	tx: Tx,
	actor: Actor | System,
	allowed: SQL<boolean>,
	book: RegisterLine[],
) {
	const transfers = await findTransfers(tx, allowed);
	const names = new Map(
		(
			await tx
				.select({ id: ledgerAccounts.id, name: ledgerAccounts.name })
				.from(bankAccounts)
				.innerJoin(
					ledgerAccounts,
					eq(ledgerAccounts.id, bankAccounts.accountId),
				)
				.where(allowed)
		).map((row) => [row.id, row.name]),
	);
	const ids = book
		.filter((line) => line.type === "deposit")
		.map((line) => line.sourceId);
	const paid = ids.length
		? await tx
				.select({
					depositId: receipts.depositId,
					kind: receipts.kind,
					reference: receipts.reference,
					payer: sql<string>`${receipts.payer}->>'name'`,
					invoices: sql<
						string[]
					>`coalesce((select array_agg(distinct (i.snapshot->'policy'->>'prefix')||lpad(i.number::text,5,'0')) from receipt_allocation a join invoice i on i.id=a.invoice_id where a.receipt_id=${receipts.id}),'{}')`,
				})
				.from(receipts)
				.where(and(allowed, inArray(receipts.depositId, ids)))
		: [];
	const entryIds = book
		.filter((line) => line.type.startsWith("payable"))
		.map((line) => line.entryId);
	const bills = entryIds.length
		? await tx
				.select({
					entryId: payablePayments.entryId,
					reference: payablePayments.reference,
					payee: payables.payee,
					number: payables.invoiceNumber,
				})
				.from(payablePayments)
				.innerJoin(payables, eq(payables.id, payablePayments.payableId))
				.where(
					and(
						allowed,
						"system" in actor ? matchingOn : rights(actor).bills,
						inArray(payablePayments.entryId, entryIds),
					),
				)
		: [];
	const some = (words: string[], n: number) =>
		words.length > n
			? `${words.slice(0, n).join(", ")} and ${words.length - n} more`
			: words.join(", ");
	for (const line of book) {
		const bill = bills.find((row) => row.entryId === line.entryId);
		const payments = paid.filter((row) => row.depositId === line.sourceId);
		if (bill) {
			line.party = bill.payee;
			line.about = `payment of bill ${bill.number} to ${bill.payee}`;
		} else if (line.type === "deposit" && payments.length) {
			const names = [...new Set(payments.map((row) => row.payer))];
			const invoices = [...new Set(payments.flatMap((row) => row.invoices))];
			line.party = names.join(" ");
			line.about = `${payments.length === 1 ? "payment" : `deposit of ${payments.length} payments`}${invoices.length ? ` of ${invoices.length === 1 ? "invoice" : "invoices"} ${some(invoices.sort(), 3)}` : ""} by ${some(names, 2)}`;
		} else if (transfers.has(line.entryId)) {
			line.between = transfers.get(line.entryId);
			const other = names.get(
				line.between?.find((id) => id !== line.accountId) ?? "",
			);
			line.about = `${other ? `transfer ${line.amount < 0 ? "to" : "from"} ${other}` : "transfer between funds"} “${line.reference}”`;
		} else
			line.about = `${line.type === "manual" ? "entry" : origin(line.type).toLowerCase()} “${line.reference}”`;
	}
}
