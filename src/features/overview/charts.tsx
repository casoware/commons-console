import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { lazy, Suspense, useState } from "react";
import { DateSelector } from "#/components/ui/date-selector";
import { SegmentBar } from "#/components/ui/progress";
import { formatAmount } from "../accounting/journal";
import type { Range } from "../reports/periods";
import type { Money } from "./money.server";
import { cashFor } from "./overview.functions";
import { none, Part } from "./parts";

// A chart is not worth waiting for. The page shows without it.
const Chart = lazy(() =>
	import("#/integrations/charts/Chart").then((m) => ({ default: m.Chart })),
);
const height = 220;
const short = new Intl.NumberFormat("en-US", {
	style: "currency",
	currency: "USD",
	notation: "compact",
	maximumFractionDigits: 1,
});
const month = (day: string, years: boolean) =>
	new Date(`${day}T00:00:00Z`).toLocaleDateString("en-US", {
		timeZone: "UTC",
		month: "short",
	}) + (years ? ` ’${day.slice(2, 4)}` : "");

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
					<Suspense fallback={<div style={{ height }} />}>
						<Chart
							kind={stacked ? "area" : "line"}
							stacked={stacked}
							title="Cash at the bank by fund at the end of each month"
							height={height}
							series={shown.funds.map((fund) => ({
								key: fund.code,
								label: fund.name,
							}))}
							data={shown.points.map((point) => ({
								label: month(point.at, shown.points.length > 12),
								values: point.funds,
							}))}
							format={(cents) => formatAmount(cents)}
							tick={(cents) => short.format(cents / 100)}
						/>
					</Suspense>
				</div>
			) : (
				<p className={none}>No money was moved at a bank yet.</p>
			)}
		</Part>
	);
}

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
			title={`Collected of ${named} invoices`}
			all={
				<Link to="/app/billing" search={{ view: "invoices" }}>
					Invoices
				</Link>
			}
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
					label={`Invoices of ${named}`}
					format={(cents) => formatAmount(cents)}
					segments={[
						{ label: "Collected", value: year.collected, fill: "bg-chart-2" },
						...(year.waived
							? [
									{
										label: "Written off or credited",
										value: year.waived,
										fill: "bg-chart-3",
									},
								]
							: []),
						{ label: "Not due yet", value: year.notDue, fill: "bg-input" },
						{ label: "Past due", value: year.pastDue, fill: "bg-chart-1" },
					]}
				/>
			</div>
		</Part>
	);
}
