import {
	and,
	asc,
	desc,
	eq,
	getTableColumns,
	isNotNull,
	isNull,
	type SQL,
	sql,
} from "drizzle-orm";
import { reconciliations, stripePayouts } from "#/db/schema";
import type { Actor } from "#/features/access/access-sql.server";
import { dayOf } from "#/features/properties/access.server";
import {
	bankAccounts,
	bankMatches,
	bankMatching,
	bankRules,
	bankTransactions,
} from "./finance-schema";
import type { System } from "./poster.server";
import { journalEntries, journalLines } from "./schema";
import type { LedgerTransaction as Tx } from "./setup.server";
import { appendedCheck, describeBook, openBook } from "./statement-book.server";

/**
 * Everything that says what a bank line probably is. The page and the
 * application itself read the same, so that both come to the same answer.
 */
export async function readBooks(
	tx: Tx,
	actor: Actor | System,
	view: SQL<boolean>,
) {
	const banks = await tx
		.select()
		.from(bankAccounts)
		.where(view)
		.orderBy(asc(bankAccounts.createdAt));
	// Register lines still waiting for a bank line, by account.
	const book: Record<string, Awaited<ReturnType<typeof openBook>>> = {};
	for (const bank of banks)
		book[bank.id] = await openBook(tx, view, bank.accountId);
	await describeBook(tx, actor, view, Object.values(book).flat());
	const { rows: closed } = await tx.execute<{ from: string; to: string }>(sql`
 select starts_on::text as "from",ends_on::text as "to" from fiscal_period where locked and ${view}
 union all select starts_on::text,ends_on::text from financial_close where reopened_at is null and ${view}`);
	// A match that a person undid, or an entry from a bank line that they
	// reversed. Another reason to end a match is a corrected entry.
	const { rows: undone } = await tx.execute<{ line: string; entry: string }>(
		sql`
 select distinct m.transaction_id as line,l.entry_id as entry from bank_match m join journal_line l on l.id=m.line_id
 where m.released_at is not null and (m.undone or m.recorded is not null) and ${view}`,
	);
	const [matching] = await tx
		.select({ active: bankMatching.active, ranAt: bankMatching.ranAt })
		.from(bankMatching)
		.where(view);
	return {
		banks,
		book,
		// What the application leaves to people.
		left: {
			lines: [...new Set(undone.map((row) => row.line))],
			entries: [...new Set(undone.map((row) => row.entry))],
			closed: [...closed],
		},
		matching: matching ?? { active: true, ranAt: null },
		// What explains each line, with the other side of its entry.
		matches: await tx
			.select({
				transactionId: bankMatches.transactionId,
				lineId: bankMatches.lineId,
				recorded: bankMatches.recorded,
				automatic: bankMatches.automatic,
				on: dayOf(bankMatches.createdAt),
				entryId: journalEntries.id,
				reference: journalEntries.reference,
				day: journalEntries.accountingDate,
				source: journalEntries.sourceType,
				other: sql<
					{ accountId: string; fundId: string }[]
				>`coalesce((select jsonb_agg(distinct jsonb_build_object('accountId',o.account_id,'fundId',o.fund_id)) from journal_line o where o.entry_id=${journalEntries.id} and o.account_id<>${journalLines.accountId}),'[]')`,
			})
			.from(bankMatches)
			.innerJoin(journalLines, eq(journalLines.id, bankMatches.lineId))
			.innerJoin(journalEntries, eq(journalEntries.id, journalLines.entryId))
			.where(and(view, isNull(bankMatches.releasedAt))),
		rules: await tx
			.select({
				id: bankRules.id,
				bankId: bankRules.bankId,
				wording: bankRules.wording,
				direction: bankRules.direction,
				accountId: bankRules.accountId,
				fundId: bankRules.fundId,
				automatic: bankRules.automatic,
			})
			.from(bankRules)
			.where(and(view, isNull(bankRules.retiredAt)))
			.orderBy(asc(bankRules.wording)),
		payouts: await tx
			.select({
				transactionId: sql<string>`${stripePayouts.bankLineId}`,
				entryId: sql<string>`${stripePayouts.entryId}`,
			})
			.from(stripePayouts)
			.where(and(view, isNotNull(stripePayouts.bankLineId))),
		reconciled: await tx
			.select({
				bankId: reconciliations.bankId,
				through: sql<string>`max(${reconciliations.endsOn})::text`,
			})
			.from(reconciliations)
			.where(and(view, isNull(reconciliations.reopenedAt)))
			.groupBy(reconciliations.bankId),
		transactions: await tx
			.select({
				...getTableColumns(bankTransactions),
				// A file can know the number of a check that the feed left out.
				checkNumber: sql<
					string | null
				>`coalesce(${bankTransactions.checkNumber},(select max(r.check_number) from statement_row r where r.transaction_id=bank_transaction.id))`,
				appended: appendedCheck,
			})
			.from(bankTransactions)
			.where(view)
			.orderBy(desc(bankTransactions.occurredOn), asc(bankTransactions.id)),
	};
}
