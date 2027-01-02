import { sql } from "drizzle-orm";
import { db } from "#/db";
import { type Actor, can } from "../access/access-sql.server";
import { fiscalYear } from "../accounting/fiscal";
import type { Tx } from "../billing/context.server";
import { requireBilling } from "../billing/model";
import { dayDistance, plusDays } from "../payments/model";
import { today } from "../properties/access.server";
import { isOutdated } from "./close.server";
import { buildReport, undeposited } from "./reports.server";
import { controlGaps } from "./statements.server";

// Counted beside the bank accounts already, line by line.
const elsewhere = [
	"Pending bank activity",
	"Possible duplicates",
	"Unmatched deposits",
	"New bank withdrawals",
	"Unreconciled registers",
];
const moving = ["Deposits in transit", "Outstanding withdrawals"];
// A check can take a while. After this long somebody should ask.
const slow = 60;

/**
 * What a treasurer should look at in the books of this year, and what the bank
 * accounts held at the end of each of the last twelve months.
 */
export async function readFindings(actor: Actor) {
	return db.transaction((tx) => findingsOf(tx, actor), {
		isolationLevel: "repeatable read",
		accessMode: "read only",
	});
}
export async function findingsOf(tx: Tx, actor: Actor) {
	const view = can(actor, "accounting.view");
	const {
		rows: [now],
	} = await tx.execute<{ day: string; month: number; last: number }>(sql`
 select ${today}::text as day,fiscal_end_month as month,fiscal_end_day as last from association where ${view}`);
	requireBilling(now);
	const year = fiscalYear(now.day, { month: now.month, day: now.last });
	const report = await buildReport(tx, actor, {
		from: year.startsOn,
		to: now.day,
	});
	const { reports, totals } = report;
	const gaps = await controlGaps(tx, view, report);
	const { rows: old } = await tx.execute<{ n: number }>(sql`
 select count(*)::int as n from financial_close where ${view} and ${isOutdated}`);
	const { rows: cash } = await tx.execute<{ label: string; cents: string }>(sql`
 select to_char(m,'Mon YYYY') as label,coalesce((select sum(case when l.side='debit' then l.cents else -l.cents end)
  from journal_line l join journal_entry e on e.id=l.entry_id join bank_account b on b.account_id=l.account_id
  where e.accounting_date<(m+interval '1 month')::date and e.accounting_date<=${now.day}::date),0)::text as cents
 from generate_series(date_trunc('month',${now.day}::date)-interval '11 months',date_trunc('month',${now.day}::date),interval '1 month') m
 where ${view} order by m`);
	const since = plusDays(now.day, -slow);
	// The label of what waits for the bank says who waits longest.
	const waiting = reports.exceptions
		.filter((row) => row.label === undeposited)
		.sort((a, b) => (a.date ?? "").localeCompare(b.date ?? ""));
	const [oldest] = waiting;
	const days = oldest?.date ? dayDistance(oldest.date, now.day) : 0;
	return {
		year,
		income: totals.income,
		expenses: totals.expenses,
		cash: cash.map((row) => ({ label: row.label, cents: Number(row.cents) })),
		// Closed periods whose statements no longer hold.
		outdated: old[0].n,
		// Control accounts that hold something else than what is open.
		gaps: gaps.map(({ name, fund, gap }) => ({
			name: `${name}, ${fund.name}`,
			cents: gap,
		})),
		rows: [
			...waiting.map((row) => ({
				...row,
				label: `Payments to deposit, the oldest ${oldest.detail}, received ${days === 1 ? "1 day" : `${days} days`} ago`,
			})),
			...reports.exceptions.filter((row) => row.label !== undeposited),
		]
			.filter((row) => !elsewhere.includes(row.label))
			.filter(
				(row) => !moving.includes(row.label) || (row.date ?? now.day) < since,
			)
			.map((row) =>
				moving.includes(row.label)
					? { ...row, label: `Not at the bank after ${slow} days` }
					: row,
			),
	};
}
