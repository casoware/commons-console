import { useQuery } from "@tanstack/react-query";
import { PageHeader, Toolbar } from "#/components/section";
import { DateSelector } from "#/components/ui/date-selector";
import { books, Failed, loading } from "../accounting/parts";
import type { PageProps } from "../accounting/workspace";
import { periodChoices } from "./periods";
import { getOverview, getReport } from "./reports.functions";
import {
	type Comparison,
	comparable,
	ofBills,
	ofOneDay,
	perFund,
	reportGroups,
	reportIds,
	reportTitles,
	type StatementRequest,
} from "./statement";
import { Downloads, StatementView } from "./statement-view";

const against = { prior: "the period before", year: "a year before" };
/** The financial statements, for any period, fund and comparison. */
export function Reports({ setup, figures, scope, at, open }: PageProps) {
	// The address holds all of it: "income.year" or "balance.funds.prior".
	const [named, ...how] = (at.show ?? "").split(".");
	const report = reportIds.find((id) => id === named) ?? "balance";
	const oneDay = ofOneDay.includes(report);
	const first = setup.periods.at(-1)?.startsOn;
	const choices = periodChoices(figures.today, setup.settings, first);
	const range =
		at.from && at.to && at.from <= at.to
			? { from: at.from, to: at.to }
			: { from: choices[0].from, to: choices[0].to };
	const fund = setup.funds.find((row) => row.code === at.fund);
	const overview = useQuery({
		queryKey: [books, "overview", scope],
		queryFn: () => getOverview(),
		retry: false,
		enabled: report === "reconciliation",
	});
	const done = (overview.data?.result?.history ?? []).filter(
		(row) => !row.reopenedAt,
	);
	const bank =
		figures.banks.find((row) => row.code === at.account) ?? figures.banks[0];
	const finished = done.filter((row) => row.bankId === bank?.id);
	const closing =
		finished.find((row) => row.endsOn === at.to)?.endsOn ?? finished[0]?.endsOn;
	const account = setup.accounts.find((row) => row.code === at.account);
	const offered = comparable[report] ?? [];
	const split = how.includes("funds") && perFund.includes(report) && !fund;
	const compare = offered.find(
		(one) => how.includes(one) && !(split && one === "budget"),
	);
	const per =
		report === "receivable"
			? (["home", "age"] as const).find((one) => how.includes(one))
			: undefined;
	const showing = (...parts: (string | false | undefined)[]) =>
		[report, ...parts].filter(Boolean).join(".");
	const request: StatementRequest | undefined =
		report === "reconciliation"
			? bank && closing
				? { report, from: closing, to: closing, account: bank.code }
				: undefined
			: {
					report,
					...range,
					...(fund ? { fund: fund.code } : {}),
					...(compare ? { compare } : {}),
					...(split ? { split: "funds" } : {}),
					...(per ? { per } : {}),
					...(report === "ledger" && account ? { account: account.code } : {}),
				};
	const query = useQuery({
		queryKey: [books, "report", scope, request],
		queryFn: () => (request ? getReport({ data: request }) : null),
		retry: false,
		placeholderData: (previous) => previous,
	});
	const go = (next: Partial<typeof at>) =>
		open("reports", { ...at, show: at.show ?? report, ...next });
	const statement = query.data?.result;
	return (
		<>
			<PageHeader>
				{figures.access.export && request && statement && (
					<Downloads
						params={Object.fromEntries(
							Object.entries(request).map(([key, value]) => [
								key,
								String(value),
							]),
						)}
					/>
				)}
			</PageHeader>
			<Toolbar label="Which report" className="pb-3">
				<select
					aria-label="Report"
					className="field min-h-9 max-w-full font-medium"
					value={report}
					onChange={(event) =>
						go({ show: event.target.value, account: undefined })
					}
				>
					{reportGroups.map(([group, ids]) => (
						<optgroup key={group} label={group}>
							{ids.map((id) => (
								<option key={id} value={id}>
									{reportTitles[id]}
									{figures.lacks.length > 0 &&
										ofBills.includes(id) &&
										" · needs a right you do not have"}
								</option>
							))}
						</optgroup>
					))}
				</select>
				{report === "reconciliation" ? (
					<>
						<select
							aria-label="Bank account"
							className="field min-h-9 max-w-full"
							value={bank?.code}
							onChange={(event) =>
								go({ account: event.target.value, to: undefined })
							}
						>
							{figures.banks.map((row) => (
								<option key={row.id} value={row.code}>
									{row.name}
								</option>
							))}
						</select>
						{finished.length > 0 && (
							<select
								aria-label="Statement"
								className="field min-h-9"
								value={closing}
								onChange={(event) =>
									go({
										from: event.target.value,
										to: event.target.value,
										account: bank?.code,
									})
								}
							>
								{finished.map((row) => (
									<option key={row.id} value={row.endsOn}>
										Through {row.endsOn}
									</option>
								))}
							</select>
						)}
					</>
				) : (
					<>
						<DateSelector
							value={range}
							asOf={oneDay}
							today={figures.today}
							fiscal={setup.settings}
							first={first}
							onChange={(next) => next && go(next)}
						/>
						{setup.funds.length > 1 && (
							<select
								aria-label="Fund"
								className="field min-h-9 max-w-full"
								value={split ? "*" : (fund?.code ?? "")}
								onChange={(event) =>
									go(
										event.target.value === "*"
											? {
													fund: undefined,
													show: showing(
														"funds",
														compare !== "budget" && compare,
													),
												}
											: {
													fund: event.target.value || undefined,
													show: showing(compare, per),
												},
									)
								}
							>
								<option value="">
									{report === "reserve"
										? "Reserve funds"
										: "All funds together"}
								</option>
								{perFund.includes(report) && (
									<option value="*">Funds side by side</option>
								)}
								{setup.funds.map((row) => (
									<option key={row.id} value={row.code}>
										{row.name}
									</option>
								))}
							</select>
						)}
						{offered.length > 0 && (
							<select
								aria-label="Compare with"
								className="field min-h-9"
								value={compare ?? ""}
								onChange={(event) =>
									go({
										show: showing(split && "funds", event.target.value),
									})
								}
							>
								<option value="">No comparison</option>
								{offered
									.filter((one) => !(split && one === "budget"))
									.map((one: Comparison) => (
										<option key={one} value={one}>
											With{" "}
											{one === "budget"
												? "the budget"
												: oneDay && one === "prior"
													? "the end of last year"
													: against[one]}
										</option>
									))}
							</select>
						)}
						{report === "receivable" && (
							<select
								aria-label="Lines"
								className="field min-h-9"
								value={per ?? ""}
								onChange={(event) => go({ show: showing(event.target.value) })}
							>
								<option value="">A line for each invoice</option>
								<option value="home">A line for each home</option>
								<option value="age">Only the ages, without names</option>
							</select>
						)}
						{report === "ledger" && (
							<select
								aria-label="Account"
								className="field min-h-9 max-w-full"
								value={account?.code ?? ""}
								onChange={(event) =>
									go({ account: event.target.value || undefined })
								}
							>
								<option value="">All accounts</option>
								{setup.accounts.map((row) => (
									<option key={row.id} value={row.code}>
										{row.code} · {row.name}
									</option>
								))}
							</select>
						)}
					</>
				)}
			</Toolbar>
			{!request && !overview.isPending && (
				<p>
					{bank?.name ?? "No bank account"} is not reconciled yet.{" "}
					<button
						type="button"
						className="underline"
						onClick={() => open("reconcile", { bank: bank?.code })}
					>
						Reconcile
					</button>
				</p>
			)}
			{query.isError ? (
				<Failed error={query.error} />
			) : query.data?.error ? (
				<p role="alert">{query.data.error}</p>
			) : (
				(statement && (
					<div
						className={query.isPlaceholderData ? "opacity-60" : undefined}
						aria-busy={query.isPlaceholderData}
					>
						<StatementView statement={statement} open={open} />
					</div>
				)) ||
				(request && loading)
			)}
		</>
	);
}
