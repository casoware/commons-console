import { and, eq, isNull, sql } from "drizzle-orm";
import { db } from "#/db";
import {
	association,
	invoices,
	payables,
	receipts,
	reconciliations,
} from "#/db/schema";
import { type Actor, can } from "#/features/access/access-sql.server";
import { needsRight } from "#/features/access/rights";
import { today } from "#/features/properties/access.server";
import { lacksForBills } from "#/features/vendors/rights.server";
import { compareBalances } from "./bank-balance.server";
import { modify } from "./finance.server";
import {
	bankAccounts,
	bankFeed,
	bankMatching,
	bankTransactions,
	feedExceptions,
} from "./finance-schema";
import type { Uses } from "./posting";
import { ledgerAccounts } from "./schema";
import { AccountingError } from "./setup.server";
import { feedHealth } from "./simplefin.server";
import { openBook, reviewBankLine } from "./statement-book.server";
import { findTransfers } from "./transfers.server";

/** The numbers that stand beside the work on every accounting page. */
export async function readFigures(
	actor: Actor,
	database: Pick<typeof db, "transaction"> = db,
	files?: Parameters<typeof compareBalances>[4],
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
			const { compared, unread: unstated } = await compareBalances(
				tx,
				view,
				banks.map((row) => row.bank),
				book,
				files,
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
			const [matching] = await tx
				.select({ active: bankMatching.active, ranAt: bankMatching.ranAt })
				.from(bankMatching)
				.where(view);
			const fed = Object.values(feed?.mapped ?? {});
			// Where the last bank fee and the last interest went.
			const { rows: last } = await tx.execute<{
				kind: "fee" | "interest";
				account: string;
			}>(sql`
 select distinct on (e.kind) e.kind,l.account_id as account
 from journal_entry e join journal_line l on l.entry_id=e.id join ledger_account a on a.id=l.account_id
 where ${view} and a.active and ((e.kind='fee' and a.kind='expense') or (e.kind='interest' and a.kind='income'))
 and not exists(select 1 from journal_entry undo where undo.reversal_of=e.id)
 order by e.kind,e.accounting_date desc,e.posted_at desc`);
			const moved = [...(await findTransfers(tx, view)).keys()];
			const { rows: used } = await tx.execute<Uses & { fund: string }>(sql`
 select f.id as fund,exists(select 1 from ${invoices} i where i.fund_id=f.id) or exists(select 1 from ${receipts} r where r.fund_id=f.id) as billing,
 exists(select 1 from ${payables} p where p.fund_id=f.id and p.state not in ('rejected','void')) as bills,
 exists(select 1 from journal_line l where l.fund_id=f.id and l.entry_id=any(${sql.param(moved)}::uuid[])) as transfers
 from fund f where ${view}`);
			return {
				access,
				// The rights somebody would need to see what vendors are owed and paid.
				lacks: await lacksForBills(tx, actor),
				today: access.today,
				// Every time that is shown is the time at the association.
				zone: access.zone,
				// What each fund deals with, and so which accounts it needs.
				uses: Object.fromEntries(
					used.map(({ fund, ...uses }): [string, Uses] => [fund, uses]),
				),
				usual: Object.fromEntries(
					last.map((row) => [row.kind, row.account]),
				) as { fee?: string; interest?: string },
				feed: await feedHealth(tx, view),
				matching: matching ?? { active: true, ranAt: null },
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
						// A file has to be added again to show the bank's balance.
						unstated: unstated.includes(bank.id),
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
