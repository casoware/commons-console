// What the application does with bank lines by itself. Whatever is clear is
// matched, and a charge or interest of the bank, or a line with a rule, is
// recorded. People see what is left.
import { and, eq, isNull, sql } from "drizzle-orm";
import type { db } from "#/db";
import { association } from "#/db/schema";
import { today } from "#/features/properties/access.server";
import { report } from "#/lib/fault.server";
import { isPublic } from "#/lib/public-error";
import { readBooks } from "./books.server";
import { logChanges, unavailable } from "./finance.server";
import { bankMatches, bankMatching, bankTransactions } from "./finance-schema";
import { matchingOn, system } from "./poster.server";
import { type Automatic, reviewOf, usualFund } from "./review";
import { ledgerAccounts } from "./schema";
import { AccountingError, type LedgerTransaction as Tx } from "./setup.server";
import { openBankLine, reviewBankLine } from "./statement-book.server";
import { record } from "./statement-lines.server";

type Database = Pick<typeof db, "transaction">;
type Doing<A extends Automatic["act"]> = Extract<Automatic, { act: A }> & {
	id: string;
};
// A line that is answered can make another one clear. Few are left by then.
const rounds = 8;

// Everything an answer depends on, in short. It counts rows rather than looking
// at times, because what began earlier can end later. The day is part of it, so
// that it runs once a day in any case.
const sight = sql<string>`md5(concat_ws('/',current_date,
 (select count(*) from journal_entry),
 (select count(*)||'-'||count(released_at) from bank_match),
 (select string_agg(concat(id,check_number,candidate_id),',' order by id) from bank_transaction where ${reviewBankLine} or (pending and resolution is null)),
 (select string_agg(concat(id,automatic),',' order by id) from bank_rule where retired_at is null),
 (select string_agg(concat(id,name,kind,active),',' order by id) from ledger_account),
 (select string_agg(concat(id,active),',' order by id) from fund),
 (select string_agg(concat(id,account_id,institution),',' order by id) from bank_account),
 (select count(*) from bank_reconciliation where reopened_at is null),
 (select count(*) from financial_close where reopened_at is null),
 (select count(*) from fiscal_period where locked)))`;

/**
 * Does everything that is clear, in one transaction. Nothing happens when it is
 * turned off or when nothing changed since the last time. Two at once are safe:
 * the association row lets one of them go first, as with every other change of
 * the books, and the second one then finds nothing to do.
 */
export async function matchWaiting(database: Database) {
	return database.transaction(async (tx) => {
		const look = async () => {
			const [now] = await tx
				.select({
					sight,
					seen: sql<string | null>`(select seen from bank_matching)`,
				})
				.from(association)
				.where(matchingOn);
			return now && now.sight !== now.seen ? now : undefined;
		};
		if (!(await look())) return null;
		await tx
			.select({ id: association.singleton })
			.from(association)
			.where(matchingOn)
			.for("update");
		// An import that is under way adds all of its lines first. Waiting for it
		// while it waits for another account of these would stop both.
		const { rows: accounts } = await tx.execute<{ free: boolean }>(sql`
 with own as (select id from bank_account where ${matchingOn} for no key update skip locked)
 select count(*)=(select count(*) from bank_account) as free from own`);
		if (!accounts[0]?.free || !(await look())) return null;
		// Nothing from before the first time is recorded.
		await tx.execute(sql`
 insert into ${bankMatching} (records_from) select ${today}::date where ${matchingOn}
 on conflict (singleton) do update set records_from=coalesce(bank_matching.records_from,excluded.records_from)`);
		const data = await readBooks(tx, system, matchingOn);
		const done = { matched: 0, joined: 0, recorded: 0 };
		const sure = () =>
			data.banks.flatMap(({ id }) =>
				reviewOf(data, id).review.flatMap(({ line, automatic }) =>
					automatic ? [{ id: line.id, bankId: id, ...automatic }] : [],
				),
			);
		const only = <A extends Automatic["act"]>(
			all: ReturnType<typeof sure>,
			act: A,
		) =>
			all.filter((one) => one.act === act) as (Doing<A> & {
				bankId: string;
			})[];
		let found = sure();
		for (let round = 0; round < rounds; round++) {
			const joins = only(found, "join");
			const matches = only(found, "match");
			if (!joins.length && !matches.length) break;
			await join(tx, joins);
			await match(tx, matches);
			done.joined += joins.length;
			done.matched += matches.length;
			// The same in what was read, without reading it all again.
			for (const { id, pendingId } of joins)
				for (const row of data.transactions) {
					if (row.id === id) row.candidateId = null;
					if (row.id === pendingId)
						Object.assign(row, { candidateId: id, resolution: "duplicate" });
				}
			const used = new Set(matches.flatMap((one) => one.lineIds));
			for (const [bankId, rows] of Object.entries(data.book))
				data.book[bankId] = rows.filter((row) => !used.has(row.id));
			data.matches.push(
				...matches.flatMap(({ id, lineIds }) =>
					lineIds.map((lineId) => ({
						transactionId: id,
						lineId,
						recorded: null,
						automatic: "",
						on: "",
						entryId: "",
						reference: "",
						day: "",
						source: "",
						other: [],
					})),
				),
			);
			found = sure();
		}
		done.recorded = await recordAll(tx, only(found, "record"), data.banks);
		await tx.execute(sql`
 insert into ${bankMatching} (ran_at,seen) select now(),${sight} where ${matchingOn}
 on conflict (singleton) do update set ran_at=excluded.ran_at,seen=excluded.seen`);
		return done;
	});
}

// Each line with its entries, all at once. What the database holds decides: a
// line or an entry that is taken, or a sum that is not the line, ends it all.
async function match(tx: Tx, items: Doing<"match">[]) {
	const rows = items.flatMap(({ id, lineIds, reason }) =>
		lineIds.map((line, index) => ({ id, line, position: index + 1, reason })),
	);
	if (!rows.length) return;
	const { rowCount } = await tx.execute(sql`
 insert into ${bankMatches} (transaction_id,line_id,position,automatic)
 select r.id,r.line,r.position,r.reason
 from jsonb_to_recordset(${JSON.stringify(rows)}::jsonb) r(id uuid,line uuid,position integer,reason text)
 join ${bankTransactions} on ${bankTransactions.id}=r.id where ${matchingOn} and ${openBankLine}
 on conflict do nothing`);
	const ids = sql.param(items.map(({ id }) => id));
	const { rowCount: wrong } = await tx.execute(sql`
 select t.id from bank_transaction t join bank_account b on b.id=t.bank_id
 join bank_match m on m.transaction_id=t.id and m.released_at is null join journal_line l on l.id=m.line_id
 where t.id=any(${ids}::uuid[]) group by t.id
 having sum(case when l.side='debit' then l.cents else -l.cents end)<>t.cents or bool_or(l.account_id<>b.account_id)`);
	if (rowCount !== rows.length || wrong) throw new AccountingError(unavailable);
	await logChanges(
		tx,
		system,
		"transaction",
		"match",
		items.map(({ id, lineIds, reason }) => ({
			id,
			metadata: { lines: lineIds.length, reason },
		})),
	);
}

// The posted line counts, and the pending one is set aside as the same. Neither
// loses anything that it said, so that a person can take it back.
async function join(tx: Tx, items: Doing<"join">[]) {
	for (const { id, pendingId, reason } of items) {
		const undecided = and(matchingOn, isNull(bankTransactions.resolution));
		const posted = await tx
			.update(bankTransactions)
			.set({ candidateId: null })
			.where(
				and(
					undecided,
					eq(bankTransactions.id, id),
					eq(bankTransactions.candidateId, pendingId),
					eq(bankTransactions.pending, false),
					isNull(bankTransactions.decidedBy),
				),
			);
		const pending = await tx
			.update(bankTransactions)
			.set({
				candidateId: id,
				resolution: "duplicate",
				reason,
				decidedAt: new Date(),
			})
			.where(
				and(
					undecided,
					eq(bankTransactions.id, pendingId),
					eq(bankTransactions.pending, true),
				),
			);
		if (!posted.rowCount || !pending.rowCount)
			throw new AccountingError(unavailable);
	}
	await logChanges(
		tx,
		system,
		"transaction",
		"join",
		items.map(({ id, pendingId, reason }) => ({
			id,
			metadata: { candidateId: pendingId, reason },
		})),
	);
}

// The one account of the chart that is for it. With two or none, a person says
// so once, and later lines with the same text follow.
const meant = {
	fee: [
		"expense",
		/\bbank(ing)?\b.*\b(fees?|charges?|costs?)\b|\b(service|account) charges?\b|\bcharges? of the bank\b/i,
	],
	interest: ["income", /\binterest\b/i],
} as const;

async function recordAll(
	tx: Tx,
	items: (Doing<"record"> & { bankId: string })[],
	banks: { id: string; accountId: string }[],
) {
	if (!items.length) return 0;
	const accounts = await tx
		.select()
		.from(ledgerAccounts)
		.where(and(matchingOn, eq(ledgerAccounts.active, true)));
	const { rows: held } = await tx.execute<{
		account: string;
		fund: string;
		cents: string;
	}>(sql`
 select l.account_id as account,l.fund_id as fund,sum(case when l.side='debit' then l.cents else -l.cents end)::text as cents
 from journal_line l join bank_account b on b.account_id=l.account_id where ${matchingOn} group by 1,2`);
	const balances = held.map((row) => ({
		accountId: row.account,
		fundId: row.fund,
		cents: Number(row.cents),
	}));
	const { rows: funds } = await tx.execute<{
		id: string;
		kind: string;
		name: string;
		active: boolean;
	}>(
		sql`select id,kind,name,active from fund where ${matchingOn} order by code`,
	);
	let count = 0;
	for (const { id, as, reason, bankId, ...item } of items) {
		const own = banks.find((bank) => bank.id === bankId)?.accountId;
		let { accountId } = item;
		if (!accountId && as !== "other") {
			const [kind, name] = meant[as];
			const named = accounts.filter(
				(row) => row.kind === kind && name.test(row.name),
			);
			if (named.length === 1) accountId = named[0].id;
		}
		const fundId =
			funds.find((fund) => fund.id === item.fundId && fund.active)?.id ??
			(own &&
				usualFund(
					own,
					balances,
					funds,
					accounts.find((row) => row.id === own)?.name,
				));
		if (!accountId || !fundId) continue;
		try {
			// One that cannot be recorded waits for a person and stops no other.
			await tx.transaction((part) =>
				record(part, { ...system, reason }, matchingOn, {
					action: "record",
					transactionId: id,
					fundId,
					entry: { kind: as, accountId },
				}),
			);
			count += 1;
		} catch (error) {
			if (!isPublic(error)) throw error;
		}
	}
	return count;
}

/**
 * Right after lines or entries arrived, so that nobody sees what is about to
 * disappear. What was asked for is done by now, whatever becomes of this. The
 * job looks again within a minute.
 */
export async function matchNow(database: Database) {
	try {
		await matchWaiting(database);
	} catch (error) {
		report(error, "bank matching");
	}
}
