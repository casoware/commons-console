import {
	and,
	eq,
	inArray,
	isNotNull,
	isNull,
	ne,
	type SQLWrapper,
	sql,
} from "drizzle-orm";
import type { z } from "zod";
import { association } from "#/db/schema";
import { type Actor, under } from "#/features/access/access-sql.server";
import { changeFinance, logChange, logChanges, modify } from "./finance.server";
import { bankMatches, processorFees } from "./finance-schema";
import type { reverseSchema } from "./journal";
import { reverseEntry } from "./journal.server";
import { journalEntries as entries, journalLines as lines } from "./schema";
import { AccountingError, type LedgerTransaction } from "./setup.server";

// An opening balance that a completed reconciliation starts from, directly or
// through the statements before it.
export const reliedOpening = (entryId: SQLWrapper | string) =>
	sql<boolean>`exists(select 1 from journal_entry o join journal_line l on l.entry_id=o.id
 join bank_account b on b.account_id=l.account_id
 join bank_reconciliation r on r.bank_id=b.id and r.reopened_at is null and r.ends_on>=o.accounting_date
 where o.id=${entryId} and o.kind='opening')`;

// Call before reversing an entry that moved a bank register, holding the
// association lock that completing a reconciliation also takes. A completed
// reconciliation stays as reviewed until someone reopens it. A cleared date
// recorded outside one is released with the correction, and so is a match: the
// bank line then needs a new explanation.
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
	if (!rows.length) return;
	const [opening] = await tx
		.select({ relied: reliedOpening(entryId) })
		.from(association)
		.where(modify(actor));
	if (opening?.relied)
		throw new AccountingError(
			"A completed reconciliation starts from this opening balance. Reopen that reconciliation first.",
		);
	const active = and(modify(actor), isNull(bankMatches.releasedAt));
	const matches = await tx
		.selectDistinct({ id: bankMatches.transactionId })
		.from(bankMatches)
		.where(
			and(
				active,
				inArray(
					bankMatches.lineId,
					rows.map((row) => row.id),
				),
			),
		);
	// A bank line matched to several entries loses them all, since the rest no
	// longer add up to its amount.
	for (const { id } of matches) {
		// A processing fee recorded for the line belongs to what it was matched
		// to, and is recorded again with the next match.
		const fees = await tx
			.selectDistinct({
				id: entries.id,
				day: entries.accountingDate,
				reference: entries.reference,
			})
			.from(bankMatches)
			.innerJoin(lines, eq(lines.id, bankMatches.lineId))
			.innerJoin(entries, eq(entries.id, lines.entryId))
			.innerJoin(processorFees, eq(processorFees.entryId, entries.id))
			.where(
				and(
					active,
					eq(bankMatches.transactionId, id),
					isNotNull(bankMatches.recorded),
					ne(entries.id, entryId),
				),
			);
		for (const fee of fees)
			await reverseEntry(tx, actor, {
				entryId: fee.id,
				accountingDate: fee.day,
				reference: `Undo ${fee.reference}`.slice(0, 120),
			});
		await tx
			.update(bankMatches)
			.set({ releasedAt: new Date() })
			.where(and(active, eq(bankMatches.transactionId, id)));
		await logChange(tx, actor, "transaction", id, "unmatch", {
			reversed: entryId,
		});
	}
}

// What the application matched to these entries by itself, before an import that
// brought them is taken back. The lines are free again, and nobody has to undo
// what nobody did. Ends each match as a whole, as above.
export async function releaseAutomatic(
	tx: LedgerTransaction,
	actor: Actor,
	entryIds: string[],
) {
	const allowed = modify(actor);
	const released = await tx
		.update(bankMatches)
		.set({ releasedAt: new Date() })
		.where(
			and(
				allowed,
				isNull(bankMatches.releasedAt),
				isNotNull(bankMatches.automatic),
				sql`${bankMatches.transactionId} in (select m.transaction_id from bank_match m join journal_line l on l.id=m.line_id
 where m.released_at is null and l.entry_id=any(${sql.param(entryIds)}::uuid[]))`,
			),
		)
		.returning({ id: bankMatches.transactionId });
	await logChanges(
		tx,
		actor,
		"transaction",
		"unmatch",
		[...new Set(released.map((row) => row.id))].map((id) => ({
			id,
			metadata: { reason: "import undone" },
		})),
	);
}

// The journal's own "Reverse entry". Other records reverse their entries
// themselves, after the same check.
export async function reverseFromJournal(
	tx: LedgerTransaction,
	actor: Actor,
	request: z.infer<typeof reverseSchema>,
) {
	actor = under(actor, "accounting.correct");
	await tx
		.select({ id: association.singleton })
		.from(association)
		.where(modify(actor))
		.for("update");
	await releaseBankLines(tx, actor, request.entryId, "entry");
	return reverseEntry(tx, actor, request);
}
