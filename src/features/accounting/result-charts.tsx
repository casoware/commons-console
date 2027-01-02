import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { MoneyChart, monthName } from "#/components/money-chart";
import { DateSelector } from "#/components/ui/date-selector";
import type { Range } from "#/features/reports/periods";
import { getCharts } from "#/features/reports/reports.functions";
import { books, dollars } from "./parts";
import type { PageProps } from "./workspace";

type Charts = NonNullable<Awaited<ReturnType<typeof getCharts>>["result"]>;
const heading = "text-base font-semibold";

/** What came in and went out, against the budget, and what the reserve holds. */
export function ResultCharts({
	scope,
	open,
}: Pick<PageProps, "scope" | "open">) {
	const [range, setRange] = useState<Range>();
	const query = useQuery({
		queryKey: [books, "charts", scope, range],
		queryFn: () => getCharts({ data: range ?? {} }),
		placeholderData: keepPreviousData,
		retry: false,
	});
	const data = query.data?.result;
	if (!data)
		return query.isPending ? null : (
			<p role="alert">
				{query.data?.error ?? "The charts did not load. Refresh the page."}
			</p>
		);
	const { months, period } = data;
	const long = months.some((at) => at.from.slice(0, 7) !== at.to.slice(0, 7));
	const label = ({ from }: Range) =>
		long ? from.slice(0, 4) : monthName(from, months.length > 12);
	return (
		<section
			className="space-y-4"
			aria-label="Results"
			aria-busy={query.isFetching}
		>
			<div className="flex flex-wrap items-center justify-between gap-2 border-t pt-4">
				<h2 className={heading}>Results</h2>
				<DateSelector
					label="Period of the charts"
					any={
						period.to < data.today && !range
							? `Fiscal year ${period.to.slice(0, 4)}`
							: "This year to date"
					}
					value={range}
					onChange={setRange}
					today={data.today}
					fiscal={data.fiscal}
					first={data.first}
					className="text-sm"
				/>
			</div>
			<div className="grid gap-8 lg:grid-cols-2">
				<div className="min-w-0 space-y-8">
					<div className="space-y-2">
						<h3 className="font-medium">
							Income and expenses by {long ? "year" : "month"}
						</h3>
						<MoneyChart
							kind="bar"
							stacked
							title={`Income and expenses by ${long ? "year" : "month"}, expenses below zero`}
							series={[
								{ key: "income", label: "Income", color: "var(--chart-2)" },
								{ key: "expenses", label: "Expenses", color: "var(--chart-1)" },
							]}
							data={months.map((at) => ({
								label: label(at),
								values: { income: at.income, expenses: 0 - at.expenses },
							}))}
						/>
					</div>
					{months.some((at) => at.reserve !== null) && (
						<div className="space-y-2">
							<h3 className="font-medium">Reserve fund balance</h3>
							<MoneyChart
								kind="area"
								height={180}
								className="text-chart-2"
								title={`What the reserve fund held at the end of each ${long ? "year" : "month"}`}
								data={months.map((at) => ({
									label: label(at),
									value: at.reserve,
								}))}
							/>
						</div>
					)}
				</div>
				{data.budget && <Budget budget={data.budget} />}
				{data.unplanned && (
					<p className="text-sm text-muted-foreground">
						No budget for {data.unplanned.slice(0, 4)} yet.{" "}
						<button
							type="button"
							className="min-h-8 underline underline-offset-4"
							onClick={() => open("budgets", { to: data.unplanned ?? "" })}
						>
							Budget
						</button>
					</p>
				)}
			</div>
		</section>
	);
}

/** One pair of bars for each account, all on the same scale. */
function Budget({ budget }: { budget: NonNullable<Charts["budget"]> }) {
	const top = Math.max(
		1,
		...budget.lines.flatMap((one) => (one.sum ? [] : [one.actual, one.budget])),
	);
	const width = (cents: number) => `${(Math.max(0, cents) / top) * 100}%`;
	const sections = [...new Set(budget.lines.map((one) => one.section))];
	return (
		<div className="min-w-0 space-y-2">
			<div className="flex flex-wrap items-baseline justify-between gap-x-4">
				<h3 className="font-medium">
					Budget {budget.year.slice(0, 4)} and actual through {budget.to}
				</h3>
				<p className="flex gap-3 text-xs text-muted-foreground" aria-hidden>
					<span className="flex items-center gap-1">
						<span className="size-2 bg-chart-3" /> Actual
					</span>
					<span className="flex items-center gap-1">
						<span className="size-2 bg-muted-foreground/40" /> Budget
					</span>
				</p>
			</div>
			<table className="w-full text-sm">
				<thead className="sr-only">
					<tr>
						<th>Account</th>
						<th>Actual</th>
						<th>Budget</th>
					</tr>
				</thead>
				{sections.map((section) => {
					const lines = budget.lines.filter((one) => one.section === section);
					const sum = lines.find((one) => one.sum);
					return (
						<tbody key={section}>
							<tr className="text-xs text-muted-foreground">
								<th className="py-1 text-left font-normal">{section}</th>
								<td className="w-24 text-right tabular-nums">
									{dollars(sum?.actual ?? 0)}
								</td>
								<td className="w-24 text-right tabular-nums">
									{dollars(sum?.budget ?? 0)}
								</td>
							</tr>
							{lines
								.filter((one) => !one.sum)
								.map((one) => (
									<tr key={one.label} title={one.label}>
										<th className="py-1 pr-3 text-left font-normal">
											{one.label.replace(/^\S+ · /, "")}
											<span aria-hidden className="mt-0.5 block space-y-0.5">
												<span
													className="block h-1.5 rounded-r-sm bg-chart-3"
													style={{ width: width(one.actual) }}
												/>
												<span
													className="block h-1.5 rounded-r-sm bg-muted-foreground/40"
													style={{ width: width(one.budget) }}
												/>
											</span>
										</th>
										<td className="text-right align-top py-1 tabular-nums">
											{dollars(one.actual)}
										</td>
										<td className="py-1 text-right align-top tabular-nums text-muted-foreground">
											{dollars(one.budget)}
										</td>
									</tr>
								))}
						</tbody>
					);
				})}
			</table>
		</div>
	);
}
