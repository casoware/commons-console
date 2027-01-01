import { useState } from "react";
import { dayDistance, plusDays } from "#/features/payments/model";
import {
	type BankLine,
	type BookLine,
	suggest,
} from "#/features/reports/model";
import type { AccountingChange, Finance, Setup } from "./finance";
import { formatAmount, parseAmount } from "./journal";
import {
	isOpen,
	nearDays,
	pairDays,
	type RecordKind,
	recordKinds,
} from "./statements";
import { button, input, primary } from "./style";

export type LineProps = {
	setup: Setup;
	finance: Finance;
	bankId: string;
	save: (change: AccountingChange) => Promise<boolean>;
};
const text = (fields: FormData, key: string) =>
	String(fields.get(key) ?? "").trim();
const sum = (rows: BookLine[]) => rows.reduce((n, row) => n + row.amount, 0);

export function bankName(setup: Setup, finance: Finance, id: string) {
	const bank = finance.banks.find((row) => row.id === id);
	return (
		setup.accounts.find((row) => row.id === bank?.accountId)?.name ??
		"Bank account"
	);
}

/** One record on a line: what it is on the left, the amount on the right. */
export function Amount({
	day,
	children,
	amount,
}: {
	day: string;
	children: React.ReactNode;
	amount: number;
}) {
	return (
		<div className="grid grid-cols-[minmax(0,1fr)_auto] gap-3">
			<span className="[overflow-wrap:anywhere]">
				<span className="tabular-nums">{day}</span> · {children}
			</span>
			<strong className="text-right tabular-nums">
				{formatAmount(amount)}
			</strong>
		</div>
	);
}

/** Two records that may describe one bank transaction. */
export function Decision({
	line,
	other,
	save,
}: {
	line: BankLine;
	other?: BankLine;
	save: LineProps["save"];
}) {
	const resolve = (resolution: "distinct" | "duplicate", keep?: "this") =>
		void save({
			action: "resolve",
			transactionId: line.id,
			resolution,
			...(keep ? { keep } : {}),
		});
	// The bank's posted date wins over a pending one.
	const dates =
		other && other.day !== line.day && !other.pending && !line.pending;
	return (
		<div className="space-y-2">
			<Amount day={line.day} amount={line.amount}>
				{line.description}{" "}
				{line.sources?.length ? `(${line.sources.join(", ")})` : ""}
			</Amount>
			{other && (
				<>
					<p className="font-medium">Is this the same transaction as</p>
					<Amount day={other.day} amount={other.amount}>
						{other.description}{" "}
						{other.sources?.length ? `(${other.sources.join(", ")})` : ""}
					</Amount>
				</>
			)}
			<div className="flex flex-wrap gap-2">
				<button
					type="button"
					className={button}
					onClick={() => resolve("duplicate")}
				>
					{dates ? `Same, dated ${other.day}` : "Same transaction"}
				</button>
				{dates && (
					<button
						type="button"
						className={button}
						onClick={() => resolve("duplicate", "this")}
					>
						Same, dated {line.day}
					</button>
				)}
				<button
					type="button"
					className={button}
					onClick={() => resolve("distinct")}
				>
					Two transactions
				</button>
			</div>
		</div>
	);
}

const plural = (count: number) => `${count} ${count === 1 ? "day" : "days"}`;
const apart = (days: number) =>
	!days
		? "same day"
		: `${plural(Math.abs(days))} ${days < 0 ? "earlier" : "later"}`;

/** Match, record or set aside one bank line that nothing explains yet. */
export function LineActions({
	line,
	options,
	...props
}: LineProps & { line: BankLine; options: BookLine[] }) {
	const { finance, bankId, save } = props;
	const suggestions = suggest(line, options);
	const tied = suggestions.filter(
		(item) => Math.abs(item.days) === Math.abs(suggestions[0].days),
	);
	return (
		<div className="space-y-2">
			{suggestions.length > 0 && (
				<div className="space-y-2">
					<p className="font-medium">
						{suggestions.length === 1
							? "Recorded entry with this amount"
							: tied.length > 1
								? `${tied.length} entries have this amount and are equally near (${apart(tied[0].days)}${tied.some((item) => item.days !== tied[0].days) ? ` or ${apart(-tied[0].days)}` : ""}). Compare the references before you choose.`
								: "Several recorded entries have this amount, the nearest date first"}
					</p>
					{suggestions.slice(0, 5).map(({ lines, reasons, days }, index) => {
						const words = reasons.filter((reason) => reason !== "Date");
						return (
							<button
								type="button"
								className={`${button} ${!index && tied.length === 1 && suggestions.length > 1 ? "border-foreground" : ""} block max-w-full text-left [overflow-wrap:anywhere]`}
								key={lines.map((row) => row.id).join("/")}
								onClick={() =>
									save({
										action: "match",
										transactionId: line.id,
										lineIds: lines.map((row) => row.id),
									})
								}
							>
								Match {lines[0].day} ({apart(days)}) · {lines[0].reference}
								{lines[0].party && ` · ${lines[0].party}`}
								{words.length > 0 && ` (${words.join(", ").toLowerCase()})`}
							</button>
						);
					})}
				</div>
			)}
			{finance.access.post && (
				<details open={!suggestions.length && !options.length}>
					<summary className="cursor-pointer underline">Record this</summary>
					<RecordForm {...props} line={line} similar={suggestions.length > 0} />
				</details>
			)}
			{options.length > 0 && (
				<Combine line={line} options={options} save={save} />
			)}
			<details>
				<summary className="cursor-pointer underline">Set aside</summary>
				<SetAside
					line={line}
					copies={finance.transactions.filter(
						(row) =>
							row.bankId === bankId &&
							row.id !== line.id &&
							row.cents === line.amount &&
							isOpen(row) &&
							Math.abs(dayDistance(row.occurredOn, line.day)) <= 31,
					)}
					save={save}
				/>
			</details>
		</div>
	);
}

function Combine({
	line,
	options,
	save,
}: {
	line: BankLine;
	options: BookLine[];
	save: LineProps["save"];
}) {
	const [selected, setSelected] = useState<string[]>([]);
	const [filter, setFilter] = useState("");
	const [kept, setKept] = useState(false);
	const chosen = options.filter((row) => selected.includes(row.id));
	// A processor pays out less than the payments it covers.
	const over = sum(chosen) - line.amount;
	const fee =
		line.amount > 0 && over > 0 && chosen.every((row) => row.amount > 0)
			? over
			: 0;
	const rows = options.filter((row) =>
		`${row.day} ${row.reference} ${row.party} ${formatAmount(row.amount)}`
			.toLowerCase()
			.includes(filter.trim().toLowerCase()),
	);
	return (
		<details>
			<summary className="cursor-pointer underline">
				Choose register entries
			</summary>
			<div className="mt-2 space-y-2">
				{options.length > 10 && (
					<label className="block max-w-sm">
						Filter entries
						<input
							type="search"
							className={input}
							value={filter}
							onChange={(event) => setFilter(event.target.value)}
						/>
					</label>
				)}
				<div className="max-h-72 divide-y overflow-auto rounded-lg border">
					{rows.map((row) => (
						<label className="flex items-start gap-2 p-2" key={row.id}>
							<input
								type="checkbox"
								className="mt-1"
								checked={selected.includes(row.id)}
								onChange={(event) =>
									setSelected(
										event.target.checked
											? [...selected, row.id]
											: selected.filter((id) => id !== row.id),
									)
								}
							/>
							<span className="min-w-0 flex-1">
								<Amount day={row.day} amount={row.amount}>
									{row.reference}
									{row.party && ` · ${row.party}`}
									{row.reversed && " · Reversed"}
								</Amount>
							</span>
						</label>
					))}
				</div>
				{fee > 0 && (
					<label className="block">
						<input
							type="checkbox"
							checked={kept}
							onChange={(event) => setKept(event.target.checked)}
						/>{" "}
						A card or ACH processor kept the difference. Record{" "}
						{formatAmount(fee)} as its fee
					</label>
				)}
				<button
					type="button"
					className={button}
					disabled={!chosen.length || (!!over && !(fee && kept))}
					onClick={() =>
						save({
							action: "match",
							transactionId: line.id,
							lineIds: selected,
							...(fee && kept ? { feeCents: fee } : {}),
						})
					}
				>
					Match selected · {formatAmount(sum(chosen))} of{" "}
					{formatAmount(line.amount)}
				</button>
			</div>
		</details>
	);
}

function guessKind(line: BankLine): RecordKind | "" {
	if (/transfer|xfer/i.test(line.description)) return "transfer";
	if (line.amount > 0)
		return /\bint(erest)?\b/i.test(line.description) ? "interest" : "";
	return /\bfees?\b|charge/i.test(line.description) ? "fee" : "";
}

function FundChoice({
	setup,
	name,
	label,
}: {
	setup: Setup;
	name: string;
	label: string;
}) {
	const funds = setup.funds.filter((row) => row.active);
	return (
		<label className="min-w-0">
			{label}
			<select
				name={name}
				className={input}
				required
				defaultValue={
					(funds.find((row) => row.kind === "operating") ?? funds[0])?.id ?? ""
				}
			>
				<option value="">Choose fund</option>
				{funds.map((row) => (
					<option key={row.id} value={row.id}>
						{row.code} · {row.name}
					</option>
				))}
			</select>
		</label>
	);
}

function RecordForm({
	line,
	similar,
	setup,
	finance,
	bankId,
	save,
}: LineProps & { line: BankLine; similar: boolean }) {
	const [kind, setKind] = useState<RecordKind | "">(() => guessKind(line));
	const others = finance.banks.filter((row) => row.id !== bankId);
	const [selected, setSelected] = useState("");
	const other = others.find((row) => row.id === selected) ?? others[0];
	const explained = new Set([
		...finance.matches.map((row) => row.transactionId),
		...finance.payouts.map((row) => row.transactionId),
	]);
	const pairs = finance.transactions
		.filter(
			(row) =>
				row.bankId === other?.id &&
				row.cents === -line.amount &&
				!row.pending &&
				isOpen(row) &&
				!explained.has(row.id) &&
				Math.abs(dayDistance(row.occurredOn, line.day)) <= pairDays,
		)
		.sort(
			(a, b) =>
				Math.abs(dayDistance(a.occurredOn, line.day)) -
				Math.abs(dayDistance(b.occurredOn, line.day)),
		);
	const recorded =
		similar ||
		(kind === "transfer" &&
			other &&
			(finance.book[other.id] ?? []).some(
				(row) =>
					row.amount === -line.amount &&
					!row.reversed &&
					row.day <= plusDays(line.day, pairDays + nearDays),
			));
	const wanted = { fee: "expense", interest: "income" } as const;
	const bankAccounts = new Set(finance.banks.map((row) => row.accountId));
	const controls = new Set(
		setup.mappings
			.filter((row) =>
				[
					"undeposited",
					"receivables",
					"clearing",
					"payables",
					"unapplied",
				].includes(row.purpose),
			)
			.map((row) => row.accountId),
	);
	const accounts = setup.accounts.filter(
		(row) =>
			row.active &&
			!bankAccounts.has(row.id) &&
			!controls.has(row.id) &&
			(kind === "fee" || kind === "interest"
				? row.kind === wanted[kind]
				: true),
	);
	const usual =
		kind === "fee" ? /bank|service/i : kind === "interest" ? /interest/i : null;
	return (
		<form
			className="mt-2 flex flex-wrap items-end gap-3 rounded-lg border p-3"
			onSubmit={(event) => {
				event.preventDefault();
				const fields = new FormData(event.currentTarget);
				if (!kind) return;
				void save({
					action: "record",
					transactionId: line.id,
					fundId: text(fields, "fundId"),
					memo: text(fields, "memo") || undefined,
					separate: fields.has("separate") || undefined,
					entry:
						kind === "transfer"
							? {
									kind,
									bankId: other?.id ?? "",
									fundId: text(fields, "otherFund"),
									transactionId: text(fields, "pair") || undefined,
								}
							: { kind, accountId: text(fields, "accountId") },
				});
			}}
		>
			<label className="min-w-0">
				What is it?
				<select
					className={input}
					value={kind}
					required
					onChange={(event) => setKind(event.target.value as RecordKind | "")}
				>
					<option value="">Choose</option>
					{(Object.keys(recordKinds) as RecordKind[])
						.filter((key) =>
							key === "fee"
								? line.amount < 0
								: key === "interest"
									? line.amount > 0
									: key !== "transfer" || others.length > 0,
						)
						.map((key) => (
							<option key={key} value={key}>
								{recordKinds[key]}
							</option>
						))}
				</select>
			</label>
			{kind && (
				<>
					{kind === "transfer" ? (
						<>
							<label className="min-w-0">
								{line.amount < 0 ? "To account" : "From account"}
								<select
									className={input}
									value={other?.id}
									onChange={(event) => setSelected(event.target.value)}
								>
									{others.map((row) => (
										<option key={row.id} value={row.id}>
											{bankName(setup, finance, row.id)}
										</option>
									))}
								</select>
							</label>
							<label className="min-w-0" key={other?.id}>
								Its bank line
								<select
									name="pair"
									className={input}
									defaultValue={pairs[0]?.id ?? ""}
								>
									<option value="">Not on the bank’s list yet</option>
									{pairs.map((row) => (
										<option key={row.id} value={row.id}>
											{row.occurredOn} · {row.description}
										</option>
									))}
								</select>
							</label>
							<FundChoice
								setup={setup}
								name="fundId"
								label={`Fund in ${bankName(setup, finance, bankId)}`}
							/>
							<FundChoice
								setup={setup}
								name="otherFund"
								label={`Fund in ${bankName(setup, finance, other?.id ?? "")}`}
							/>
						</>
					) : (
						<>
							<label className="min-w-0" key={kind}>
								Account
								<select
									name="accountId"
									className={input}
									required
									defaultValue={
										(usual &&
											accounts.find((row) => usual.test(row.name))?.id) ??
										""
									}
								>
									<option value="">Choose account</option>
									{accounts.map((row) => (
										<option key={row.id} value={row.id}>
											{row.code} · {row.name}
										</option>
									))}
								</select>
							</label>
							<FundChoice setup={setup} name="fundId" label="Fund" />
						</>
					)}
					<label className="min-w-0 flex-1">
						Note (optional)
						<input name="memo" className={input} maxLength={160} />
					</label>
					{recorded && (
						<label className="flex w-full items-start gap-2">
							<input
								type="checkbox"
								name="separate"
								className="mt-1"
								required
							/>
							<span>
								An entry for this amount is already recorded. This is a
								different event.
							</span>
						</label>
					)}
					<button type="submit" className={primary}>
						Record {formatAmount(line.amount)} on {line.day}
					</button>
				</>
			)}
		</form>
	);
}

export function SetAside({
	line,
	copies,
	save,
}: {
	line: BankLine;
	copies: Finance["transactions"];
	save: LineProps["save"];
}) {
	return (
		<form
			className="mt-2 flex flex-wrap items-end gap-3"
			onSubmit={(event) => {
				event.preventDefault();
				const fields = new FormData(event.currentTarget);
				void save({
					action: "dismiss",
					transactionIds: [line.id],
					duplicateOf: text(fields, "copy") || undefined,
					reason: text(fields, "reason"),
				});
			}}
		>
			<label className="min-w-0">
				Why
				<select name="copy" className={input}>
					<option value="">Not ours or a bank mistake</option>
					{copies.map((row) => (
						<option key={row.id} value={row.id}>
							Copy of {row.occurredOn} · {row.description}
						</option>
					))}
				</select>
			</label>
			<label className="min-w-0 flex-1">
				Reason
				<input name="reason" className={input} required maxLength={240} />
			</label>
			<button type="submit" className={button}>
				Set aside
			</button>
		</form>
	);
}

/** Type a line from a paper statement or PDF. */
export function EnterLine({
	bankId,
	day,
	save,
}: {
	bankId: string;
	day?: string;
	save: LineProps["save"];
}) {
	const [error, setError] = useState("");
	return (
		<details>
			<summary className="cursor-pointer underline">
				Add a bank line by hand
			</summary>
			<form
				className="mt-2 flex flex-wrap items-end gap-3"
				onSubmit={async (event) => {
					event.preventDefault();
					const form = event.currentTarget;
					const fields = new FormData(form);
					const cents = parseAmount(
						text(fields, "amount").replace(/[$,]/g, ""),
					);
					if (!cents) {
						setError("Enter a dollar amount with up to two decimal places.");
						return;
					}
					setError("");
					if (
						await save({
							action: "line",
							bankId,
							occurredOn: text(fields, "day"),
							cents: text(fields, "way") === "out" ? -cents : cents,
							description: text(fields, "description"),
						})
					)
						form.reset();
				}}
			>
				<label>
					Date
					<input
						type="date"
						name="day"
						className={input}
						defaultValue={day}
						required
					/>
				</label>
				<label className="min-w-40 flex-1">
					Description
					<input
						name="description"
						className={input}
						required
						maxLength={300}
					/>
				</label>
				<label>
					Direction
					<select name="way" className={input}>
						<option value="out">Money out</option>
						<option value="in">Money in</option>
					</select>
				</label>
				<label>
					Amount (USD)
					<input
						name="amount"
						inputMode="decimal"
						className={`${input} text-right tabular-nums`}
						required
					/>
				</label>
				<button type="submit" className={button}>
					Add line
				</button>
				{error && (
					<p role="alert" className="w-full">
						{error}
					</p>
				)}
			</form>
		</details>
	);
}
