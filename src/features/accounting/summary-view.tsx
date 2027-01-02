import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { type ReactNode, useState } from "react";
import { MoneyChart } from "#/components/money-chart";
import { PageHeader } from "#/components/section";
import { total } from "#/features/billing/model";
import { RecordLink } from "#/features/references/reference";
import { monthEnd } from "#/features/reports/periods";
import { getFindings } from "#/features/reports/reports.functions";
import { bankLabel } from "./bank-balance";
import { FeedState, LastMatched } from "./bank-view";
import { books, dollars, Figures } from "./parts";
import { postingGaps } from "./posting";
import { ResultCharts } from "./result-charts";
import { Opener, Rows } from "./rows";
import type { PageProps } from "./workspace";

type Task = {
	id: string;
	what: string;
	count: number;
	cents?: number;
	go: () => void;
};

/** What needs doing, and where the money is. */
export function Summary(props: PageProps) {
	const { setup, figures, scope, open } = props;
	const query = useQuery({
		queryKey: [books, "findings", scope],
		queryFn: () => getFindings(),
		retry: false,
	});
	const [opened, setOpened] = useState("");
	const found = query.data?.result;
	const lastMonth = monthEnd(figures.today, -1);
	const funds = setup.funds.filter((row) => row.active);
	const tasks: Task[] = [
		...figures.banks.flatMap((bank) => [
			{
				id: `${bank.id}/review`,
				what: `Bank lines to review in ${bank.name}`,
				count: bank.review,
				go: () => open("bank", { bank: bank.code }),
			},
			{
				id: `${bank.id}/unread`,
				what: `Bank lines that could not be read in ${bank.name}`,
				count: bank.unread,
				go: () => open("bank", { bank: bank.code }),
			},
			{
				id: `${bank.id}/reconcile`,
				what: bank.reconciled
					? `Reconcile ${bank.name}, last done through ${bank.reconciled.through}`
					: `Reconcile ${bank.name} for the first time`,
				count: !bank.reconciled || bank.reconciled.through < lastMonth ? 1 : 0,
				go: () => open("reconcile", { bank: bank.code }),
			},
		]),
		{
			id: "posting",
			what: "Accounts that automatic posting still needs",
			count: total(
				funds.map(
					(fund) =>
						postingGaps(
							setup.mappings.filter((row) => row.fundId === fund.id),
							figures.uses[fund.id],
						).size,
				),
			),
			go: () => open("posting"),
		},
		{
			id: "outdated",
			what: "Closed periods whose statements are out of date",
			count: found?.outdated ?? 0,
			go: () => open("close"),
		},
		...(found?.gaps ?? []).map((gap) => ({
			id: `gap/${gap.name}`,
			what: `${gap.name}: the general ledger differs from what is open`,
			count: 1,
			cents: gap.cents,
			go: () => open("reports", { show: "control" }),
		})),
	].filter((task) => task.count);
	const groups = [...new Set(found?.rows.map((row) => row.label))].map(
		(label) => ({
			label,
			rows: found?.rows.filter((row) => row.label === label) ?? [],
		}),
	);
	type Line =
		| { id: string; what: string; count: number; cents?: number; task: Task }
		| {
				id: string;
				what: string;
				count: number;
				cents?: number;
				group: (typeof groups)[number];
		  };
	const lines: Line[] = [
		...tasks.map((task) => ({
			id: task.id,
			what: task.what,
			count: task.count,
			cents: task.cents,
			task,
		})),
		...groups.map((group) => ({
			id: group.label,
			what: group.label,
			count: group.rows.length,
			cents: total(group.rows.map((row) => row.amount)),
			group,
		})),
	];
	return (
		<>
			<PageHeader
				detail={
					<span className="flex flex-wrap gap-x-4">
						<FeedState {...props} />
						<LastMatched {...props} />
					</span>
				}
			/>
			<Figures
				items={[
					...figures.banks.map((bank) => ({
						label: bank.name,
						value: dollars(bank.balance),
						hint: bank.compared
							? `${bankLabel(bank.compared)}: ${dollars(bank.compared.bank)}`
							: "In the books",
					})),
					!!found && {
						label: "Income this year",
						value: dollars(found.income),
					},
					!!found && {
						label: "Expenses this year",
						value: dollars(found.expenses),
					},
				]}
			/>
			<section className="space-y-2">
				<h2 className="text-base font-semibold">To do</h2>
				<Rows
					label="To do"
					rows={lines}
					id={(line) => line.id}
					open={opened}
					onOpen={setOpened}
					empty={
						query.isPending ? "Looking…" : "Nothing. The books are up to date."
					}
					columns={[
						{
							title: "What",
							value: (line) => line.what,
							grows: true,
							show: (line) =>
								"task" in line ? (
									<button
										type="button"
										className="min-h-8 text-left underline underline-offset-4"
										onClick={line.task.go}
									>
										{line.what}
									</button>
								) : (
									<Opener
										open={opened === line.id}
										onClick={() => setOpened(opened === line.id ? "" : line.id)}
									>
										{line.what}
									</Opener>
								),
						},
						{
							title: "Count",
							value: (line) => line.count,
							amount: true,
						},
						{
							title: "Amount",
							value: (line) => line.cents ?? null,
							show: (line) =>
								line.cents === undefined ? "" : dollars(line.cents),
							amount: true,
							wide: true,
						},
					]}
					detail={(line) =>
						"group" in line ? (
							<ul className="max-h-96 divide-y overflow-y-auto px-1 py-2">
								{line.group.rows.map((row, index) => (
									<li
										// biome-ignore lint/suspicious/noArrayIndexKey: findings have no identity of their own
										key={index}
										className="flex gap-3 py-1.5"
									>
										<span className="w-24 shrink-0 tabular-nums">
											{row.date}
										</span>
										<span className="min-w-0 flex-1 [overflow-wrap:anywhere]">
											<Where row={row}>{row.detail}</Where>
										</span>
										<span className="tabular-nums">{dollars(row.amount)}</span>
									</li>
								))}
							</ul>
						) : (
							<p className="px-1 py-2">
								<button
									type="button"
									className="underline"
									onClick={line.task.go}
								>
									Open
								</button>
							</p>
						)
					}
				/>
			</section>
			<div className="grid gap-8 lg:grid-cols-2">
				{found && figures.banks.length > 0 && (
					<section className="relative min-w-0 space-y-2 overflow-x-clip">
						<h2 className="text-base font-semibold">
							At the bank, last twelve months
						</h2>
						<MoneyChart
							kind="bar"
							title="Money at the bank at the end of each month"
							className="text-chart-3"
							data={found.cash.map((row) => ({
								label: row.label.slice(0, 3),
								value: row.cents,
							}))}
						/>
					</section>
				)}
				{setup.funds.length > 0 && (
					<section className="min-w-0 space-y-2">
						<h2 className="text-base font-semibold">Funds</h2>
						<Rows
							label="Funds"
							rows={setup.funds.map((fund) => {
								const held = figures.balances.filter(
									(row) => row.fundId === fund.id,
								);
								const of = (kinds: string[]) =>
									total(
										held
											.filter((row) =>
												kinds.includes(
													setup.accounts.find((one) => one.id === row.accountId)
														?.kind ?? "",
												),
											)
											.map((row) => row.cents),
									);
								return {
									fund,
									bank: total(
										held
											.filter((row) =>
												figures.banks.some(
													(bank) => bank.accountId === row.accountId,
												),
											)
											.map((row) => row.cents),
									),
									balance: of(["asset", "liability"]),
								};
							})}
							id={(row) => row.fund.id}
							empty="No funds."
							columns={[
								{
									title: "Fund",
									value: (row) => row.fund.name,
									grows: true,
									show: (row) => (
										<button
											type="button"
											className="min-h-8 text-left underline underline-offset-4"
											onClick={() =>
												open("transactions", { fund: row.fund.code })
											}
										>
											{row.fund.name}
										</button>
									),
								},
								{
									title: "At the bank",
									value: (row) => row.bank,
									show: (row) => dollars(row.bank),
									amount: true,
								},
								{
									title: "Balance",
									hint: "What the fund owns less what it owes",
									value: (row) => row.balance,
									show: (row) => dollars(row.balance),
									amount: true,
								},
							]}
						/>
					</section>
				)}
			</div>
			<ResultCharts scope={scope} open={open} />
		</>
	);
}

type Found = NonNullable<
	Awaited<ReturnType<typeof getFindings>>["result"]
>["rows"][number];
/** The record a finding is about, where something can be done about it. */
function Where({ row, children }: { row: Found; children: ReactNode }) {
	const look = "underline";
	if (row.payable)
		return (
			<RecordLink id={row.payable} className={look}>
				{children}
			</RecordLink>
		);
	if (row.invoice)
		return (
			<RecordLink id={row.invoice} className={look}>
				{children}
			</RecordLink>
		);
	if (row.action === "billing" || row.action === "processor")
		return (
			<Link
				to="/app/billing"
				search={{ view: row.action === "billing" ? "deposits" : "processor" }}
				className={look}
			>
				{children}
			</Link>
		);
	if (row.entry)
		return (
			<RecordLink id={row.entry} className={look}>
				{children}
			</RecordLink>
		);
	return children;
}
