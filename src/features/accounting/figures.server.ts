import { and, eq, isNull, sql } from "drizzle-orm";
import { db } from "#/db";
import { association, reconciliations } from "#/db/schema";
import { type Actor, can } from "#/features/access/access-sql.server";
import { needsRight } from "#/features/access/rights";
import { today } from "#/features/properties/access.server";
import { compareBalances } from "./bank-balance.server";
import { modify } from "./finance.server";
import {
	bankAccounts,
	bankFeed,
	bankTransactions,
	feedExceptions,
} from "./finance-schema";
import { ledgerAccounts } from "./schema";
import { AccountingError } from "./setup.server";
import { feedHealth } from "./simplefin.server";
import { openBook, reviewBankLine } from "./statement-book.server";

/** The numbers that stand beside the work on every accounting page. */
export async function readFigures(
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
					approve: can(actor, "accounting.approve"),
					publish: can(actor, "accounting.publish"),
					export: can(actor, "accounting.export"),
					today: sql<string>`${today}::text`,
					zone: association.timezone,
				})
				.from(association)
				.where(view);
			if (!access) throw new AccountingError(needsRight("accounting.view"));
			const { rows: balances } = await tx.execute<{
				account: string;
				fund: string;
				cents: string;
			}>(sql`
 select l.account_id as account,l.fund_id as fund,sum(case when l.side='debit' then l.cents else -l.cents end)::text as cents
 from journal_line l join journal_entry e on e.id=l.entry_id where ${view} and e.accounting_date<=${access.today}::date group by 1,2`);
			const banks = await tx
				.select({
					bank: bankAccounts,
					code: ledgerAccounts.code,
					name: ledgerAccounts.name,
				})
				.from(bankAccounts)
				.innerJoin(
					ledgerAccounts,
					eq(ledgerAccounts.id, bankAccounts.accountId),
				)
				.where(view)
				.orderBy(ledgerAccounts.code);
			const book: Record<string, Awaited<ReturnType<typeof openBook>>> = {};
			for (const { bank } of banks)
				book[bank.id] = await openBook(tx, view, bank.accountId);
			const compared = await compareBalances(
				tx,
				view,
				banks.map((row) => row.bank),
				book,
			);
			const lines = await tx
				.select({
					bankId: bankTransactions.bankId,
					review: sql<number>`count(*) filter (where ${reviewBankLine})::int`,
					pending: sql<number>`count(*) filter (where ${bankTransactions.pending} and ${bankTransactions.resolution} is null)::int`,
					last: sql<string | null>`max(${bankTransactions.occurredOn})::text`,
				})
				.from(bankTransactions)
				.where(view)
				.groupBy(bankTransactions.bankId);
			const settled = await tx
				.selectDistinctOn([reconciliations.bankId], {
					bankId: reconciliations.bankId,
					through: reconciliations.endsOn,
					closing: sql<number>`(${reconciliations.statement}->>'closing')::float8`,
				})
				.from(reconciliations)
				.where(and(view, isNull(reconciliations.reopenedAt)))
				.orderBy(reconciliations.bankId, sql`${reconciliations.endsOn} desc`);
			const unread = await tx
				.select({
					bankId: feedExceptions.bankId,
					n: sql<number>`count(*)::int`,
				})
				.from(feedExceptions)
				.where(and(view, isNull(feedExceptions.reviewedAt)))
				.groupBy(feedExceptions.bankId);
			const [feed] = await tx
				.select({ mapped: bankFeed.mapped })
				.from(bankFeed)
				.where(view);
			const fed = Object.values(feed?.mapped ?? {});
			return {
				access,
				today: access.today,
				// Every time that is shown is the time at the association.
				zone: access.zone,
				feed: await feedHealth(tx, view),
				balances: balances.map((row) => ({
					accountId: row.account,
					fundId: row.fund,
					cents: Number(row.cents),
				})),
				banks: banks.map(({ bank, code, name }) => {
					const counts = lines.find((row) => row.bankId === bank.id);
					const last = settled.find((row) => row.bankId === bank.id);
					return {
						id: bank.id,
						accountId: bank.accountId,
						kind: bank.kind,
						institution: bank.institution,
						lastDigits: bank.lastDigits,
						zeroOpeningOn: bank.zeroOpeningOn,
						code,
						name,
						balance: balances
							.filter((row) => row.account === bank.accountId)
							.reduce((n, row) => n + Number(row.cents), 0),
						compared: compared[bank.id] ?? null,
						review: counts?.review ?? 0,
						pending: counts?.pending ?? 0,
						lastLine: counts?.last ?? null,
						unread: unread.find((row) => row.bankId === bank.id)?.n ?? 0,
						reconciled: last
							? { through: last.through, closing: last.closing }
							: null,
						fed: fed.includes(bank.id),
					};
				}),
			};
		},
		{ isolationLevel: "repeatable read", accessMode: "read only" },
	);
}
export type BankFigures = Awaited<
	ReturnType<typeof readFigures>
>["banks"][number];
