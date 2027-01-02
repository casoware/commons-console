import { and, asc, desc, eq, isNull, type SQL, sql } from "drizzle-orm";
import { db } from "#/db";
import {
	association,
	bankAccounts,
	budgetRevisions,
	funds as fundTable,
	journalEntries,
	journalLines,
	ledgerAccounts,
	postingMappings,
	user,
} from "#/db/schema";
import { type Actor, can } from "../access/access-sql.server";
import { needsRight, needsRights } from "../access/rights";
import { feesBetween } from "../accounting/fees.server";
import { type FiscalEnd, fiscalYear } from "../accounting/fiscal";
import { origin } from "../accounting/journal";
import { normalSide } from "../accounting/setup";
import { findTransfers } from "../accounting/transfers.server";
import type { Tx } from "../billing/context.server";
import { requireBilling, total } from "../billing/model";
import { buckets, plusDays } from "../payments/model";
import { today } from "../properties/access.server";
import { fullName } from "../site/name.server";
import { lacksForBills } from "../vendors/rights.server";
import type { Report, Row } from "./model";
import { compared, monthEnd, type Range, stretches } from "./periods";
import { buildReport, postedLater, unapplied } from "./reports.server";
import { reconciliations } from "./schema";
import {
	type Cell,
	type Column,
	comparable,
	type Line,
	longDay,
	ofBills,
	ofOneDay,
	perFund,
	periodText,
	reportTitles,
	type Statement,
	type StatementRequest,
} from "./statement";

type Account = typeof ledgerAccounts.$inferSelect;
type Fund = typeof fundTable.$inferSelect;
/** What the entries of one kind did to an account in a fund. */
type Activity = {
	accountId: string;
	fundId: string;
	type: "opening" | "transfer" | "other";
	// Debits less credits before the first day, and both since.
	before: number;
	debit: number;
	credit: number;
};
/** One column of a statement: the days and the funds it is about. */
type Slice = { from: string; to: string; fund?: Fund; rows: Activity[] };
type Books = {
	tx: Tx;
	view: SQL<boolean>;
	name: string;
	fiscal: FiscalEnd;
	zone: string;
	// The first day of the books.
	first: string;
	accounts: Account[];
	funds: Fund[];
	banks: Set<string>;
	// Entries that only move money between the association's own accounts.
	transfers: Awaited<ReturnType<typeof findTransfers>>;
	// What automatic posting uses each account for.
	purposes: Map<string, string[]>;
	request: StatementRequest;
};
const owners = new Set(["receivables", "unapplied", "undeposited"]);
const safe = (value: string | null) => {
	const cents = Number(value ?? 0);
	requireBilling(
		Number.isSafeInteger(cents),
		"The total is outside the supported range.",
	);
	return cents;
};
const signed = sql`case when l.side='debit' then l.cents else -l.cents end`;
// Undoing an opening balance belongs to what it undoes.
const typeOf = ({ transfers }: Books) =>
	sql`case when coalesce(o.kind,e.kind)='opening' then 'opening' when e.id=any(${sql.param([...transfers.keys()])}::uuid[]) then 'transfer' else 'other' end`;

async function activity(
	books: Books,
	from: string,
	to: string,
	fundIds?: string[],
) {
	const { tx, view } = books;
	const { rows } = await tx.execute<{
		account: string;
		fund: string;
		type: Activity["type"];
		before: string | null;
		debit: string | null;
		credit: string | null;
	}>(sql`
 select l.account_id as account,l.fund_id as fund,${typeOf(books)} as type,
  (sum(${signed}) filter (where e.accounting_date<${from}::date))::text as before,
  (sum(l.cents) filter (where e.accounting_date>=${from}::date and l.side='debit'))::text as debit,
  (sum(l.cents) filter (where e.accounting_date>=${from}::date and l.side='credit'))::text as credit
 from journal_line l join journal_entry e on e.id=l.entry_id left join journal_entry o on o.id=e.reversal_of
 where ${view} and e.accounting_date<=${to}::date group by 1,2,3`);
	return rows
		.filter((row) => !fundIds || fundIds.includes(row.fund))
		.map(
			(row): Activity => ({
				accountId: row.account,
				fundId: row.fund,
				type: row.type,
				before: safe(row.before),
				debit: safe(row.debit),
				credit: safe(row.credit),
			}),
		);
}
const change = (row: Activity) => row.debit - row.credit;
const closing = (row: Activity) => row.before + change(row);
const before = (row: Activity) => row.before;
/** Adds up what a column holds for the accounts that are asked for. */
function add(
	slice: Slice,
	of: (row: Activity) => number,
	which: (row: Activity) => boolean,
) {
	return total(slice.rows.filter(which).map(of));
}

const short = new Intl.DateTimeFormat("en-US", {
	month: "short",
	day: "numeric",
	year: "numeric",
	timeZone: "UTC",
});
const dayTitle = (day: string) => short.format(new Date(day));
function rangeTitle({ from, to }: { from: string; to: string }) {
	const year = to.slice(0, 4);
	if (from === `${year}-01-01` && to === `${year}-12-31`) return year;
	return short.formatRange(new Date(from), new Date(to));
}

async function open(tx: Tx, view: SQL<boolean>, request: StatementRequest) {
	const [settings] = await tx
		.select({
			name: association.displayName,
			legal: association.legalName,
			month: association.fiscalEndMonth,
			day: association.fiscalEndDay,
			zone: association.timezone,
			first: sql<
				string | null
			>`(select min(accounting_date)::text from journal_entry)`,
		})
		.from(association)
		.where(view);
	requireBilling(settings, "Your rights do not open the books.");
	const books: Books = {
		tx,
		view,
		name: fullName(settings) ?? "",
		fiscal: { month: settings.month, day: settings.day },
		zone: settings.zone,
		first: settings.first ?? request.from,
		accounts: await tx
			.select()
			.from(ledgerAccounts)
			.where(view)
			.orderBy(asc(ledgerAccounts.code)),
		funds: await tx
			.select()
			.from(fundTable)
			.where(view)
			.orderBy(asc(fundTable.code)),
		purposes: new Map(
			(
				await tx
					.select({
						id: postingMappings.accountId,
						purposes: sql<
							string[]
						>`array_agg(${postingMappings.purpose}::text)`,
					})
					.from(postingMappings)
					.where(view)
					.groupBy(postingMappings.accountId)
			).flatMap((row) => (row.id ? [[row.id, row.purposes]] : [])),
		),
		banks: new Set(
			(
				await tx
					.select({ id: bankAccounts.accountId })
					.from(bankAccounts)
					.where(view)
			).map((row) => row.id),
		),
		transfers: await findTransfers(tx, view),
		request,
	};
	return books;
}
const fundOf = (books: Books) => {
	const { fund } = books.request;
	if (!fund) return;
	const found = books.funds.find((row) => row.code === fund);
	requireBilling(found, "There is no fund with this code.");
	return found;
};
/** The days of a report about one day begin with its fiscal year. */
const yearTo = (books: Books, to: string) => ({
	from: fiscalYear(to, books.fiscal).startsOn,
	to,
});
function otherRange(books: Books) {
	const { report, compare, from, to } = books.request;
	if (
		!compare ||
		compare === "budget" ||
		!comparable[report]?.includes(compare)
	)
		return;
	if (!ofOneDay.includes(report)) return compared({ from, to }, compare);
	return yearTo(
		books,
		compare === "prior"
			? plusDays(fiscalYear(to, books.fiscal).startsOn, -1)
			: compared({ from: to, to }, "year").to,
	);
}
/** The columns of amounts that somebody asked for, with what they are about. */
async function slices(books: Books, only?: Fund[]) {
	const { request } = books;
	const position = ofOneDay.includes(request.report);
	const fund = fundOf(books);
	const chosen = only ?? (fund ? [fund] : undefined);
	const ids = chosen?.map((row) => row.id);
	const range = position
		? yearTo(books, request.to)
		: { from: request.from, to: request.to };
	const main: Slice = {
		...range,
		fund: chosen?.length === 1 ? chosen[0] : undefined,
		rows: await activity(books, range.from, range.to, ids),
	};
	const column = (slice: Slice, title: string): Column => ({
		title,
		kind: "amount",
		from: position ? books.first : slice.from,
		to: slice.to,
		fund: slice.fund?.code,
	});
	const title = (slice: Slice) =>
		position ? dayTitle(slice.to) : rangeTitle(slice);
	// Every fund beside the others, and all of them together.
	if (request.split && !chosen && perFund.includes(request.report)) {
		const used = books.funds.filter((one) =>
			main.rows.some((row) => row.fundId === one.id),
		);
		const parts = used.map(
			(one): Slice => ({
				...range,
				fund: one,
				rows: main.rows.filter((row) => row.fundId === one.id),
			}),
		);
		return {
			slices: [...parts, main],
			columns: [
				...parts.map((part) => column(part, part.fund?.name ?? "")),
				column(main, "Total"),
			],
			finish: (cells: number[]): Cell[] => cells,
		};
	}
	const other = otherRange(books);
	if (!other)
		return {
			slices: [main],
			columns: [column(main, title(main))],
			finish: (cells: number[]): Cell[] => cells,
		};
	const second: Slice = {
		...other,
		fund: main.fund,
		rows: await activity(books, other.from, other.to, ids),
	};
	return {
		slices: [main, second],
		columns: [
			column(main, title(main)),
			column(second, title(second)),
			{ title: "Change", kind: "amount" } satisfies Column,
		],
		finish: ([now, then]: number[]): Cell[] => [now, then, total([now, -then])],
	};
}
type Columns = Awaited<ReturnType<typeof slices>>;

/** Builds the lines of a statement. Accounts without any amount are left out. */
function writer({ slices, finish }: Columns) {
	const lines: Line[] = [];
	// Never a zero with a sign.
	const cells = (value: (slice: Slice) => number) =>
		slices.map((slice) => value(slice) || 0);
	return {
		lines,
		section: (label: string, level = 0) =>
			lines.push({ kind: "section", label, level }),
		row(
			kind: "line" | "subtotal" | "total",
			label: string,
			value: (slice: Slice) => number,
			more: Partial<Line> & { always?: boolean } = {},
		) {
			const { always, hint, ...rest } = more;
			const found = cells(value);
			if (kind === "line" && !always && found.every((cents) => !cents)) return;
			lines.push({
				kind,
				label,
				cells: finish(found),
				...(hint && !found.every(Boolean) ? { hint } : {}),
				...rest,
			});
		},
		accounts(
			list: Account[],
			of: (row: Activity) => number,
			side: 1 | -1,
			level = 1,
		) {
			for (const account of list)
				this.row(
					"line",
					`${account.code} · ${account.name}`,
					(slice) =>
						side * add(slice, of, (row) => row.accountId === account.id),
					{ level, account: account.code },
				);
		},
	};
}
const ofKinds = (books: Books, ...kinds: Account["kind"][]) => {
	const ids = new Set(
		books.accounts
			.filter((row) => kinds.includes(row.kind))
			.map((row) => row.id),
	);
	return (row: Activity) => ids.has(row.accountId);
};
const list = (books: Books, kind: Account["kind"]) =>
	books.accounts.filter((row) => row.kind === kind);

function head(
	books: Books,
	columns: Column[],
	more: Partial<Statement> = {},
): Statement {
	const { report, from, to } = books.request;
	const fund = fundOf(books);
	const position = ofOneDay.includes(report);
	return {
		report,
		association: books.name,
		title: reportTitles[report] + (fund ? `, ${fund.name}` : ""),
		period: position ? `As of ${longDay(to)}` : periodText(from, to),
		basis: "Accrual basis, in US dollars",
		about: "Account",
		columns,
		lines: [],
		notes: [],
		footer: position ? `As of ${longDay(to)}` : periodText(from, to),
		...more,
	};
}

/**
 * The line of the transfers stays when they cancel out, which they do for all
 * funds together. Without it a statement reads as if it had missed them.
 */
const movedOnly = ({ slices }: Columns, which: (row: Activity) => boolean) =>
	slices.some((slice) =>
		slice.rows.some(
			(row) =>
				row.type === "transfer" && (row.debit || row.credit) && which(row),
		),
	)
		? {
				always: true,
				hint: "Moves between the association’s own funds and accounts cancel out in the combined view.",
			}
		: {};

async function balanceSheet(books: Books) {
	const set = await slices(books);
	const out = writer(set);
	const assets = ofKinds(books, "asset");
	const liabilities = ofKinds(books, "liability");
	const results = ofKinds(books, "income", "expense");
	const own = ofKinds(books, "equity", "income", "expense");
	const isBank = (row: Account) => books.banks.has(row.id);
	out.section("Assets");
	out.accounts(list(books, "asset").filter(isBank), closing, 1);
	const held = (slice: Slice) =>
		add(slice, closing, (row) => books.banks.has(row.accountId));
	const rest = list(books, "asset").filter((row) => !isBank(row));
	if (books.banks.size) out.row("subtotal", "Cash at bank", held, { level: 1 });
	out.accounts(rest, closing, 1);
	out.row("total", "Total assets", (slice) => add(slice, closing, assets));
	out.section("Liabilities");
	out.accounts(list(books, "liability"), closing, -1);
	out.row(
		"subtotal",
		"Total liabilities",
		(slice) => -add(slice, closing, liabilities),
	);
	out.section("Fund balances");
	out.accounts(list(books, "equity"), closing, -1);
	out.row(
		"line",
		"Results of earlier years",
		(slice) => -add(slice, before, results),
		{ level: 1 },
	);
	out.row(
		"line",
		"Result of this fiscal year",
		(slice) => -add(slice, change, results),
		{ level: 1, always: true },
	);
	out.row(
		"subtotal",
		"Total fund balances",
		(slice) => -add(slice, closing, own),
	);
	out.row(
		"total",
		"Total liabilities and fund balances",
		(slice) => -add(slice, closing, (row) => liabilities(row) || own(row)),
	);
	return head(books, set.columns, { lines: out.lines });
}

async function budgetOf(books: Books) {
	const { from, to } = books.request;
	const year = fiscalYear(to, books.fiscal);
	const fund = fundOf(books);
	const rows = await books.tx
		.selectDistinctOn([budgetRevisions.fundId, budgetRevisions.accountId], {
			accountId: budgetRevisions.accountId,
			cents: budgetRevisions.cents,
		})
		.from(budgetRevisions)
		.where(
			and(
				books.view,
				eq(budgetRevisions.yearEnd, year.endsOn),
				fund ? eq(budgetRevisions.fundId, fund.id) : undefined,
			),
		)
		.orderBy(
			asc(budgetRevisions.fundId),
			asc(budgetRevisions.accountId),
			desc(budgetRevisions.revision),
		);
	return { year, rows, within: from >= year.startsOn };
}
async function incomeStatement(books: Books) {
	const set = await slices(books);
	const out = writer(set);
	const [main] = set.slices;
	const income = ofKinds(books, "income");
	const expense = ofKinds(books, "expense");
	const own = ofKinds(books, "equity", "income", "expense");
	const equity = ofKinds(books, "equity");
	const results = (row: Activity) => income(row) || expense(row);
	if (books.request.compare === "budget" && !books.request.split) {
		const { year, rows, within } = await budgetOf(books);
		requireBilling(
			within,
			"A budget is for one fiscal year. Choose days within one.",
		);
		const planned = (ids: Set<string>) =>
			total(
				rows.filter((row) => ids.has(row.accountId)).map((row) => row.cents),
			);
		const whole = books.request.to === year.endsOn;
		const lines: Line[] = [];
		const line = (
			kind: Line["kind"],
			label: string,
			ids: Set<string>,
			side: 1 | -1,
			more: Partial<Line> = {},
		) => {
			const actual = side * add(main, change, (row) => ids.has(row.accountId));
			const budget = planned(ids);
			if (kind === "line" && !actual && !budget) return;
			lines.push({
				kind,
				label,
				cells: [
					actual,
					budget,
					// In the middle of a year, what is still to come. At its end, income
					// over the budget is good, and so are expenses under it.
					side === 1 || !whole ? budget - actual : actual - budget,
					budget ? (actual / budget) * 100 : null,
				],
				...more,
			});
		};
		const idsOf = (kind: Account["kind"]) =>
			new Set(list(books, kind).map((row) => row.id));
		for (const [kind, label, sum, side] of [
			["income", "Income", "Total income", -1],
			["expense", "Expenses", "Total expenses", 1],
		] as const) {
			lines.push({ kind: "section", label });
			for (const account of list(books, kind))
				line(
					"line",
					`${account.code} · ${account.name}`,
					new Set([account.id]),
					side,
					{ level: 1, account: account.code },
				);
			line("subtotal", sum, idsOf(kind), side);
		}
		const net = -add(main, change, results);
		const plan = planned(idsOf("income")) - planned(idsOf("expense"));
		lines.push({
			kind: "total",
			label: "Net result",
			cells: [net, plan, whole ? net - plan : plan - net, null],
		});
		return head(
			books,
			[
				set.columns[0],
				{
					title:
						year.endsOn.slice(5) === "12-31"
							? `Budget ${year.endsOn.slice(0, 4)}`
							: `Budget, year to ${dayTitle(year.endsOn)}`,
					kind: "amount",
				},
				{ title: whole ? "Better or (worse)" : "Left", kind: "amount" },
				{ title: "Used", kind: "share" },
			],
			{
				lines,
				notes: rows.length
					? whole
						? []
						: ["The budget is for the whole fiscal year."]
					: ["There is no budget for this fiscal year."],
			},
		);
	}
	out.section("Income");
	out.accounts(list(books, "income"), change, -1);
	out.row("subtotal", "Total income", (slice) => -add(slice, change, income));
	out.section("Expenses");
	out.accounts(list(books, "expense"), change, 1);
	out.row("subtotal", "Total expenses", (slice) => add(slice, change, expense));
	out.row("total", "Net result", (slice) => -add(slice, change, results));
	out.section("Fund balances");
	out.row("line", "At the start", (slice) => -add(slice, before, own), {
		level: 1,
		always: true,
	});
	for (const [type, label] of [
		["opening", "Opening balances entered"],
		["transfer", "Transfers between funds"],
		["other", "Other changes"],
	] as const)
		out.row(
			"line",
			label,
			(slice) => -add(slice, change, (row) => equity(row) && row.type === type),
			{ level: 1, ...(type === "transfer" ? movedOnly(set, equity) : {}) },
		);
	out.row("line", "Net result", (slice) => -add(slice, change, results), {
		level: 1,
		always: true,
	});
	out.row("total", "At the end", (slice) => -add(slice, closing, own));
	return head(books, set.columns, { lines: out.lines });
}

/** The other side of everything that moved money at the bank. */
async function counterparts(books: Books, { from, to }: Slice) {
	const { tx, view } = books;
	const { rows } = await tx.execute<{
		account: string;
		fund: string;
		type: Activity["type"];
		inward: boolean;
		cents: string;
	}>(sql`
 with cash as (select account_id from bank_account),
 moved as (select distinct e.id,l.fund_id,${typeOf(books)} as type,e.reversal_of is not null as undoes
  from journal_line l join journal_entry e on e.id=l.entry_id left join journal_entry o on o.id=e.reversal_of
  where ${view} and e.accounting_date between ${from}::date and ${to}::date and l.account_id in (select account_id from cash))
 select l.account_id as account,l.fund_id as fund,m.type,
  (l.side='credit')<>m.undoes as inward,(-sum(${signed}))::text as cents
 from moved m join journal_line l on l.entry_id=m.id and l.fund_id=m.fund_id
 where l.account_id not in (select account_id from cash) group by 1,2,3,4`);
	return rows.map((row) => ({ ...row, cents: safe(row.cents) }));
}
async function cashReport(books: Books) {
	const set = await slices(books);
	const out = writer(set);
	const held = (row: Activity) => books.banks.has(row.accountId);
	const moves = new Map<Slice, Awaited<ReturnType<typeof counterparts>>>();
	const chosen = fundOf(books);
	for (const slice of set.slices) {
		const fund = slice.fund ?? chosen;
		moves.set(
			slice,
			(await counterparts(books, slice)).filter(
				(row) => !fund || row.fund === fund.id,
			),
		);
	}
	type Move = Awaited<ReturnType<typeof counterparts>>[number];
	const sum = (slice: Slice, which: (row: Move) => boolean) =>
		total((moves.get(slice) ?? []).filter(which).map((row) => row.cents));
	out.row("line", "Cash at the start", (slice) => add(slice, before, held));
	out.row("line", "Opening balances entered", (slice) =>
		sum(slice, (row) => row.type === "opening"),
	);
	for (const [inward, label, all] of [
		[true, "Received", "Total received"],
		[false, "Paid", "Total paid"],
	] as const) {
		const side = inward ? 1 : -1;
		out.section(label);
		// What the money was for, where the account only names a step on the way.
		const named = (account: (typeof books.accounts)[number]) => {
			const purposes = books.purposes.get(account.id);
			const plain = purposes?.some((one) => owners.has(one))
				? inward
					? "From owners"
					: "Back to owners"
				: purposes?.includes("payables")
					? inward
						? "Back from vendors"
						: "Vendor bills"
					: null;
			return plain
				? `${plain} (${account.code} · ${account.name})`
				: `${account.code} · ${account.name}`;
		};
		for (const account of books.accounts)
			out.row(
				"line",
				named(account),
				(slice) =>
					side *
					sum(
						slice,
						(row) =>
							row.account === account.id &&
							row.inward === inward &&
							row.type === "other",
					),
				{ level: 1, account: account.code },
			);
		out.row(
			"subtotal",
			all,
			(slice) =>
				side *
				sum(slice, (row) => row.inward === inward && row.type === "other"),
		);
	}
	// Money that stays with the association is neither received nor paid. For all
	// funds together it cancels out.
	const between = new Set(
		[...moves.values()]
			.flat()
			.flatMap((row) => (row.type === "transfer" ? [row.account] : [])),
	);
	out.row(
		"line",
		"Transfers between funds",
		(slice) => sum(slice, (row) => row.type === "transfer"),
		{
			...movedOnly(set, held),
			account:
				between.size === 1
					? books.accounts.find((row) => between.has(row.id))?.code
					: undefined,
		},
	);
	out.row("total", "Cash at the end", (slice) => add(slice, closing, held));
	out.section("Held in");
	for (const account of books.accounts.filter((row) => books.banks.has(row.id)))
		out.row(
			"line",
			`${account.code} · ${account.name}`,
			(slice) => add(slice, closing, (row) => row.accountId === account.id),
			{ level: 1, account: account.code },
		);
	return head(books, set.columns, {
		basis: "What moved at the bank, in US dollars",
		lines: out.lines,
	});
}

async function reserveReport(books: Books) {
	const chosen = fundOf(books);
	const reserves = chosen
		? [chosen]
		: books.funds.filter((row) => row.kind === "reserve");
	requireBilling(reserves.length, "There is no reserve fund.");
	const set = await slices(books, reserves);
	const out = writer(set);
	const own = ofKinds(books, "equity", "income", "expense");
	const equity = ofKinds(books, "equity");
	const real = ofKinds(books, "asset", "liability");
	out.row("line", "Balance at the start", (slice) => -add(slice, before, own));
	out.section("Added");
	out.accounts(list(books, "income"), change, -1);
	for (const [type, label] of [
		["opening", "Opening balances entered"],
		["transfer", "Transfers between funds"],
		["other", "Other changes"],
	] as const)
		out.row(
			"line",
			label,
			(slice) => -add(slice, change, (row) => equity(row) && row.type === type),
			{ level: 1 },
		);
	const income = ofKinds(books, "income");
	const expense = ofKinds(books, "expense");
	out.row(
		"subtotal",
		"Total added",
		(slice) => -add(slice, change, (row) => income(row) || equity(row)),
	);
	out.section("Spent");
	out.accounts(list(books, "expense"), change, 1);
	out.row("subtotal", "Total spent", (slice) => add(slice, change, expense));
	out.row("total", "Balance at the end", (slice) => -add(slice, closing, own));
	out.section("Held in");
	out.accounts(
		list(books, "asset").filter((row) => books.banks.has(row.id)),
		closing,
		1,
	);
	out.row(
		"line",
		"Still to receive, less still to pay",
		(slice) =>
			add(
				slice,
				closing,
				(row) => real(row) && !books.banks.has(row.accountId),
			),
		{ level: 1 },
	);
	return head(books, set.columns, {
		title: `${reportTitles.reserve}, ${reserves.map((row) => row.name).join(", ")}`,
		lines: out.lines,
	});
}

async function trialBalance(books: Books) {
	const {
		slices: [main],
		columns: [column],
	} = await slices(books);
	const lines: Line[] = [];
	const sums = [0, 0];
	const put = (label: string, cents: number, account?: string) => {
		if (!cents) return;
		const cells = [Math.max(cents, 0), Math.max(-cents, 0)];
		sums[0] = total([sums[0], cells[0]]);
		sums[1] = total([sums[1], cells[1]]);
		lines.push({
			kind: "line",
			label,
			cells: cells.map((value) => value || null),
			account,
		});
	};
	// Income and expenses start anew with the fiscal year. What earlier years
	// left is a part of the fund balances.
	const results = ofKinds(books, "income", "expense");
	let earlier = false;
	const putEarlier = () => {
		if (!earlier) put("Results of earlier years", add(main, before, results));
		earlier = true;
	};
	for (const account of books.accounts) {
		const yearly = account.kind === "income" || account.kind === "expense";
		if (yearly) putEarlier();
		put(
			`${account.code} · ${account.name}`,
			add(
				main,
				yearly ? change : closing,
				(row) => row.accountId === account.id,
			),
			account.code,
		);
	}
	putEarlier();
	requireBilling(sums[0] === sums[1], "The trial balance does not balance.");
	lines.push({ kind: "total", label: "Total", cells: sums });
	return head(
		books,
		["Debit", "Credit"].map((title) => ({ ...column, title })),
		{
			lines,
			notes: [
				`Income and expenses are since ${longDay(main.from)}, the start of the fiscal year.`,
			],
		},
	);
}

async function ledgerReport(books: Books) {
	const { request, tx, view } = books;
	const { from, to } = request;
	const fund = fundOf(books);
	const one = request.account
		? books.accounts.find((row) => row.code === request.account)
		: undefined;
	requireBilling(
		!request.account || one,
		"There is no account with this code.",
	);
	const rows = await activity(books, from, to, fund && [fund.id]);
	const posted = await tx
		.select({
			id: journalEntries.id,
			day: journalEntries.accountingDate,
			reference: journalEntries.reference,
			source: journalEntries.sourceType,
			accountId: journalLines.accountId,
			fundName: journalLines.fundName,
			side: journalLines.side,
			cents: journalLines.cents,
		})
		.from(journalLines)
		.innerJoin(journalEntries, eq(journalEntries.id, journalLines.entryId))
		.where(
			and(
				view,
				sql`${journalEntries.accountingDate} between ${from}::date and ${to}::date`,
				one ? eq(journalLines.accountId, one.id) : undefined,
				fund ? eq(journalLines.fundId, fund.id) : undefined,
			),
		)
		.orderBy(
			asc(journalEntries.accountingDate),
			asc(journalEntries.postedAt),
			asc(journalEntries.id),
			asc(journalLines.position),
		);
	const lines: Line[] = [];
	const many = books.funds.length > 1 && !fund;
	for (const account of books.accounts) {
		if (one && one !== account) continue;
		const own = posted.filter((row) => row.accountId === account.id);
		const side = normalSide(account.kind);
		let balance =
			side *
			total(rows.filter((row) => row.accountId === account.id).map(before));
		if (!own.length && !balance && !one) continue;
		const gap = many ? [""] : [];
		lines.push(
			{ kind: "section", label: `${account.code} · ${account.name}` },
			{
				kind: "line",
				level: 1,
				label: "Balance before",
				cells: ["", "", ...gap, null, null, balance],
			},
		);
		const sums = { debit: 0, credit: 0 };
		for (const row of own) {
			sums[row.side] = total([sums[row.side], row.cents]);
			balance = total([
				balance,
				(row.side === "debit" ? row.cents : -row.cents) * side,
			]);
			lines.push({
				kind: "line",
				level: 1,
				label: row.reference,
				entry: row.id,
				cells: [
					row.day,
					origin(row.source),
					...(many ? [row.fundName] : []),
					row.side === "debit" ? row.cents : null,
					row.side === "credit" ? row.cents : null,
					balance,
				],
			});
		}
		lines.push({
			kind: "subtotal",
			label: "Balance after",
			cells: ["", "", ...gap, sums.debit, sums.credit, balance],
		});
	}
	return head(
		books,
		[
			{ title: "Date", kind: "text" },
			{ title: "From", kind: "text" },
			...(many ? [{ title: "Fund", kind: "text" } satisfies Column] : []),
			{ title: "Debit", kind: "amount" },
			{ title: "Credit", kind: "amount" },
			{ title: "Balance", kind: "amount" },
		],
		{ about: "Entry", lines },
	);
}

// The names of the ages come from the collection steps.
async function agingReport(books: Books, report: Report) {
	const { request, tx, view } = books;
	const owners = request.report === "receivable";
	const rows = report.reports[owners ? "receivable" : "payable"];
	const aside = [unapplied, postedLater];
	const open = rows.filter((row) => !aside.includes(row.label));
	const ahead = rows.filter((row) => row.label === unapplied);
	const later = rows.filter((row) => row.label === postedLater);
	const perHome = owners && request.per === "home";
	// Bills can come without a day they are due.
	const columns = open.some((row) => row.label === "No due date")
		? ["No due date", ...buckets]
		: buckets;
	const sum = (list: Row[], age?: string) =>
		total(
			list.filter((row) => !age || row.label === age).map((row) => row.amount),
		);
	// A home has no invoice and no day it is due.
	const named = perHome ? [] : ["", ""];
	const nameOf = (row: Row) => row.who ?? row.detail;
	open.sort(
		(a, b) =>
			nameOf(a).localeCompare(nameOf(b), "en", { numeric: true }) ||
			(a.home ?? "").localeCompare(b.home ?? ""),
	);
	const homes = new Map<string, Row[]>();
	for (const row of open) {
		const key = (owners && row.home) || nameOf(row);
		homes.set(key, [...(homes.get(key) ?? []), row]);
	}
	const lines: Line[] = [...homes.values()].flatMap((mine): Line[] => {
		const label = nameOf(mine[0]);
		const sums = [
			...named,
			...columns.map((age) =>
				mine.some((row) => row.label === age) ? sum(mine, age) : null,
			),
			sum(mine),
		];
		if (perHome) return [{ kind: "line", label, cells: sums }];
		return [
			...mine.map(
				(row): Line => ({
					kind: "line",
					label,
					invoice: row.invoice,
					payable: row.payable,
					entry: row.entry,
					cells: [
						row.number ?? "",
						row.date ?? "",
						...columns.map((age) => (row.label === age ? row.amount : null)),
						row.amount,
					],
				}),
			),
			// One invoice is the sum of its home already.
			...(owners && mine.length > 1
				? [{ kind: "subtotal" as const, label: `Total ${label}`, cells: sums }]
				: []),
		];
	});
	lines.push({
		kind: "total",
		label: owners ? "Owed by owners" : "Owed to vendors",
		cells: [...named, ...columns.map((age) => sum(open, age)), sum(open)],
	});
	const blank = columns.map(() => null);
	if (later.length) {
		lines.push({
			kind: "section",
			label: `Received by ${dayTitle(request.to)}, posted later`,
		});
		for (const row of later)
			lines.push({
				kind: "line",
				level: 1,
				label: `${nameOf(row)} · ${row.detail}`,
				entry: row.entry,
				invoice: row.invoice,
				cells: [
					...(perHome ? [] : [row.number ?? "", ""]),
					...blank,
					row.amount,
				],
			});
		lines.push({
			kind: "subtotal",
			label: "Owed after these payments",
			cells: [...named, ...blank, sum([...open, ...later])],
		});
	}
	if (ahead.length) {
		lines.push({ kind: "section", label: "Paid ahead" });
		for (const row of ahead)
			lines.push({
				kind: "line",
				level: 1,
				label: row.detail,
				entry: row.entry,
				cells: [...named, ...blank, row.amount],
			});
		lines.push({
			kind: "subtotal",
			label: "Paid ahead by owners",
			cells: [...named, ...blank, sum(ahead)],
		});
	}
	// The books keep the same amount in one account of each fund.
	const fund = fundOf(books);
	const control = await tx
		.select({ id: postingMappings.accountId })
		.from(postingMappings)
		.where(
			and(
				view,
				eq(postingMappings.purpose, owners ? "receivables" : "payables"),
			),
		);
	const ids = new Set(control.map((row) => row.id));
	const held =
		(owners ? 1 : -1) *
		total(
			(await activity(books, request.to, request.to, fund && [fund.id]))
				.filter((row) => ids.has(row.accountId))
				.map(closing),
		);
	const gap = held - sum(open);
	return head(
		books,
		[
			...(perHome
				? []
				: [
						{
							title: owners ? "Invoice" : "Bill",
							kind: "text",
						} satisfies Column,
						{ title: "Due", kind: "text" } satisfies Column,
					]),
			...columns.map((title): Column => ({ title, kind: "amount" })),
			{ title: "Total", kind: "amount" },
		],
		{
			about: owners ? "Home" : "Vendor",
			basis: owners
				? "Days past the due date, by the day payments posted, in US dollars"
				: "Days past the due date, in US dollars",
			lines,
			notes: [
				gap
					? `The general ledger shows ${gap > 0 ? "more" : "less"}: ${(Math.abs(gap) / 100).toFixed(2)} that no ${owners ? "invoice" : "bill"} here explains.`
					: "Agrees with the general ledger.",
			],
		},
	);
}

/** What processors collected, kept and paid out, tied to the fee account. */
async function feeReport(books: Books) {
	const { request, tx, view } = books;
	const fund = fundOf(books);
	const { accounts, rows, others } = await feesBetween(tx, view, {
		...request,
		fundId: fund?.id,
	});
	const sum = (key: "gross" | "fee", list: { [K in typeof key]?: number }[]) =>
		total(list.map((row) => row[key] ?? 0));
	const gross = sum("gross", rows);
	const fees = sum("fee", rows);
	const all = total([fees, sum("fee", others)]);
	const named = books.accounts.filter((row) => accounts.includes(row.id));
	const account =
		named.length === 1
			? `${named[0].code} · ${named[0].name}`
			: "the accounts for fees";
	const ledger = total(
		(await activity(books, request.from, request.to, fund && [fund.id]))
			.filter((row) => accounts.includes(row.accountId))
			.map(change),
	);
	const lines: Line[] = rows.map((row) => ({
		kind: "line",
		label: title(row.kind),
		entry: row.entry,
		cells: [row.day, row.reference, row.gross, row.fee, row.gross - row.fee],
	}));
	if (rows.length)
		lines.push({
			kind: others.length ? "subtotal" : "total",
			label: others.length ? "Through a processor" : "Total",
			cells: ["", "", gross, fees, gross - fees],
		});
	if (others.length)
		lines.push(
			{ kind: "section", label: `Other entries in ${account}` },
			...others.map(
				(row): Line => ({
					kind: "line",
					level: 1,
					label: "Entry",
					entry: row.entry,
					cells: [row.day, row.reference, null, row.fee, null],
				}),
			),
			{
				kind: "total",
				label: "Fees in the general ledger",
				cells: ["", "", null, all, null],
			},
		);
	return head(
		books,
		[
			{ title: "Date", kind: "text" },
			{ title: "Details", kind: "text" },
			{ title: "Gross collected", kind: "amount" },
			{ title: "Fees", kind: "amount" },
			{ title: "Net deposited", kind: "amount" },
		],
		{
			about: "Kind",
			basis: "By the day the fee was recorded, in US dollars",
			lines,
			notes: [
				!named.length
					? "No account is set for processor fees, and none was recorded."
					: all === ledger
						? `The fees agree with ${account} in the general ledger.`
						: `The general ledger shows ${(ledger / 100).toFixed(2)} of fees in ${account}.`,
			],
		},
	);
}

const title = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);
const lists = {
	payments: "payments",
	deposits: "deposits",
	roll: "roll",
	vendors: "vendors",
} as const;
function listReport(books: Books, report: Report, id: keyof typeof lists) {
	const rows = [...report.reports[lists[id]]].sort((a, b) =>
		(a.date ?? "").localeCompare(b.date ?? ""),
	);
	// One sum for each vendor. The days are in the bills behind it.
	const sums = id === "vendors";
	return head(
		books,
		[
			...(sums
				? []
				: [
						{ title: "Date", kind: "text" as const },
						{ title: "Details", kind: "text" as const },
					]),
			{ title: id === "roll" ? "Outstanding" : "Amount", kind: "amount" },
		],
		{
			about: id === "vendors" ? "Vendor" : id === "roll" ? "Invoice" : "Kind",
			basis: "In US dollars",
			lines: [
				...rows.map(
					(row): Line => ({
						kind: "line",
						label: title(row.label),
						entry: row.entry,
						invoice: row.invoice,
						payable: row.payable,
						cells: [...(sums ? [] : [row.date ?? "", row.detail]), row.amount],
					}),
				),
				...(rows.length
					? [
							{
								kind: "total" as const,
								label: "Total",
								cells: [
									...(sums ? [] : ["", ""]),
									total(rows.map((row) => row.amount)),
								],
							},
						]
					: []),
			],
			notes:
				id === "roll" ? ["Invoices of an assessment for several homes."] : [],
		},
	);
}

/**
 * The entries of the period that spend money without a bill of a vendor, and
 * were not undone by its end. What a processor kept is in the report of fees.
 */
async function withoutBill(books: Books) {
	const { tx, view, request, purposes } = books;
	const { from, to } = request;
	const fund = fundOf(books);
	const expenses = list(books, "expense").map((row) => row.id);
	const other = expenses.filter(
		(id) => !purposes.get(id)?.includes("processorFees"),
	);
	const { rows } = await tx.execute(sql`
 select e.id from journal_entry e join journal_line l on l.entry_id=e.id
 where ${view} and e.accounting_date between ${from}::date and ${to}::date
 and l.account_id=any(${sql.param(expenses)}::uuid[]) ${fund ? sql`and l.fund_id=${fund.id}` : sql``}
 and e.source_type not in ('payable','payable.payment','payable.void') and e.reversal_of is null
 and not exists(select 1 from journal_entry r where r.reversal_of=e.id and r.accounting_date<=${to}::date)
 group by e.id having sum(${signed})>0 and bool_or(l.side='debit' and l.account_id=any(${sql.param(other)}::uuid[]))`);
	return rows.length;
}
/** Vendors are paid by entries too, which name none. An empty list hides that. */
async function vendorReport(books: Books, report: Report): Promise<Statement> {
	const { from, to, fund } = books.request;
	const count = await withoutBill(books);
	return {
		...listReport(books, report, "vendors"),
		empty: "No vendor bills were paid in this period.",
		...(count
			? {
					notes: [
						`${count === 1 ? "1 expense entry in this period was" : `${count} expense entries in this period were`} recorded directly in the ledger.`,
					],
					see: { report: "ledger", from, to, fund },
				}
			: {}),
	};
}

type Finished = typeof reconciliations.$inferSelect;
/** A finished reconciliation, as it was when it was finished. */
function reconciliationReport(
	books: Books,
	record: Finished,
	by: string,
): Statement {
	const { statement, snapshot } = record;
	const account = books.accounts.find(
		(row) => row.code === books.request.account,
	);
	const lines: Line[] = [];
	const line = (
		kind: Line["kind"],
		label: string,
		cents: number,
		more: Partial<Line> & { day?: string } = {},
	) => {
		const { day = "", ...rest } = more;
		lines.push({ kind, label, cells: [day, cents], ...rest });
	};
	const sum = (rows: { amount: number }[] = []) =>
		total(rows.map((row) => row.amount));
	const items = (label: string, rows: typeof snapshot.book = []) => {
		if (!rows.length) return;
		lines.push({ kind: "section", label });
		for (const row of rows)
			line("line", row.reference, row.amount, {
				level: 1,
				day: row.day,
				entry: row.entryId,
			});
		line(
			"subtotal",
			`${rows.length === 1 ? "1 entry" : `${rows.length} entries`}`,
			sum(rows),
		);
	};
	const inward = snapshot.bank.filter((row) => row.amount > 0);
	const outward = snapshot.bank.filter((row) => row.amount < 0);
	lines.push({ kind: "section", label: "The bank’s statement" });
	line("line", "Opening balance", statement.opening, {
		level: 1,
		day: record.startsOn,
	});
	line("line", `Money in, ${inward.length}`, sum(inward), { level: 1 });
	line("line", `Money out, ${outward.length}`, sum(outward), { level: 1 });
	line("total", "Closing balance", statement.closing, { day: record.endsOn });
	lines.push({ kind: "section", label: "The books" });
	line("line", "Closing balance of the statement", statement.closing, {
		level: 1,
	});
	line("line", "Received, not at the bank yet", sum(snapshot.transit), {
		level: 1,
	});
	line("line", "Paid, not at the bank yet", sum(snapshot.checks), { level: 1 });
	if (snapshot.later?.length)
		line("line", "Recorded after the closing date", -sum(snapshot.later), {
			level: 1,
		});
	line("total", "Balance in the books", snapshot.bookBalance, {
		day: record.endsOn,
	});
	line("total", "Difference", snapshot.bookVariance);
	const cleared = snapshot.book.filter((row) => row.matched);
	items(
		"Cleared, money in",
		cleared.filter((row) => row.amount > 0),
	);
	items(
		"Cleared, money out",
		cleared.filter((row) => row.amount < 0),
	);
	items("Received, not at the bank yet", snapshot.transit);
	items("Paid, not at the bank yet", snapshot.checks);
	const ticked = snapshot.bank.filter((row) => row.ticked).length;
	return head(
		books,
		[
			{ title: "Date", kind: "text" },
			{ title: "Amount", kind: "amount" },
		],
		{
			title: `${reportTitles.reconciliation}, ${account?.name ?? "bank account"}`,
			period: `Statement of ${longDay(record.endsOn)}`,
			footer: `As of ${longDay(record.endsOn)}`,
			basis: "In US dollars",
			about: "Item",
			lines,
			notes: [
				`Finished on ${record.createdAt.toLocaleDateString("en-US", { dateStyle: "long", timeZone: books.zone })} by ${by}.`,
				record.basis
					? `Imported entries settled together: ${record.basis}`
					: record.evidenceId
						? "The bank’s statement is attached."
						: "No statement of the bank is attached.",
				...(ticked
					? [
							`${ticked === 1 ? "1 entry was" : `${ticked} entries were`} ticked from the statement, without a line of the bank.`,
						]
					: []),
				...(record.reopenedAt
					? [`Reopened since: ${record.reason ?? ""}`]
					: []),
			],
		},
	);
}
async function reconciled(books: Books) {
	const { tx, view, request } = books;
	const account = books.accounts.find((row) => row.code === request.account);
	requireBilling(account, "Choose a bank account.");
	const [found] = await tx
		.select({ record: reconciliations, by: user.name })
		.from(reconciliations)
		.innerJoin(user, eq(user.id, reconciliations.actorId))
		.innerJoin(bankAccounts, eq(bankAccounts.id, reconciliations.bankId))
		.where(
			and(
				view,
				eq(bankAccounts.accountId, account.id),
				eq(reconciliations.endsOn, request.to),
			),
		)
		// The one that counts, or else the last that was reopened.
		.orderBy(
			sql`${reconciliations.reopenedAt} is not null`,
			desc(reconciliations.createdAt),
		)
		.limit(1);
	requireBilling(found, "This account has no reconciliation for this day.");
	return reconciliationReport(books, found.record, found.by);
}

export async function buildStatement(
	tx: Tx,
	actor: Actor,
	request: StatementRequest,
	// Read already, for several statements about the same days.
	read?: Report,
): Promise<Statement> {
	const books = await open(tx, can(actor, "accounting.view"), request);
	const rows = async () =>
		read ??
		buildReport(tx, actor, {
			from: request.from,
			to: request.to,
			fundId: fundOf(books)?.id,
		});
	const { report } = request;
	// Bills have rights of their own. An empty report would say that there are none.
	if (ofBills.includes(report)) {
		const lacking = await lacksForBills(tx, actor);
		requireBilling(
			!lacking.length,
			needsRights(`“${reportTitles[report]}”`, lacking),
		);
	}
	switch (report) {
		case "balance":
			return balanceSheet(books);
		case "income":
			return incomeStatement(books);
		case "cash":
			return cashReport(books);
		case "reserve":
			return reserveReport(books);
		case "trial":
			return trialBalance(books);
		case "ledger":
			return ledgerReport(books);
		case "reconciliation":
			return reconciled(books);
		case "fees":
			return feeReport(books);
		case "receivable":
		case "payable":
			return agingReport(books, await rows());
		case "vendors":
			return vendorReport(books, await rows());
		default:
			return listReport(books, await rows(), report);
	}
}
/** One of the statements that go out to owners, under a right of the sender. */
export async function ownerStatement(
	tx: Tx,
	view: SQL<boolean>,
	request: StatementRequest & { report: "balance" | "income" },
) {
	const books = await open(tx, view, request);
	return request.report === "balance"
		? balanceSheet(books)
		: incomeStatement(books);
}
export async function readStatement(actor: Actor, request: StatementRequest) {
	return db.transaction((tx) => buildStatement(tx, actor, request), {
		isolationLevel: "repeatable read",
		accessMode: "read only",
	});
}

const amountOf = (statement: Statement, label: string) =>
	Number(statement.lines.find((line) => line.label === label)?.cells?.[0] ?? 0);
/**
 * The charts of the books: the income statement and the reserve fund report of
 * every month of a period, and the budget of the fiscal year it ends in. They
 * are read from the statements themselves, so a chart never says something else.
 */
export async function readCharts(
	actor: Actor,
	asked: Partial<Range> = {},
	database: Pick<typeof db, "transaction"> = db,
) {
	const view = can(actor, "accounting.view");
	return database.transaction(
		async (tx) => {
			const {
				rows: [now],
			} = await tx.execute<{ day: string; plans: boolean }>(
				sql`select ${today}::text as day,${can(actor, "accounting.correct")} as plans from association where ${view}`,
			);
			requireBilling(now, needsRight("accounting.view"));
			const books = await open(tx, view, {
				report: "income",
				from: now.day,
				to: now.day,
			});
			const year = fiscalYear(now.day, books.fiscal);
			// In its first month a year has nothing to show yet.
			const fresh =
				now.day <= monthEnd(year.startsOn) && books.first < year.startsOn;
			const last = fiscalYear(plusDays(year.startsOn, -1), books.fiscal);
			const period =
				asked.from && asked.to && asked.from <= asked.to
					? { from: asked.from, to: asked.to }
					: fresh
						? { from: last.startsOn, to: last.endsOn }
						: { from: year.startsOn, to: now.day };
			const of = (request: StatementRequest) => ({ ...books, request });
			const reserve = books.funds.some((fund) => fund.kind === "reserve");
			const months = [];
			for (const range of stretches(period)) {
				const income = await incomeStatement(
					of({ report: "income", ...range }),
				);
				months.push({
					...range,
					income: amountOf(income, "Total income"),
					expenses: amountOf(income, "Total expenses"),
					reserve: reserve
						? amountOf(
								await reserveReport(of({ report: "reserve", ...range })),
								"Balance at the end",
							)
						: null,
				});
			}
			const planned = fiscalYear(period.to, books.fiscal);
			const plan = of({
				report: "income",
				compare: "budget",
				from: planned.startsOn,
				to: period.to,
			});
			const budget = await incomeStatement(plan);
			let section = "";
			const lines = budget.lines.flatMap(({ kind, label, cells, account }) => {
				if (kind === "section") section = label;
				return kind === "line" || kind === "subtotal"
					? [
							{
								section,
								label,
								account,
								sum: kind === "subtotal",
								actual: Number(cells?.[0] ?? 0),
								budget: Number(cells?.[1] ?? 0),
							},
						]
					: [];
			});
			return {
				today: now.day,
				fiscal: books.fiscal,
				first: books.first,
				period,
				asked: !!asked.from,
				months,
				budget: lines.some((line) => line.budget)
					? {
							from: planned.startsOn,
							to: period.to,
							year: planned.endsOn,
							lines,
						}
					: null,
				// The year without a budget, for whoever can enter one.
				unplanned:
					now.plans && !(await budgetOf(plan)).rows.length
						? planned.endsOn
						: null,
			};
		},
		{ isolationLevel: "repeatable read", accessMode: "read only" },
	);
}

/** What a board keeps of a month or a year: its statements and the ledger. */
export async function packetOf(tx: Tx, actor: Actor, report: Report) {
	const { from, to } = report.filters;
	const view = can(actor, "accounting.view");
	const funds = await tx.select().from(fundTable).where(view);
	const [settings] = await tx
		.select({
			month: association.fiscalEndMonth,
			day: association.fiscalEndDay,
		})
		.from(association)
		.where(view);
	requireBilling(settings);
	const year = fiscalYear(to, settings);
	const [budget] = await tx
		.select({ id: budgetRevisions.id })
		.from(budgetRevisions)
		.where(and(view, eq(budgetRevisions.yearEnd, year.endsOn)))
		.limit(1);
	const done = await tx
		.select({ code: ledgerAccounts.code, to: reconciliations.endsOn })
		.from(reconciliations)
		.innerJoin(bankAccounts, eq(bankAccounts.id, reconciliations.bankId))
		.innerJoin(ledgerAccounts, eq(ledgerAccounts.id, bankAccounts.accountId))
		.where(
			and(
				view,
				isNull(reconciliations.reopenedAt),
				sql`${reconciliations.endsOn} between ${from}::date and ${to}::date`,
			),
		)
		.orderBy(asc(ledgerAccounts.code), asc(reconciliations.endsOn));
	const split = funds.length > 1 ? { split: "funds" as const } : {};
	const requests: StatementRequest[] = [
		{ report: "balance", from, to, ...split },
		{ report: "income", from, to, ...split },
		...(budget
			? [
					{
						report: "income",
						from: year.startsOn,
						to,
						compare: "budget",
					} satisfies StatementRequest,
				]
			: []),
		{ report: "cash", from, to, ...split },
		...(funds.some((fund) => fund.kind === "reserve")
			? [{ report: "reserve", from, to } satisfies StatementRequest]
			: []),
		{ report: "receivable", from, to },
		...(report.privateVendors
			? [{ report: "payable", from, to } satisfies StatementRequest]
			: []),
		{ report: "trial", from, to },
		...done.map(
			(row): StatementRequest => ({
				report: "reconciliation",
				from,
				to: row.to,
				account: row.code,
			}),
		),
		{ report: "ledger", from, to },
	];
	const statements: Statement[] = [];
	for (const request of requests)
		statements.push(await buildStatement(tx, actor, request, report));
	return statements;
}
