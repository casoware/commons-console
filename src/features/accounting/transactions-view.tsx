import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { PageHeader, Toolbar } from "#/components/section";
import { DateSelector } from "#/components/ui/date-selector";
import { nameOf } from "#/features/references/names";
import { idIf, useOpenRecord } from "#/features/references/record";
import { Reference } from "#/features/references/reference";
import { bankLabel, bankSource } from "./bank-balance";
import { EntryDetail, EntryDialog } from "./entry-view";
import { getFinance } from "./finance.functions";
import { entryKinds, origin } from "./journal";
import { getJournal } from "./journal.functions";
import { useOpenRow } from "./open-row";
import {
	books,
	dollars,
	Failed,
	type Figure,
	Figures,
	loading,
	Said,
	useChange,
} from "./parts";
import { QuickButton } from "./quick-entry";
import { type Col, Opener, Rows } from "./rows";
import { accountKinds, normalSide } from "./setup";
import { primary } from "./style";
import type { PageProps } from "./workspace";

export type Journal = Awaited<ReturnType<typeof getJournal>>;
export type Entry = Journal["entries"][number];
/** One line of the list: an entry, or what it did to the chosen account. */
type Row = {
	id: string;
	entry: Entry;
	line?: Entry["lines"][number];
	amount: number;
	balance: number | null;
	state?: string;
	order: number;
};
/** What an entry moved. The pair that keeps two funds in balance counts once. */
const moved = (entry: Entry, equity: Set<string>) => {
	const sum = (side: "debit" | "credit", own: boolean) =>
		entry.lines.reduce(
			(n, row) =>
				n +
				(row.side === side && (!own || equity.has(row.accountId))
					? row.cents
					: 0),
			0,
		);
	const all = sum("debit", false);
	return all - Math.min(sum("debit", true), sum("credit", true)) || all;
};

/** Whether an entry changes what an account holds, and not only whose it is. */
const inBank = (entry: Entry, accountId: string) =>
	entry.lines.reduce(
		(n, row) =>
			row.accountId === accountId
				? n + (row.side === "debit" ? row.cents : -row.cents)
				: n,
		0,
	) !== 0;

/** Every entry of the books, or the register of one account. */
export function Transactions(props: PageProps) {
	const { setup, figures, scope, at, open } = props;
	const record = useOpenRecord();
	const openRow = useOpenRow();
	const query = useQuery({
		queryKey: [books, "journal", scope],
		queryFn: () => getJournal(),
		retry: false,
	});
	const change = useChange();
	const [words, setWords] = useState("");
	// The entry that the address names. A bank account opens its register.
	const opened = idIf(record, "JE");
	const register = idIf(record, "BANK");
	// Of an entry with two lines in this register, the one that was chosen.
	const [picked, setPicked] = useState("");
	// The list of what is still missing asks for the opening balances.
	const [adding, setAdding] = useState(at.show === "opening");
	const account =
		setup.accounts.find((row) => row.code === at.account) ??
		setup.accounts.find(
			(row) =>
				!at.account &&
				row.id ===
					figures.banks.find((bank) => bank.id === register)?.accountId,
		);
	const fund = setup.funds.find((row) => row.code === at.fund);
	const bank = figures.banks.find((row) => row.accountId === account?.id);
	const finance = useQuery({
		queryKey: [books, "finance", scope],
		queryFn: () => getFinance(),
		retry: false,
		enabled: !!bank,
	});
	if (query.isError) return <Failed error={query.error} />;
	if (query.isPending) return loading;
	const data = query.data;
	const first = data.entries.at(-1)?.accountingDate;
	const range = at.from && at.to ? { from: at.from, to: at.to } : undefined;
	const go = (next: Partial<typeof at>) => {
		open("transactions", {
			account: account?.code,
			fund: at.fund,
			from: at.from,
			to: at.to,
			...next,
		});
	};
	const way = account ? normalSide(account.kind) : 1;
	const cleared = new Map(
		finance.data?.clearances.map((row) => [row.lineId, row.clearedOn]),
	);
	const matched = new Set(finance.data?.matches.map((row) => row.lineId));
	const all: Row[] = [];
	let running = 0;
	let opening = 0;
	if (account) {
		// Oldest first, so that the balance can run.
		for (const entry of [...data.entries].reverse())
			for (const line of entry.lines) {
				if (line.accountId !== account.id) continue;
				if (fund && line.fundId !== fund.id) continue;
				const amount = (line.side === "debit" ? line.cents : -line.cents) * way;
				running += amount;
				if (range && entry.accountingDate < range.from) opening = running;
				const on = cleared.get(line.id);
				all.push({
					id: line.id,
					entry,
					line,
					amount,
					balance: running,
					state: on
						? "Reconciled"
						: entry.kind === "opening"
							? ""
							: !inBank(entry, account.id)
								? "Stays at the bank"
								: matched.has(line.id)
									? "At the bank"
									: "Not at the bank yet",
					order: all.length,
				});
			}
		all.reverse();
	} else {
		const equity = new Set(
			setup.accounts
				.filter((row) => row.kind === "equity")
				.map((row) => row.id),
		);
		for (const entry of data.entries)
			if (!fund || entry.lines.some((line) => line.fundId === fund.id))
				all.push({
					id: entry.id,
					entry,
					amount: moved(entry, equity),
					balance: null,
					order: -all.length,
				});
	}
	const inRange = all.filter(
		({ entry }) =>
			!range ||
			(entry.accountingDate >= range.from && entry.accountingDate <= range.to),
	);
	const asked = words.trim().toLowerCase();
	const shown = inRange.filter(
		({ entry, amount }) =>
			!asked ||
			[
				nameOf(entry.id),
				entry.reference,
				entry.accountingDate,
				entry.memo,
				origin(entry.sourceType),
				entryKinds[entry.kind],
				dollars(amount),
				...entry.lines.flatMap((row) => [
					row.accountCode,
					row.accountName,
					row.memo,
				]),
			]
				.join(" ")
				.toLowerCase()
				.includes(asked),
	);
	// An entry can be linked from anywhere. In a register its line opens.
	const mine = opened ? all.filter(({ entry }) => entry.id === opened) : [];
	const row = mine.find(({ id }) => id === picked) ?? mine[0];
	const choose = (id: string) => {
		setPicked(id);
		openRow(all.find((one) => one.id === id)?.entry.id ?? "", {
			account: account?.code,
		});
	};
	const toggle = (id: string) => choose(row?.id === id ? "" : id);
	const others = (entry: Entry, accountId?: string) => {
		const names = [
			...new Set(
				entry.lines
					.filter((line) => line.accountId !== accountId)
					.map((line) => line.accountName),
			),
		];
		return names.length > 2
			? `${names.slice(0, 2).join(", ")} and ${names.length - 2} more`
			: names.join(", ");
	};
	const closing = range ? (inRange[0]?.balance ?? opening) : running;
	const numbers: (Figure | false)[] = account
		? [
				!!range && { label: `Before ${range.from}`, value: dollars(opening) },
				!!range && {
					label: "Change",
					value: dollars(closing - opening),
				},
				{
					label: range ? `Balance on ${range.to}` : "Balance",
					value: dollars(closing),
				},
				!!bank?.compared && {
					label: bankLabel(bank.compared),
					hint: bankSource(bank.compared),
					value: dollars(bank.compared.bank),
				},
				!!bank && {
					label: "Reconciled through",
					value: bank.reconciled?.through ?? "Never",
				},
			]
		: [];
	const columns: Col<Row>[] = [
		{
			title: "Date",
			// Several entries of one day keep the order the balance runs in.
			value: (one) =>
				`${one.entry.accountingDate} ${String(one.order + 1e6).padStart(8, "0")}`,
			show: (one) => (
				<span className="whitespace-nowrap tabular-nums">
					{one.entry.accountingDate}
				</span>
			),
		},
		{
			title: "Reference",
			value: (one) => one.entry.reference,
			grows: true,
			show: (one) => (
				<div className="min-w-32 py-1">
					<Opener open={row?.id === one.id} onClick={() => toggle(one.id)}>
						{one.entry.reference}
					</Opener>
					{one.entry.reversedBy && (
						<span className="ml-2 text-xs text-muted-foreground">Reversed</span>
					)}
				</div>
			),
		},
		{
			title: account ? "Other side" : "Accounts",
			value: (one) => others(one.entry, account?.id),
			show: (one) => (
				<span
					className="block min-w-48 lg:max-w-88 lg:truncate"
					title={others(one.entry, account?.id)}
				>
					{others(one.entry, account?.id)}
				</span>
			),
			wide: true,
		},
		// In a register, the entry itself says it.
		...(account
			? []
			: [
					{
						title: "From",
						value: (one: Row) => origin(one.entry.sourceType),
						show: (one: Row) => (
							<span className="whitespace-nowrap">
								{one.entry.sourceType === "manual"
									? entryKinds[one.entry.kind]
									: origin(one.entry.sourceType)}
							</span>
						),
						wide: true as const,
					},
				]),
		...(account && !fund && setup.funds.length > 1
			? [
					{
						title: "Fund",
						value: (one: Row) => one.line?.fundName ?? "",
						wide: true as const,
					},
				]
			: []),
		...(bank
			? [
					{
						title: "State",
						value: (one: Row) => one.state ?? "",
						show: (one: Row) => (
							<span className="whitespace-nowrap">{one.state}</span>
						),
						wide: true as const,
					},
				]
			: []),
		{
			title: "Amount",
			value: (one) => one.amount,
			show: (one) => dollars(one.amount),
			amount: true,
		},
		...(account
			? [
					{
						title: "Balance",
						value: (one: Row) => one.balance,
						show: (one: Row) => dollars(one.balance),
						amount: true as const,
						wide: true as const,
					},
				]
			: []),
	];
	const may = data.permissions.post || data.permissions.correct;
	return (
		<>
			<PageHeader
				detail={
					<>
						{!may && "Read only"}
						{account && <Reference id={bank?.id ?? account.id} />}
					</>
				}
			>
				<QuickButton setup={setup} figures={figures} bankId={bank?.id} />
				{may && (
					<button
						type="button"
						className={primary}
						onClick={() => setAdding(true)}
					>
						New entry
					</button>
				)}
			</PageHeader>
			<Toolbar label="What the list shows" className="pb-3">
				<select
					aria-label="Account"
					className="field min-h-9 max-w-full"
					value={account?.code ?? ""}
					onChange={(event) => go({ account: event.target.value || undefined })}
				>
					<option value="">All accounts</option>
					<optgroup label="Bank accounts">
						{figures.banks.map((one) => (
							<option key={one.id} value={one.code}>
								{one.code} · {one.name}
							</option>
						))}
					</optgroup>
					{Object.entries(accountKinds).map(([kind, label]) => (
						<optgroup key={kind} label={label}>
							{setup.accounts
								.filter(
									(one) =>
										one.kind === kind &&
										!figures.banks.some((row) => row.accountId === one.id),
								)
								.map((one) => (
									<option key={one.id} value={one.code}>
										{one.code} · {one.name}
									</option>
								))}
						</optgroup>
					))}
				</select>
				{setup.funds.length > 1 && (
					<select
						aria-label="Fund"
						className="field min-h-9 max-w-full"
						value={fund?.code ?? ""}
						onChange={(event) => go({ fund: event.target.value || undefined })}
					>
						<option value="">All funds</option>
						{setup.funds.map((one) => (
							<option key={one.id} value={one.code}>
								{one.name}
							</option>
						))}
					</select>
				)}
				<DateSelector
					today={figures.today}
					fiscal={setup.settings}
					first={first}
					value={range}
					any="All dates"
					onChange={(next) => go({ from: next?.from, to: next?.to })}
				/>
				<input
					type="search"
					aria-label="Search entries"
					placeholder="Search"
					className="field min-h-9 w-52 max-sm:w-full"
					value={words}
					onChange={(event) => setWords(event.target.value)}
				/>
			</Toolbar>
			<Figures items={numbers} />
			<Said change={change} />
			<Rows
				key={account?.id}
				label={account ? `Register of ${account.name}` : "Entries"}
				rows={shown}
				id={(one) => one.id}
				columns={columns}
				sort={{ by: "Date", down: true }}
				open={row?.id ?? ""}
				onOpen={choose}
				empty={
					data.entries.length
						? "No entry matches."
						: "Nothing is recorded yet. Start with opening balances."
				}
				detail={(one) => (
					<EntryDetail
						key={one.entry.id}
						entry={one.entry}
						entries={data.entries}
						may={data.permissions}
						today={figures.today}
						change={change}
						show={(id) => {
							setWords("");
							const here = all.some(({ entry }) => entry.id === id);
							openRow(
								id,
								here
									? { account: account?.code }
									: { account: undefined, fund: undefined },
							);
						}}
					/>
				)}
			/>
			{adding && may && (
				<EntryDialog
					opening={at.show === "opening" ? figures.banks : undefined}
					setup={setup}
					data={data}
					today={figures.today}
					account={account?.id}
					close={() => setAdding(false)}
				/>
			)}
		</>
	);
}
