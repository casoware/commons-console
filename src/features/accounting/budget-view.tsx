import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { PageHeader, Toolbar } from "#/components/section";
import { total } from "#/features/billing/model";
import { annualActivity, type Finance, priorYear } from "./finance";
import { getFinance, saveFinance } from "./finance.functions";
import { fiscalYearEnd, yearFrom } from "./fiscal";
import { parseAmount } from "./journal";
import { getJournal } from "./journal.functions";
import {
	books,
	dollars,
	Failed,
	Figures,
	loading,
	Said,
	useChange,
} from "./parts";
import { Opener, Rows } from "./rows";
import { button, primary } from "./style";
import type { PageProps, Setup } from "./workspace";

type Line = {
	account: Setup["accounts"][number];
	history: Finance["budgets"];
	before: number | null;
	beforeActual: number;
	budget: number | null;
	actual: number;
};
const plain = (cents: number | null) =>
	cents === null ? "" : (cents / 100).toFixed(2);
/** An amount of a budget. Zero is an answer, an empty field is none. */
export const budgetAmount = (value: string) =>
	/^0*(\.0{1,2})?$/.test(value.trim()) && value.trim()
		? 0
		: parseAmount(value.replace(/[$,]/g, ""));

/** The budget of a fund for a year, as a grid to fill in. */
export function Budgets({ setup, figures, scope, at, open }: PageProps) {
	const finance = useQuery({
		queryKey: [books, "finance", scope],
		queryFn: () => getFinance(),
		retry: false,
	});
	const journal = useQuery({
		queryKey: [books, "journal", scope],
		queryFn: () => getJournal(),
		retry: false,
	});
	const change = useChange();
	const [opened, setOpened] = useState("");
	// What somebody typed and has not saved, by account.
	const [typed, setTyped] = useState<Record<string, string>>({});
	const [reason, setReason] = useState("");
	const fund =
		setup.funds.find((row) => row.code === at.fund) ??
		setup.funds.find((row) => row.kind === "operating") ??
		setup.funds[0];
	if (finance.isError || journal.isError)
		return <Failed error={finance.error ?? journal.error} />;
	if (finance.isPending || journal.isPending) return loading;
	if (!fund)
		return (
			<>
				<PageHeader />
				<p>
					A budget belongs to a fund.{" "}
					<button
						type="button"
						className="underline"
						onClick={() => open("funds")}
					>
						Add a fund
					</button>
				</p>
			</>
		);
	const fiscal = setup.settings;
	const now = fiscalYearEnd(figures.today, fiscal);
	const next = yearFrom(now, 1, fiscal);
	const years = [
		...new Set([next, now, ...setup.periods.map((row) => row.yearEnd)]),
	]
		.sort()
		.reverse();
	const yearEnd = years.find((year) => year === at.to) ?? now;
	const prior = priorYear(yearEnd);
	const entries = journal.data.entries;
	const current = annualActivity(entries, setup, yearEnd, fund.id);
	const previous = annualActivity(entries, setup, prior, fund.id);
	const records = finance.data.budgets.filter((row) => row.fundId === fund.id);
	const editable = finance.data.access.correct && fund.active;
	const lines = setup.accounts
		.filter((row) => row.kind === "income" || row.kind === "expense")
		.map((account): Line => {
			const history = records.filter(
				(row) => row.yearEnd === yearEnd && row.accountId === account.id,
			);
			return {
				account,
				history,
				before:
					records.find(
						(row) => row.accountId === account.id && row.yearEnd === prior,
					)?.cents ?? null,
				beforeActual: Number(previous.actuals.get(account.id) ?? 0n),
				budget: history[0]?.cents ?? null,
				actual: Number(current.actuals.get(account.id) ?? 0n),
			};
		})
		.filter(
			(line) => line.account.active || line.budget !== null || line.actual,
		);
	const has = records.some((row) => row.yearEnd === yearEnd);
	const changed = lines.filter(
		(line) =>
			typed[line.account.id] !== undefined &&
			typed[line.account.id].trim() !== plain(line.budget),
	);
	const wrong = changed.filter(
		(line) => budgetAmount(typed[line.account.id]) === null,
	);
	const given = (line: Line) =>
		typed[line.account.id] === undefined
			? (line.budget ?? 0)
			: (budgetAmount(typed[line.account.id]) ?? 0);
	const of = (
		kind: "income" | "expense",
		value: (line: Line) => number | null,
	) =>
		total(
			lines
				.filter((line) => line.account.kind === kind)
				.map((line) => value(line) ?? 0),
		);
	const net = (value: (line: Line) => number | null) =>
		of("income", value) - of("expense", value);
	// Spending under the budget is good, and so is income over it.
	const left = (line: Line) =>
		line.budget === null
			? null
			: line.account.kind === "expense"
				? line.budget - line.actual
				: line.actual - line.budget;
	const go = (next: { fund?: string; to?: string }) => {
		setTyped({});
		setOpened("");
		open("budgets", { fund: fund.code, to: yearEnd, ...next });
	};
	const totals = (
		label: string,
		value: (read: (line: Line) => number | null) => number,
	) => (
		<tr key={label}>
			<td>{label}</td>
			<td className="text-right tabular-nums max-md:hidden">
				{dollars(value((line) => line.before))}
			</td>
			<td className="text-right tabular-nums max-md:hidden">
				{dollars(value((line) => line.beforeActual))}
			</td>
			<td className="text-right tabular-nums">{dollars(value(given))}</td>
			<td className="text-right tabular-nums">
				{dollars(value((line) => line.actual))}
			</td>
			<td className="max-md:hidden" />
		</tr>
	);
	return (
		<>
			<PageHeader>
				{editable && !has && records.some((row) => row.yearEnd === prior) && (
					<button
						type="button"
						className={button}
						disabled={change.busy}
						onClick={() =>
							change.run(
								() =>
									saveFinance({
										data: { action: "copy", fundId: fund.id, yearEnd },
									}),
								"Copied. Change what is different this year.",
							)
						}
					>
						Copy last year’s budget
					</button>
				)}
			</PageHeader>
			<Toolbar label="Which budget" className="pb-3">
				<select
					aria-label="Year"
					className="field min-h-9"
					value={yearEnd}
					onChange={(event) => go({ to: event.target.value })}
				>
					{years.map((year) => (
						<option key={year} value={year}>
							Year ending {year}
							{year === next
								? ", next year"
								: year === now
									? ", this year"
									: ""}
						</option>
					))}
				</select>
				{setup.funds.length > 1 && (
					<select
						aria-label="Fund"
						className="field min-h-9"
						value={fund.code}
						onChange={(event) => go({ fund: event.target.value })}
					>
						{setup.funds.map((row) => (
							<option key={row.id} value={row.code}>
								{row.name}
							</option>
						))}
					</select>
				)}
				<button
					type="button"
					className="min-h-9 underline"
					onClick={() =>
						open("reports", {
							show: "income",
							fund: fund.code,
						})
					}
				>
					Income and expense report
				</button>
			</Toolbar>
			<Figures
				items={[
					{
						label: "Fund at the start of the year",
						value: dollars(current.opening),
					},
					{
						label: "Result planned",
						value: dollars(net((line) => line.budget)),
						hint: "Budgeted income less budgeted expenses",
					},
					{
						label: "Result so far",
						value: dollars(net((line) => line.actual)),
					},
					{ label: "Transfers", value: dollars(current.transfers) },
					{ label: "Fund now", value: dollars(current.closing) },
				]}
			/>
			<Said change={change} />
			{changed.length > 0 && (
				<form
					className="sticky top-(--below-bar) z-10 flex flex-wrap items-center gap-2 border-y bg-background py-2"
					onSubmit={async (event) => {
						event.preventDefault();
						const done = await change.run(
							() =>
								saveFinance({
									data: {
										action: "budgets",
										fundId: fund.id,
										yearEnd,
										reason: reason.trim() || "Budget entered",
										lines: changed.map((line) => ({
											accountId: line.account.id,
											cents: budgetAmount(typed[line.account.id]) ?? 0,
											revision: line.history[0]?.revision ?? 0,
										})),
									},
								}),
							"Budget saved.",
						);
						if (done) {
							setTyped({});
							setReason("");
						}
					}}
				>
					<span>
						{changed.length === 1
							? "1 amount changed"
							: `${changed.length} amounts changed`}
					</span>
					<input
						aria-label="Reason for the change"
						placeholder={has ? "Reason for the change" : "Note (optional)"}
						className="field min-h-9 min-w-40 flex-1"
						maxLength={300}
						required={has}
						value={reason}
						onChange={(event) => setReason(event.target.value)}
					/>
					<button type="button" className={button} onClick={() => setTyped({})}>
						Discard
					</button>
					<button
						type="submit"
						className={primary}
						disabled={wrong.length > 0 || change.busy}
					>
						Save budget
					</button>
				</form>
			)}
			<Rows
				key={`${fund.id}/${yearEnd}`}
				label="Budget"
				rows={lines}
				id={(line) => line.account.id}
				size={200}
				open={opened}
				onOpen={setOpened}
				empty="Add income and expense accounts first."
				columns={[
					{
						title: "Account",
						value: (line) => line.account.code,
						grows: true,
						show: (line) =>
							line.history.length ? (
								<Opener
									open={opened === line.account.id}
									onClick={() =>
										setOpened(opened === line.account.id ? "" : line.account.id)
									}
								>
									{line.account.code} · {line.account.name}
								</Opener>
							) : (
								`${line.account.code} · ${line.account.name}`
							),
					},
					{
						title: "Last year’s budget",
						value: (line) => line.before,
						show: (line) => dollars(line.before),
						amount: true,
						wide: true,
					},
					{
						title: "Last year",
						value: (line) => line.beforeActual,
						show: (line) => dollars(line.beforeActual),
						amount: true,
						wide: true,
					},
					{
						title: "Budget",
						value: (line) => line.budget,
						amount: true,
						show: (line) =>
							editable ? (
								<input
									aria-label={`Budget for ${line.account.name}`}
									inputMode="decimal"
									className={`field my-0.5 min-h-8 w-28 text-right tabular-nums ${wrong.includes(line) ? "border-destructive" : ""}`}
									value={typed[line.account.id] ?? plain(line.budget)}
									onChange={(event) =>
										setTyped({
											...typed,
											[line.account.id]: event.target.value,
										})
									}
									onKeyDown={(event) => {
										// Enter goes down the column, as in a sheet.
										if (event.key !== "Enter") return;
										event.preventDefault();
										const fields = [
											...(event.currentTarget
												.closest("tbody")
												?.querySelectorAll<HTMLInputElement>(
													"input[inputmode]",
												) ?? []),
										];
										fields[fields.indexOf(event.currentTarget) + 1]?.focus();
									}}
								/>
							) : (
								dollars(line.budget)
							),
					},
					{
						title: "So far",
						value: (line) => line.actual,
						show: (line) => (
							<button
								type="button"
								className="underline decoration-dotted underline-offset-4"
								onClick={() =>
									open("transactions", {
										account: line.account.code,
										fund: fund.code,
									})
								}
							>
								{dollars(line.actual)}
							</button>
						),
						amount: true,
					},
					{
						title: "Left",
						hint: "For income: how far it is over the budget",
						value: left,
						show: (line) => dollars(left(line)),
						amount: true,
						wide: true,
					},
				]}
				footer={
					<>
						{totals("Income", (read) => of("income", read))}
						{totals("Expenses", (read) => of("expense", read))}
						{totals("Result", net)}
					</>
				}
				detail={(line) => (
					<ul className="space-y-1 px-1 py-2">
						{line.history.map((row) => (
							<li key={row.id}>
								{dollars(row.cents)} · {row.reason}
								{row.revision > 1 && ` · change ${row.revision - 1}`}
							</li>
						))}
					</ul>
				)}
			/>
		</>
	);
}
