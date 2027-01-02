import { and, eq, inArray, isNull, sql } from "drizzle-orm";
import { type Actor, can } from "../access/access-sql.server";
import { fiscalYear } from "../accounting/fiscal";
import { balances } from "../billing/context.server";
import { allocations, invoices, receipts } from "../billing/schema";
import { type Database, today } from "../properties/access.server";
import { monthEnd, type Range } from "../reports/periods";

type Tx = Parameters<Parameters<Database["transaction"]>[0]>[0];
const snapshot = {
	accessMode: "read only",
	isolationLevel: "repeatable read",
} as const;

/** Money that came in, not credit that moved and not what was given up. */
export const cameIn = inArray(receipts.kind, [
	"check",
	"cash",
	"external",
	"provider",
]);
/** Which of these payments are money. The caller may see all of them. */
export async function onlyMoney(db: Database, ids: string[]) {
	if (!ids.length) return new Set<string>();
	const rows = await db
		.select({ id: receipts.id })
		.from(receipts)
		.where(and(inArray(receipts.id, ids), cameIn));
	return new Set(rows.map((row) => row.id));
}

async function facts(tx: Tx, a: Actor) {
	const { rows } = await tx.execute<{
		day: string;
		month: number;
		last: number;
		first: string | null;
	}>(sql`
 select ${today}::text as day,fiscal_end_month as month,fiscal_end_day as last,
 (select min(accounting_date)::text from journal_entry) as first
 from association where ${can(a, "accounting.view")}`);
	return rows[0];
}
/** The last twelve months, which a chart starts from. */
const lastYear = (day: string): Range => ({
	from: `${monthEnd(day, -12).slice(0, 8)}01`,
	to: day,
});
/**
 * What each fund held in the bank accounts at the end of every month of the
 * period, and now. It is the same sum of ledger lines that the reports print.
 */
async function cash(tx: Tx, a: Actor, { from, to }: Range) {
	const { rows } = await tx.execute<{
		code: string;
		name: string;
		at: string;
		cents: string;
	}>(sql`
 with point as (
  select least((m+interval '1 month'-interval '1 day')::date,${to}::date) as at
  from generate_series(date_trunc('month',${from}::date),${to}::date,case when ${to}::date-${from}::date>1100 then interval '3 months' else interval '1 month' end) m
  union select ${to}::date
 ), moved as (
  select l.fund_id,e.accounting_date as day,sum(case when l.side='debit' then l.cents else -l.cents end) as cents
  from journal_line l join journal_entry e on e.id=l.entry_id join bank_account b on b.account_id=l.account_id
  where ${can(a, "accounting.view")} group by 1,2
 )
 select f.code,f.name,p.at::text,coalesce(sum(m.cents) filter (where m.day<=p.at),0)::text as cents
 from point p cross join fund f join moved m on m.fund_id=f.id
 group by f.code,f.name,p.at order by p.at,f.code`);
	const funds = [...new Map(rows.map((row) => [row.code, row.name]))].map(
		([code, name]) => ({ code, name }),
	);
	const points = [...new Set(rows.map((row) => row.at))].map((at) => ({
		at,
		funds: Object.fromEntries(
			rows
				.filter((row) => row.at === at)
				.map((row) => [row.code, Number(row.cents)]),
		),
	}));
	return { funds, points };
}
/** The chart for another period. Nothing without the right to see the books. */
export async function cashByFund(db: Database, a: Actor, range: Range) {
	return db.transaction(
		async (tx) => ((await facts(tx, a)) ? cash(tx, a, range) : null),
		snapshot,
	);
}

/**
 * The figures of the books for the overview: what is in the bank by fund, what
 * owners owe and how much of this year's invoices is paid. Nothing at all for
 * somebody who may not see the books.
 */
export async function money(db: Database, a: Actor) {
	return db.transaction(async (tx) => {
		const now = await facts(tx, a);
		if (!now) return null;
		const fiscal = { month: now.month, day: now.last };
		const range = lastYear(now.day);
		const chart = await cash(tx, a, range);
		const issued = await balances(
			tx,
			sql<boolean>`${can(a, "accounting.view")} and ${invoices.entryId} is not null and ${invoices.voidEntryId} is null`,
		);
		const parts = issued.flatMap((bill) =>
			bill.installments.filter((part) => part.remaining > 0),
		);
		const sum = (rows: { remaining: number }[]) =>
			rows.reduce((n, row) => n + row.remaining, 0);
		const late = (part: { dueOn: string }) => part.dueOn < now.day;
		// Early in a year nothing is billed yet. Then the last one says more.
		const year = fiscalYear(now.day, fiscal);
		const inYear = (one: typeof year) =>
			issued.filter(
				(bill) =>
					bill.issueDate >= one.startsOn && bill.issueDate <= one.endsOn,
			);
		const before = fiscalYear(
			`${Number(year.startsOn.slice(0, 4)) - 1}${year.startsOn.slice(4)}`,
			fiscal,
		);
		const shown = inYear(year).length ? year : before;
		const bills = inYear(shown);
		const open = bills.flatMap((bill) => bill.installments);
		const billed = open.reduce((n, part) => n + part.cents, 0);
		const pastDue = sum(open.filter(late));
		const notDue = sum(open.filter((part) => !late(part)));
		// What was given up is not owed any more, and nobody paid it.
		const [given] = bills.length
			? await tx
					.select({
						cents: sql<string>`coalesce(sum(${allocations.cents}),0)::text`,
					})
					.from(allocations)
					.innerJoin(receipts, eq(receipts.id, allocations.receiptId))
					.where(
						and(
							can(a, "accounting.view"),
							isNull(receipts.reversalId),
							inArray(receipts.kind, ["writeoff", "credit", "adjustment"]),
							inArray(
								allocations.invoiceId,
								bills.map((bill) => bill.id),
							),
						),
					)
			: [];
		const waived = Number(given?.cents ?? 0);
		return {
			today: now.day,
			fiscal,
			first: now.first ?? undefined,
			range,
			cash: chart,
			owed: {
				cents: sum(parts),
				pastDue: sum(parts.filter(late)),
				invoices: new Set(parts.map((part) => part.invoiceId)).size,
			},
			year: {
				...shown,
				bills: bills.length,
				billed,
				collected: billed - pastDue - notDue - waived,
				waived,
				pastDue,
				notDue,
			},
		};
	}, snapshot);
}
export type Money = NonNullable<Awaited<ReturnType<typeof money>>>;
