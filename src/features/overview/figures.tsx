import { Link } from "@tanstack/react-router";
import { NumberTicker } from "#/components/ui/number-ticker";
import { Stat, StatRow, statLink } from "#/components/ui/stat";
import { formatAmount } from "../accounting/journal";
import type { Money } from "./money.server";

const count = (n: number, one: string) => `${n} ${n === 1 ? one : `${one}s`}`;
// More funds than this read better in the chart.
const few = 3;
/**
 * The figures a board member looks for first. What somebody may not see is not
 * in the answer of the server, and so has no place in the row.
 */
export function Figures({
	books,
	mine,
	late,
	unread,
}: {
	books: Money | null;
	mine: number;
	late: number;
	// Without a mailbox there is nothing to count.
	unread?: number;
}) {
	// One figure is not a row. The lists below say it as well.
	if (!books && unread === undefined) return null;
	const now = books?.cash.points.at(-1)?.funds ?? {};
	const funds = (books?.cash.funds ?? []).map((fund) => ({
		...fund,
		cents: now[fund.code] ?? 0,
	}));
	const total = funds.reduce((n, fund) => n + fund.cents, 0);
	const cash = (label: string, cents: number, note?: string) => (
		<li key={label}>
			<Link
				to="/app/accounting"
				search={{ section: "summary" }}
				className={statLink}
			>
				<Stat
					label={label}
					value={<NumberTicker value={cents} format={formatAmount} />}
					note={note}
				/>
			</Link>
		</li>
	);
	return (
		<StatRow aria-label="Key figures">
			{books &&
				(funds.length > 1 && funds.length <= few
					? funds.map((fund) =>
							cash(
								`${fund.name} cash`,
								fund.cents,
								total
									? `${Math.round((fund.cents / total) * 100)}% of ${formatAmount(total)}`
									: undefined,
							),
						)
					: cash(
							"Cash at the bank",
							total,
							funds.length > few ? `in ${funds.length} funds` : funds[0]?.name,
						))}
			{books && (
				<li>
					<Link
						to="/app/billing"
						search={{ view: "invoices" }}
						className={statLink}
					>
						<Stat
							label="Owed by owners"
							value={
								<NumberTicker value={books.owed.cents} format={formatAmount} />
							}
							note={
								books.owed.pastDue
									? `${formatAmount(books.owed.pastDue)} past due`
									: books.owed.invoices
										? `${count(books.owed.invoices, "open invoice")}, none late`
										: "Nothing open"
							}
							tone={books.owed.pastDue ? "warning" : undefined}
						/>
					</Link>
				</li>
			)}
			<li>
				<a href="#decisions" className={statLink}>
					<Stat
						label="Open items assigned to you"
						value={mine}
						note={late ? `${late} late` : mine ? "None late" : "All done"}
						tone={late ? "warning" : undefined}
					/>
				</a>
			</li>
			{unread !== undefined && (
				<li>
					<Link
						to="/app/inbox"
						search={{ folder: "unread", mailbox: "all" }}
						className={statLink}
					>
						<Stat
							label="Unread conversations"
							value={unread}
							note={unread ? "In your mailboxes" : "All read"}
						/>
					</Link>
				</li>
			)}
		</StatRow>
	);
}
