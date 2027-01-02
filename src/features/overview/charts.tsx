import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { useState } from "react";
import { MoneyChart, monthName } from "#/components/money-chart";
import { DateSelector } from "#/components/ui/date-selector";
import { SegmentBar } from "#/components/ui/progress";
import { formatAmount } from "../accounting/journal";
import type { Range } from "../reports/periods";
import type { Money } from "./money.server";
import { cashFor } from "./overview.functions";
import { none, Part } from "./parts";

/** What each fund held at the bank at the end of every month. */
export function CashByFund({ books, scope }: { books: Money; scope: string }) {
	const [range, setRange] = useState<Range>();
	const other = useQuery({
		queryKey: ["cash-by-fund", scope, range],
		queryFn: () => cashFor({ data: range as Range }),
		enabled: !!range,
		placeholderData: keepPreviousData,
		gcTime: 0,
		retry: false,
	});
	const shown = (range && other.data) || books.cash;
	// Funds that add up make one area. One that is overdrawn does not.
	const stacked = shown.points.every((point) =>
		Object.values(point.funds).every((cents) => cents >= 0),
	);
	return (
		<Part
			title="Cash by fund"
			all={
				<DateSelector
					label="Period of the chart"
					any="Last twelve months"
					value={range}
					onChange={setRange}
					today={books.today}
					fiscal={books.fiscal}
					first={books.first}
					className="text-xs"
				/>
			}
		>
			{other.isError ? (
				<p role="alert" className={none}>
					This period did not load. Choose it again.
				</p>
			) : shown.funds.length ? (
				<div
					className={`pt-3 ${other.isFetching ? "opacity-60" : ""}`}
					aria-busy={other.isFetching}
				>
					<MoneyChart
						kind={stacked ? "area" : "line"}
						stacked={stacked}
						title="Cash at the bank by fund at the end of each month"
						series={shown.funds.map((fund) => ({
							key: fund.code,
							label: fund.name,
						}))}
						data={shown.points.map((point) => ({
							label: monthName(point.at, shown.points.length > 12),
							values: point.funds,
						}))}
					/>
				</div>
			) : (
				<p className={none}>No money was moved at a bank yet.</p>
			)}
		</Part>
	);
}

/** What became of the amounts that were billed in a period. */
export const collectedSegments = (
	of: Pick<Money["year"], "collected" | "waived" | "notDue" | "pastDue">,
) => [
	{ label: "Collected", value: of.collected, fill: "bg-chart-2" },
	...(of.waived
		? [
				{
					label: "Written off or credited",
					value: of.waived,
					fill: "bg-chart-3",
				},
			]
		: []),
	{ label: "Not due yet", value: of.notDue, fill: "bg-input" },
	{ label: "Past due", value: of.pastDue, fill: "bg-chart-1" },
];
/** How much of what was billed in the fiscal year has come in. */
export function Collected({ books: { year } }: { books: Money }) {
	if (!year.bills) return null;
	const named =
		year.startsOn.slice(0, 4) === year.endsOn.slice(0, 4)
			? year.endsOn.slice(0, 4)
			: `${year.startsOn.slice(0, 4)}–${year.endsOn.slice(2, 4)}`;
	const share = year.billed
		? Math.floor((year.collected / year.billed) * 100)
		: 0;
	return (
		<Part
			title={`Collected of what was billed in ${named}`}
			all={<Link to="/app/billing">Receivables</Link>}
		>
			<div className="space-y-2 pt-3">
				<p className="text-sm">
					<strong className="text-xl font-semibold tabular-nums">
						{share}%
					</strong>{" "}
					<span className="text-muted-foreground">
						of {formatAmount(year.billed)} on{" "}
						{year.bills === 1 ? "1 invoice" : `${year.bills} invoices`}
					</span>
				</p>
				<SegmentBar
					label={`Billed in ${named}`}
					format={(cents) => formatAmount(cents)}
					segments={collectedSegments(year)}
				/>
			</div>
		</Part>
	);
}
