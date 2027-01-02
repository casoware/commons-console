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
import { db } from "#/db";
import {
	association,
	documentVersions,
	reconciliations,
	stripePayouts,
} from "#/db/schema";
import {
	type Actor,
	can,
	type JobActor,
	under,
} from "#/features/access/access-sql.server";
import { needsRight } from "#/features/access/rights";
import { attachable } from "#/features/documents/publications.server";
import { dayOf } from "#/features/properties/access.server";
import {
	appendAuditEvents,
	createAuditActor,
	createAuditSubject,
} from "#/integrations/audit-log/audit.server";
import { compareBalances } from "./bank-balance.server";
import { type FinanceChange, priorYear } from "./finance";
import {
	bankAccounts,
	bankFeed,
	bankMatches,
	bankRules,
	bankTransactions,
	budgetRevisions,
	clearanceEvents,
	feedExceptions,
	statementImports,
	statementRows,
} from "./finance-schema";
import { ensureYears } from "./fiscal.server";
import {
	fiscalPeriods,
	funds,
	journalEntries,
	journalLines,
	ledgerAccounts,
} from "./schema";
import { AccountingError, type LedgerTransaction as Tx } from "./setup.server";
import {
	appendedCheck,
	describeBook,
	earlyLine,
	openBook,
} from "./statement-book.server";
import { plainAccount } from "./statement-lines.server";

export const modify = (actor: Actor) =>
	sql<boolean>`${can(actor, "accounting.view")} and ${can(actor, "accounting.correct")}`;
export const unavailable =
	"Access unavailable or record changed. Refresh to check.";
/** One event for each of several records that change together. */
export async function logChanges(
	tx: Tx,
	actor: JobActor,
	entity: string,
	operation: string,
	changed: { id: string; metadata?: Record<string, unknown> }[],
) {
	await appendAuditEvents(
		tx,
		changed.map(({ id, metadata }) => ({
			actor: createAuditActor("user", actor.userId),
			subject: createAuditSubject(entity, id),
			action: `accounting.${entity}.${operation}`,
			metadata: { officeId: actor.officeId ?? null, ...metadata },
		})),
	);
}
export const logChange = (
	tx: Tx,
	actor: JobActor,
	entity: string,
	id: string,
	operation: string,
	metadata: Record<string, unknown> = {},
) => logChanges(tx, actor, entity, operation, [{ id, metadata }]);

export async function readFinance(
	actor: Actor,
	database: Pick<typeof db, "transaction"> = db,
) {
	const view = can(actor, "accounting.view");
	return database.transaction(
		async (tx) => {
			const [access] = await tx
				.select({
					correct: modify(actor),
					post: can(actor, "accounting.post"),
					export: can(actor, "accounting.export"),
				})
				.from(association)
				.where(view);
			if (!access) throw new AccountingError(needsRight("accounting.view"));
			const {
				storageKey: _key,
				digest: _digest,
				...receipt
			} = getTableColumns(statementImports);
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
			return {
				access,
				book,
				balances: (await compareBalances(tx, view, banks, book)).compared,
				// What explains each line, with the other side of its entry.
				matches: await tx
					.select({
						transactionId: bankMatches.transactionId,
						lineId: bankMatches.lineId,
						recorded: bankMatches.recorded,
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
					.innerJoin(
						journalEntries,
						eq(journalEntries.id, journalLines.entryId),
					)
					.where(and(view, isNull(bankMatches.releasedAt))),
				rules: await tx
					.select({
						id: bankRules.id,
						bankId: bankRules.bankId,
						wording: bankRules.wording,
						direction: bankRules.direction,
						accountId: bankRules.accountId,
						fundId: bankRules.fundId,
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
				banks,
				// What a reconciliation may keep as the bank's own statement.
				evidence: access.correct
					? await tx
							.select({
								id: documentVersions.id,
								name: documentVersions.name,
								version: documentVersions.version,
							})
							.from(documentVersions)
							.where(and(view, attachable(actor, "statement")))
							.orderBy(desc(documentVersions.createdAt))
					: [],
				clearances: await tx
					.selectDistinctOn([clearanceEvents.lineId])
					.from(clearanceEvents)
					.where(view)
					.orderBy(asc(clearanceEvents.lineId), desc(clearanceEvents.revision)),
				budgets: await tx
					.select()
					.from(budgetRevisions)
					.where(view)
					.orderBy(desc(budgetRevisions.revision)),
				imports: await tx
					.select({
						...receipt,
						importedOn: dayOf(statementImports.createdAt),
					})
					.from(statementImports)
					.where(view)
					.orderBy(desc(statementImports.createdAt)),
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
					.orderBy(desc(bankTransactions.occurredOn)),
				// Lines that could not be imported and nobody has looked at yet.
				exceptions: await tx
					.select({
						id: feedExceptions.id,
						bankId: feedExceptions.bankId,
						reason: feedExceptions.reason,
						occurredOn: feedExceptions.occurredOn,
						amount: feedExceptions.amount,
						description: feedExceptions.description,
					})
					.from(feedExceptions)
					.where(and(modify(actor), isNull(feedExceptions.reviewedAt)))
					.orderBy(feedExceptions.occurredOn, feedExceptions.createdAt),
				// What the feed brought from before its first day, for the clean-up.
				early: await tx
					.select({
						id: bankTransactions.id,
						bankId: bankTransactions.bankId,
						occurredOn: bankTransactions.occurredOn,
						cents: bankTransactions.cents,
						description: bankTransactions.description,
					})
					.from(bankTransactions)
					.innerJoin(bankFeed, earlyLine(bankFeed.startedOn))
					.where(modify(actor))
					.orderBy(bankTransactions.occurredOn, bankTransactions.cents),
				observations: await tx
					.select({
						transactionId: statementRows.transactionId,
						importId: statementRows.importId,
						rowNumber: statementRows.rowNumber,
						outcome: statementRows.outcome,
					})
					.from(statementRows)
					.where(view),
			};
		},
		{ isolationLevel: "repeatable read", accessMode: "read only" },
	);
}

async function budget(
	tx: Tx,
	actor: Actor,
	input: Extract<FinanceChange, { action: "budgets" | "copy" }>,
	allowed: SQL<boolean>,
) {
	await ensureYears(tx, [input.yearEnd]);
	const [period] = await tx
		.select({ id: fiscalPeriods.id })
		.from(fiscalPeriods)
		.where(and(allowed, eq(fiscalPeriods.yearEnd, input.yearEnd)))
		.limit(1);
	const [fund] = await tx
		.select({ id: funds.id })
		.from(funds)
		.where(and(allowed, eq(funds.id, input.fundId), eq(funds.active, true)));
	if (!period || !fund)
		throw new AccountingError("Choose a fiscal year and an active fund.");
	const current = and(
		allowed,
		eq(budgetRevisions.yearEnd, input.yearEnd),
		eq(budgetRevisions.fundId, input.fundId),
	);
	if (input.action === "copy") {
		const [exists] = await tx
			.select()
			.from(budgetRevisions)
			.where(current)
			.limit(1);
		if (exists)
			throw new AccountingError(
				"Only an empty annual budget can receive a copy.",
			);
		const { rows } = await tx.execute<{ id: string }>(sql`
 insert into ${budgetRevisions} (year_end,fund_id,account_id,revision,cents,reason,copied_from,actor_id,office_id)
 select distinct on (account_id) ${input.yearEnd}::date,fund_id,account_id,1,cents,'Copied prior year',id,${actor.userId},${actor.officeId ?? null}::uuid
 from ${budgetRevisions} where ${allowed} and fund_id=${input.fundId} and year_end=${priorYear(input.yearEnd)}
 order by account_id,revision desc returning id`);
		if (!rows.length)
			throw new AccountingError("There is no prior-year budget for this fund.");
		await logChange(tx, actor, "fund", input.fundId, "copy-budget", {
			yearEnd: input.yearEnd,
			rows: rows.length,
		});
		return;
	}
	const { lines, reason } = input;
	if (new Set(lines.map((line) => line.accountId)).size !== lines.length)
		throw new AccountingError("An account can stand in a budget once.");
	for (const line of lines) {
		const [previous] = await tx
			.select()
			.from(budgetRevisions)
			.where(and(current, eq(budgetRevisions.accountId, line.accountId)))
			.orderBy(desc(budgetRevisions.revision))
			.limit(1);
		if ((previous?.revision ?? 0) !== line.revision)
			throw new AccountingError(unavailable);
		const {
			rows: [row],
		} = await tx.execute<{ id: string }>(sql`
 insert into ${budgetRevisions} (year_end,fund_id,account_id,revision,cents,reason,actor_id,office_id)
 select ${input.yearEnd},${input.fundId},id,${line.revision + 1},${line.cents},${reason},${actor.userId},${actor.officeId ?? null}
 from ${ledgerAccounts} where ${allowed} and id=${line.accountId} and kind in ('income','expense') and (active or ${Boolean(previous)}) returning id`);
		if (!row) throw new AccountingError("Choose an income or expense account.");
		await logChange(tx, actor, "budget", row.id, "save", {
			revision: line.revision + 1,
		});
	}
}

export async function changeFinance(
	tx: Tx,
	actor: Actor,
	input: FinanceChange,
) {
	actor = under(actor, "accounting.correct");
	const allowed = modify(actor);
	const [settings] = await tx
		.select({ id: association.singleton })
		.from(association)
		.where(allowed)
		.for("update");
	if (!settings) throw new AccountingError(unavailable);
	switch (input.action) {
		case "budgets":
		case "copy":
			return budget(tx, actor, input, allowed);
		case "bank": {
			const {
				rows: [bank],
			} = await tx.execute<{ id: string }>(sql`
 insert into ${bankAccounts} (account_id,kind,zero_opening_on,institution,last_digits,actor_id,office_id)
 select id,${input.kind},${input.zeroOpeningOn ?? null},${input.institution},${input.lastDigits},${actor.userId},${actor.officeId ?? null}
 from ${ledgerAccounts} where ${allowed} and id=${input.accountId} and kind='asset' and active
 on conflict do nothing returning id`);
			if (!bank)
				throw new AccountingError("Select an active asset without a register.");
			return logChange(tx, actor, "bank", bank.id, "create", {
				accountId: input.accountId,
				zeroOpeningOn: input.zeroOpeningOn ?? null,
			});
		}
		case "rule": {
			const { bankId, wording, direction, accountId, fundId } = input;
			const [fund] = await tx
				.select({ id: funds.id })
				.from(funds)
				.where(and(allowed, eq(funds.id, fundId), eq(funds.active, true)));
			if (!fund || !(await plainAccount(tx, allowed, accountId)))
				throw new AccountingError(
					"Choose an active fund, and an account that entries from the bank can use.",
				);
			const {
				rows: [rule],
			} = await tx.execute<{ id: string }>(sql`
 insert into ${bankRules} (bank_id,wording,direction,account_id,fund_id,actor_id,office_id)
 select ${bankId}::uuid,${wording},${direction},${accountId}::uuid,${fundId}::uuid,${actor.userId},${actor.officeId ?? null}::uuid
 where ${allowed} and (${bankId}::uuid is null or exists(select 1 from ${bankAccounts} where id=${bankId}::uuid)) returning id`);
			if (!rule) throw new AccountingError(unavailable);
			return logChange(tx, actor, "bank-rule", rule.id, "create", {
				direction,
				accountId,
				fundId,
			});
		}
		case "unrule": {
			const [rule] = await tx
				.update(bankRules)
				.set({ retiredAt: new Date() })
				.where(
					and(
						allowed,
						eq(bankRules.id, input.ruleId),
						isNull(bankRules.retiredAt),
					),
				)
				.returning({ id: bankRules.id });
			if (!rule) throw new AccountingError(unavailable);
			return logChange(tx, actor, "bank-rule", rule.id, "retire");
		}
		case "identify": {
			const { institution, lastDigits } = input;
			const [bank] = await tx
				.update(bankAccounts)
				.set({ institution, lastDigits })
				.where(and(allowed, eq(bankAccounts.id, input.bankId)))
				.returning({ id: bankAccounts.id });
			if (!bank) throw new AccountingError(unavailable);
			return logChange(tx, actor, "bank", bank.id, "identify");
		}
		case "clear": {
			const paired = await tx.execute(
				sql`select 1 from bank_reconciliation r, jsonb_array_elements(r.snapshot->'book') b where ${allowed} and r.reopened_at is null and b->>'id'=${input.lineId} and b->>'matched' is not null`,
			);
			if (paired.rowCount)
				throw new AccountingError(
					"Reopen the reconciliation to change its cleared dates.",
				);
			const [last] = await tx
				.select()
				.from(clearanceEvents)
				.where(and(allowed, eq(clearanceEvents.lineId, input.lineId)))
				.orderBy(desc(clearanceEvents.revision))
				.limit(1);
			if ((last?.revision ?? 0) !== input.revision)
				throw new AccountingError(unavailable);
			const {
				rows: [event],
			} = await tx.execute<{ id: string }>(sql`
 insert into ${clearanceEvents} (line_id,revision,cleared_on,actor_id,office_id)
 select l.id,${input.revision + 1},${input.clearedOn},${actor.userId},${actor.officeId ?? null}
 from ${journalLines} l join ${bankAccounts} b on b.account_id=l.account_id
 where ${allowed} and l.id=${input.lineId} returning id`);
			if (!event) throw new AccountingError(unavailable);
			return logChange(tx, actor, "clearance", event.id, "record", {
				lineId: input.lineId,
				revision: input.revision + 1,
			});
		}
	}
}
