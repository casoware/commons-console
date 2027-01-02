import { useQuery } from "@tanstack/react-query";
import { useMemo, useRef, useState } from "react";
import { type Column, Listing } from "#/components/listing";
import { Reference } from "#/features/references/reference";
import {
	type AccountingChange,
	accountingChange,
	annualActivity,
	type Finance,
	priorYear,
	type Records,
	register,
	type Setup,
} from "./finance";
import { getFinance, saveFinance } from "./finance.functions";
import { entryKinds, formatAmount, parseAmount } from "./journal";
import { getJournal } from "./journal.functions";
import { Statements } from "./statement-view";
import { button, input, panel, primary } from "./style";
export type FinanceProps = {
	setup: Setup;
	data: Finance;
	save: (change: AccountingChange) => Promise<boolean>;
	refresh: () => Promise<void>;
};
type ViewProps = {
	// What the address names: a bank account, or a line of one.
	named?: string;
	setup: Setup;
	userId: string;
	tab: "registers" | "statements" | "budgets";
	// Which bank lines the address asks for.
	show?: string;
	openJournal: (id: string) => void;
};

export function FinanceView({
	setup,
	userId,
	tab,
	openJournal,
	named,
	show,
}: ViewProps) {
	const query = useQuery({
		queryKey: ["finance", userId],
		queryFn: () => getFinance(),
		gcTime: 0,
		retry: false,
	});
	const journal = useQuery({
		queryKey: ["journal", userId],
		queryFn: () => getJournal(),
		gcTime: 0,
		retry: false,
		enabled: tab !== "statements",
	});
	const [selection, setSelection] = useState("");
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState("");
	const [message, setMessage] = useState("");
	const data = query.data;
	if (query.isError || journal.isError)
		return <p role="alert">Check accounting access and refresh.</p>;
	if (!data || (!journal.data && tab !== "statements"))
		return <p role="status">Loading records…</p>;
	const refresh = async () => {
		await query.refetch();
	};
	const save = async (change: AccountingChange) => {
		setError("");
		setMessage("");
		setBusy(true);
		try {
			const parsed = accountingChange.safeParse(change);
			if (!parsed.success) {
				setError(
					"Check dates and amounts. Use dollars and up to two decimal places.",
				);
				return false;
			}
			const result = await saveFinance({ data: parsed.data });
			if (result.error) setError(result.error);
			else {
				await refresh();
				setMessage("Saved.");
			}
			return !result.error;
		} catch {
			setError("Review records before retrying.");
			return false;
		} finally {
			setBusy(false);
		}
	};
	const props = { setup, data, save, refresh };
	const asked =
		data.transactions.find((row) => row.id === named)?.bankId ?? named;
	const bank =
		data.banks.find((row) => row.id === (selection || asked)) ?? data.banks[0];
	const entries = journal.data?.entries ?? [];
	return (
		<fieldset disabled={busy} className="min-w-0 space-y-4">
			{error && (
				<p className="sticky top-(--below-bar) bg-background p-2" role="alert">
					{error}
				</p>
			)}
			<p role="status" className="empty:hidden">
				{busy ? "Saving…" : message}
			</p>
			{tab === "budgets" ? (
				<Budgets {...props} entries={entries} />
			) : (
				<>
					{tab === "registers" && data.access.correct && (
						<AddRegister {...props} />
					)}
					{!bank ? (
						<p>Set up a checking or savings account in Registers.</p>
					) : (
						<>
							<label className="block max-w-sm">
								Bank register
								<select
									className={input}
									value={bank.id}
									onChange={(event) => setSelection(event.target.value)}
								>
									{data.banks.map((row) => {
										const account = setup.accounts.find(
											(a) => a.id === row.accountId,
										);
										return (
											<option key={row.id} value={row.id}>
												{account?.code} · {account?.name} · {row.kind}
											</option>
										);
									})}
								</select>
							</label>
							<Reference id={bank.id} />
							{tab === "registers" ? (
								<Register
									{...props}
									key={bank.id}
									bank={bank}
									entries={entries}
									openJournal={openJournal}
								/>
							) : (
								<Statements {...props} key={bank.id} bank={bank} show={show} />
							)}
						</>
					)}
				</>
			)}
		</fieldset>
	);
}

function AddRegister({ setup, data, save }: FinanceProps) {
	const available = setup.accounts.filter(
		(account) =>
			account.active &&
			account.kind === "asset" &&
			!data.banks.some((row) => row.accountId === account.id),
	);
	if (!available.length) return null;
	return (
		<details className="surface print:hidden">
			<summary className="cursor-pointer">Add bank register</summary>
			<form
				className="mt-2 flex flex-wrap items-end gap-3"
				onSubmit={(event) => {
					event.preventDefault();
					const fields = new FormData(event.currentTarget);
					void save({
						action: "bank",
						accountId: String(fields.get("accountId")),
						kind: fields.get("kind") === "checking" ? "checking" : "savings",
						zeroOpeningOn: String(fields.get("date")) || undefined,
						...identityOf(fields),
					});
				}}
			>
				<label className="min-w-0">
					Asset account
					<select className={input} name="accountId" required defaultValue="">
						<option value="">Choose account</option>
						{available.map((row) => (
							<option key={row.id} value={row.id}>
								{row.code} · {row.name}
							</option>
						))}
					</select>
				</label>
				<label>
					Register type
					<select className={input} name="kind" required defaultValue="">
						<option value="">Choose type</option>
						<option value="checking">Checking</option>
						<option value="savings">Savings</option>
					</select>
				</label>
				<label>
					Confirmed zero opening date (optional)
					<input type="date" className={input} name="date" />
				</label>
				<Identity />
				<button type="submit" className={primary}>
					Add register
				</button>
				<p>For a nonzero opening, post opening balances in the journal.</p>
			</form>
		</details>
	);
}

const identityOf = (fields: FormData) => ({
	institution: String(fields.get("institution") ?? "").trim() || null,
	lastDigits: String(fields.get("digits") ?? "").trim() || null,
});
function Identity({ bank }: { bank?: Finance["banks"][number] }) {
	return (
		<>
			<label className="min-w-0">
				Bank (optional)
				<input
					className={input}
					name="institution"
					maxLength={120}
					defaultValue={bank?.institution ?? ""}
				/>
			</label>
			<label>
				Last digits of the account (optional)
				<input
					className={input}
					name="digits"
					inputMode="numeric"
					pattern="[0-9]{3,4}"
					maxLength={4}
					title="The last 3 or 4 digits"
					autoComplete="off"
					defaultValue={bank?.lastDigits ?? ""}
				/>
			</label>
		</>
	);
}
/** Helps a bank feed find the register. No full account number is kept. */
function Identify({
	bank,
	save,
}: {
	bank: Finance["banks"][number];
	save: FinanceProps["save"];
}) {
	return (
		<details className="print:hidden">
			<summary className="cursor-pointer underline">
				{bank.lastDigits || bank.institution
					? [bank.institution, bank.lastDigits && `ends in ${bank.lastDigits}`]
							.filter(Boolean)
							.join(" · ")
					: "Add the bank and last digits"}
			</summary>
			<form
				className="mt-2 flex flex-wrap items-end gap-3"
				onSubmit={(event) => {
					event.preventDefault();
					void save({
						action: "identify",
						bankId: bank.id,
						...identityOf(new FormData(event.currentTarget)),
					});
				}}
			>
				<Identity bank={bank} />
				<button type="submit" className={button}>
					Save
				</button>
			</form>
		</details>
	);
}

type Posting = ReturnType<typeof register>["activity"][number] & {
	order: number;
};
const lineOf = ({ line }: Posting) => line.id;

function Register({
	setup,
	data,
	save,
	bank,
	entries,
	openJournal,
}: FinanceProps & {
	bank: Finance["banks"][number];
	entries: Records;
	openJournal: (id: string) => void;
}) {
	const [fund, setFund] = useState("");
	const [filter, setFilter] = useState("");
	const { balance, openingOn, activity } = register(entries, bank, fund);
	const matched = new Set(data.matches.map((row) => row.lineId));
	const clearance = useMemo(
		() => new Map(data.clearances.map((row) => [row.lineId, row])),
		[data.clearances],
	);
	const stateOf = (id: string) => {
		const on = clearance.get(id)?.clearedOn;
		return on
			? `Cleared ${on}`
			: matched.has(id)
				? "Matched, not reconciled"
				: "Outstanding";
	};
	const states = useRef(stateOf);
	states.current = stateOf;
	const [columns] = useState((): Column<Posting>[] => [
		{
			title: "Date",
			// Several postings of one day keep the order the balance runs in.
			value: (r) =>
				`${r.entry.accountingDate} ${String(r.order).padStart(7, "0")}`,
			show: (r) => r.entry.accountingDate,
		},
		{ title: "Reference", value: (r) => r.entry.reference, opens: true },
		{ title: "Fund", value: (r) => r.line.fundCode, wide: true },
		{ title: "Status", value: (r) => states.current(r.line.id), wide: true },
		{
			title: "Amount",
			value: (r) => Number(r.change),
			show: (r) => formatAmount(r.change),
			amount: true,
		},
		{
			title: "Balance",
			// In the order of the register, which the date column sorts by.
			value: (r) => Number(r.balance ?? 0),
			show: (r) => (r.balance === null ? "—" : formatAmount(r.balance)),
			amount: true,
			wide: true,
		},
	]);
	const ordered = activity.map((row, order) => ({ ...row, order }));
	const visible = ordered.filter(({ entry, line }) =>
		[
			entry.reference,
			entry.accountingDate,
			line.memo,
			line.fundCode,
			entryKinds[entry.kind],
		]
			.join(" ")
			.toLowerCase()
			.includes(filter.trim().toLowerCase()),
	);
	return (
		<>
			<div className="flex flex-wrap items-end gap-3">
				<label className="min-w-0">
					Fund view
					<select
						className={input}
						value={fund}
						onChange={(e) => setFund(e.target.value)}
					>
						<option value="">All funds</option>
						{setup.funds.map((f) => (
							<option key={f.id} value={f.id}>
								{f.code} · {f.name}
							</option>
						))}
					</select>
				</label>
				<label className="min-w-0">
					Filter register
					<input
						className={input}
						type="search"
						value={filter}
						onChange={(e) => setFilter(e.target.value)}
					/>
				</label>
				<button
					className={button}
					type="button"
					onClick={() => openJournal("")}
				>
					Enter in journal
				</button>
			</div>
			{data.access.correct && <Identify bank={bank} save={save} />}
			<h2 className="font-semibold tabular-nums">
				{openingOn ? `Since ${openingOn}` : "Opening balance unset"} ·{" "}
				{balance === null ? "Balance unavailable" : formatAmount(balance)}
			</h2>
			<Listing
				local
				label="Register"
				rows={visible}
				columns={columns}
				id={lineOf}
				sort={{ by: "Date", down: true }}
				empty="No matching postings."
				detail={({ entry, line, change, balance }) => {
					const status = clearance.get(line.id);
					return (
						<article
							key={line.id}
							className="surface space-y-2 text-sm [overflow-wrap:anywhere]"
						>
							<h4 className="font-semibold">
								{entry.accountingDate} · {entry.reference}
							</h4>
							<p className="tabular-nums">
								{formatAmount(change)} · Balance{" "}
								{balance === null ? "—" : formatAmount(balance)}
							</p>
							<p>
								{line.fundCode} · {entryKinds[entry.kind]} · {stateOf(line.id)}
							</p>
							{line.memo && <p>{line.memo}</p>}
							{(entry.sourceType === "bank-line" || entry.importDate) && (
								<p>
									{entry.sourceType === "bank-line" &&
										"Recorded from a bank line "}
									{entry.importDate && `Imported ${entry.importDate}`}
								</p>
							)}
							<button
								className={button}
								type="button"
								onClick={() => openJournal(entry.id)}
							>
								Open in journal
							</button>
							{data.access.correct && (
								<details className="print:hidden">
									<summary className="cursor-pointer underline">
										Change status
									</summary>
									<form
										className="space-y-1"
										onSubmit={(event) => {
											event.preventDefault();
											void save({
												action: "clear",
												lineId: line.id,
												revision: status?.revision ?? 0,
												clearedOn:
													String(
														new FormData(event.currentTarget).get("date") ?? "",
													) || null,
											});
										}}
									>
										{!status?.clearedOn && (
											<label>
												Cleared on
												<input
													className={input}
													type="date"
													name="date"
													required
												/>
											</label>
										)}
										<button className={button} type="submit">
											{status?.clearedOn ? "Mark outstanding" : "Mark cleared"}
										</button>
									</form>
								</details>
							)}
						</article>
					);
				}}
			/>
		</>
	);
}

const amounts = [
	["Prior budget", "priorBudget"],
	["Prior actual", "priorActual"],
	["Budget", "budget"],
	["Actual", "actual"],
	["Remaining", "remaining"],
	["Variance", "variance"],
] as const;
type BudgetLine = {
	account: Setup["accounts"][number];
	history: Finance["budgets"];
} & Record<(typeof amounts)[number][1], bigint | null>;
const shown = (total: bigint | null) =>
	total === null ? "—" : formatAmount(total);
const budgetId = (line: BudgetLine) => line.account.id;
const explained: Partial<Record<(typeof amounts)[number][0], string>> = {
	Remaining: "Budget less actual",
	Variance: "Positive is favorable",
};
const budgetColumns: Column<BudgetLine>[] = [
	{
		title: "Account",
		value: ({ account }) => `${account.code} · ${account.name}`,
		opens: true,
	},
	{ title: "Type", value: ({ account }) => account.kind, wide: true },
	...amounts.map(
		([title, key], index): Column<BudgetLine> => ({
			title,
			hint: explained[title],
			value: (line) => Number(line[key] ?? 0),
			show: (line) => shown(line[key]),
			amount: true,
			// A phone shows the budget and the actual amount.
			...(index === 2 || index === 3 ? {} : { wide: true }),
		}),
	),
];
function Budgets({
	data,
	setup,
	entries,
	save,
}: FinanceProps & { entries: Records }) {
	const [year, setYear] = useState("");
	const [selected, setSelected] = useState("");
	const years = Array.from(
		new Set(setup.periods.map((period) => period.yearEnd)),
	);
	const fund = setup.funds.find((row) => row.id === selected) ?? setup.funds[0];
	const yearEnd = year || years[0];
	if (!fund || !yearEnd)
		return <p>Configure a fund and fiscal period to compare budgets.</p>;
	const fundId = fund.id;
	const current = annualActivity(entries, setup, yearEnd, fundId);
	const prior = priorYear(yearEnd);
	const previous = annualActivity(entries, setup, prior, fundId);
	const records = data.budgets.filter((row) => row.fundId === fundId);
	const editable = data.access.correct && fund.active;
	const balances = [
		["Opening", current.hasOpening ? current.opening : null],
		["Contributions and income", current.contributions],
		["Designated spending", current.spending],
		["Transfers", current.transfers],
		["Equity changes", current.adjustments],
		["Closing", current.hasOpening ? current.closing : null],
	] as const;
	const lines = setup.accounts
		.filter((a) => a.kind === "income" || a.kind === "expense")
		.map((account): BudgetLine => {
			const history = records.filter(
				(r) => r.yearEnd === yearEnd && r.accountId === account.id,
			);
			const latest = history[0];
			const actual = current.actuals.get(account.id) ?? 0n;
			const remaining = latest ? BigInt(latest.cents) - actual : null;
			const before = records.find(
				(r) => r.accountId === account.id && r.yearEnd === prior,
			);
			return {
				account,
				history,
				priorBudget: before ? BigInt(before.cents) : null,
				priorActual: previous.actuals.get(account.id) ?? 0n,
				budget: latest ? BigInt(latest.cents) : null,
				actual,
				remaining,
				variance:
					remaining === null || account.kind === "expense"
						? remaining
						: -remaining,
			};
		});
	return (
		<>
			<div className={panel}>
				<label className="min-w-0">
					Budget fund
					<select
						className={input}
						value={fundId}
						onChange={(e) => setSelected(e.target.value)}
					>
						{setup.funds.map((row) => (
							<option key={row.id} value={row.id}>
								{row.code} · {row.name}
							</option>
						))}
					</select>
				</label>
				<label>
					Year ending
					<select
						className={input}
						value={yearEnd}
						onChange={(e) => setYear(e.target.value)}
					>
						{years.map((y) => (
							<option key={y}>{y}</option>
						))}
					</select>
				</label>
				{editable &&
					!records.some((r) => r.yearEnd === yearEnd) &&
					records.some((r) => r.yearEnd === prior) && (
						<button
							type="button"
							className={button}
							onClick={() => save({ action: "copy", fundId, yearEnd })}
						>
							Copy year ending {prior}
						</button>
					)}
			</div>
			<h2 className="font-semibold">
				{fund.kind === "reserve" ? "Reserve activity" : "Fund activity"}
			</h2>
			<dl className="flex flex-wrap gap-x-8 gap-y-3">
				{balances.map(([label, amount]) => (
					<div key={label}>
						<dt className="text-muted-foreground">{label}</dt>
						<dd className="font-semibold tabular-nums">
							{amount === null ? "Unset" : formatAmount(amount)}
						</dd>
					</div>
				))}
			</dl>
			<Listing
				local
				label="Budget"
				rows={lines}
				columns={budgetColumns}
				id={budgetId}
				empty="No income or expense accounts."
				detail={(line) => {
					const { account, history } = line;
					const latest = history[0];
					return (
						<div
							key={`${yearEnd}/${fundId}/${account.id}/${latest?.revision}`}
							className="space-y-2"
						>
							<h4 className="font-semibold break-words">
								{account.code} · {account.name} · {account.kind}
							</h4>
							<dl className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6">
								{amounts.map(([label, key]) => (
									<div key={label}>
										<dt className="text-muted-foreground">{label}</dt>
										<dd className="tabular-nums [overflow-wrap:anywhere]">
											{shown(line[key])}
										</dd>
									</div>
								))}
							</dl>
							{history.length > 0 && (
								<details>
									<summary className="cursor-pointer underline">
										Revision history
									</summary>
									{history.map((r) => (
										<p key={r.id} className="[overflow-wrap:anywhere]">
											{r.revision === 1 ? "Original" : `Revision ${r.revision}`}{" "}
											· {formatAmount(r.cents)} · {r.reason}
										</p>
									))}
								</details>
							)}
							{editable && (account.active || latest) && (
								<details className="print:hidden">
									<summary className="cursor-pointer underline">
										{latest ? "Amend budget" : "Set budget"}
									</summary>
									<form
										className="flex flex-wrap items-end gap-2"
										onSubmit={(event) => {
											event.preventDefault();
											const fields = new FormData(event.currentTarget);
											const amount = String(fields.get("amount")).trim();
											const cents = /^0+(\.0{1,2})?$/.test(amount)
												? 0
												: parseAmount(amount);
											void save({
												action: "budget",
												yearEnd,
												fundId,
												accountId: account.id,
												cents: cents ?? -1,
												revision: latest?.revision ?? 0,
												reason: String(fields.get("reason")),
											});
										}}
									>
										<label className="min-w-0">
											Amount (USD)
											<input
												className={input}
												name="amount"
												inputMode="decimal"
												required
											/>
										</label>
										<label className="min-w-0 flex-1">
											Reason
											<input
												className={input}
												name="reason"
												required
												maxLength={300}
											/>
										</label>
										<button type="submit" className={button}>
											Save budget
										</button>
									</form>
								</details>
							)}
						</div>
					);
				}}
			/>
		</>
	);
}
