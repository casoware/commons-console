import {
	type ComponentProps,
	type FormEvent,
	type ReactNode,
	useState,
} from "react";
import { Hint } from "#/components/hint";
import { total } from "#/features/billing/model";
import { dayDistance } from "#/features/payments/model";
import { RecordLink, Reference } from "#/features/references/reference";
import type { BookLine } from "#/features/reports/model";
import { type EntrySet, feeEntry, opposite, unitsOf } from "./entry-sets";
import type { AccountingChange, Finance } from "./finance";
import { parseAmount } from "./journal";
import { dollars, text } from "./parts";
import {
	apart,
	candidates,
	type Line,
	type Nearby,
	type Suggestion,
	similar,
	wordingOf,
} from "./review";
import { accountKinds, type Purpose } from "./setup";
import { isOpen, nearDays, pairDays } from "./statements";
import { button, input, primary } from "./style";
import type { Figures, Setup } from "./workspace";

type Bank = Figures["banks"][number];
type Props = {
	setup: Setup;
	figures: Figures;
	data: Finance;
	bank: Bank;
	line: Line;
	suggestion: Suggestion;
	// What is still unmatched near the line's date.
	near?: Nearby;
	save: (change: AccountingChange, done: string) => Promise<unknown>;
	// The fund that an account mostly holds.
	fund: (accountId: string) => string;
};
// Invoices, payments and bills have screens of their own.
const controls: Purpose[] = [
	"undeposited",
	"receivables",
	"clearing",
	"payables",
	"unapplied",
];
/** The accounts that an entry from a bank line can use. */
export function plainAccounts(setup: Setup, banks: Figures["banks"]) {
	const taken = new Set([
		...banks.map((row) => row.accountId),
		...setup.mappings
			.filter((row) => controls.includes(row.purpose))
			.map((row) => row.accountId),
	]);
	return setup.accounts.filter((row) => row.active && !taken.has(row.id));
}
export function AccountOptions({ accounts }: { accounts: Setup["accounts"] }) {
	// What a bank line is for comes first.
	return (["expense", "income", "asset", "liability", "equity"] as const).map(
		(kind) => {
			const rows = accounts.filter((row) => row.kind === kind);
			return (
				rows.length > 0 && (
					<optgroup key={kind} label={accountKinds[kind]}>
						{rows.map((row) => (
							<option key={row.id} value={row.id}>
								{row.code} · {row.name}
							</option>
						))}
					</optgroup>
				)
			);
		},
	);
}
function FundChoice({
	setup,
	value,
	label = "Fund",
	...props
}: {
	setup: Setup;
	value: string;
	label?: string;
	name?: string;
	onChange?: (id: string) => void;
}) {
	const funds = setup.funds.filter((row) => row.active);
	if (funds.length < 2)
		return <input type="hidden" name={props.name} value={funds[0]?.id ?? ""} />;
	return (
		<label className="min-w-0">
			{label}
			<select
				name={props.name}
				className={input}
				required
				{...(props.onChange
					? {
							value,
							onChange: (event) => props.onChange?.(event.target.value),
						}
					: { defaultValue: value })}
			>
				{funds.map((row) => (
					<option key={row.id} value={row.id}>
						{row.name}
					</option>
				))}
			</select>
		</label>
	);
}
const Block = ({ title, children }: { title: string; children: ReactNode }) => (
	<section className="min-w-0 space-y-2">
		<h3 className="text-sm font-semibold">{title}</h3>
		{children}
	</section>
);

/** Everything that can answer one bank line, side by side under the line. */
export function LineWork(props: Props) {
	const { data, line, suggestion, save } = props;
	if (suggestion.kind === "copy")
		return <Copy line={line} other={suggestion.other} save={save} />;
	return (
		<div className="grid gap-x-8 gap-y-5 px-1 py-3 lg:grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)_minmax(0,.7fr)]">
			<Entries {...props} />
			{data.access.post ? (
				<Record {...props} />
			) : (
				<Block title="Record it">
					<p>Your rights do not let you post an entry.</p>
				</Block>
			)}
			<Aside {...props} />
			<div className="lg:col-span-full">
				<Reference id={line.id} />
			</div>
		</div>
	);
}

/** Two lines that may be one transaction. */
function Copy({
	line,
	other,
	save,
}: Pick<Props, "line" | "save"> & { other?: Line }) {
	const resolve = (
		resolution: "distinct" | "duplicate" | "advance",
		done: string,
		keep?: "this",
	) =>
		void save(
			{
				action: "resolve",
				transactionId: line.id,
				resolution,
				...(keep ? { keep } : {}),
			},
			done,
		);
	// The bank's posted date wins over a pending one.
	const dates = other && other.occurredOn !== line.occurredOn && !other.pending;
	const posts = other?.pending && !line.pending && other.cents === line.cents;
	return (
		<div className="space-y-2 px-1 py-3">
			<p>
				Is this the same transaction as{" "}
				{other
					? `${other.pending ? "the pending line " : ""}“${other.description}” of ${other.occurredOn}, ${dollars(other.cents)}`
					: "the other line"}
				?
			</p>
			<div className="flex flex-wrap gap-2">
				<button
					type="button"
					className={button}
					onClick={() =>
						resolve(posts ? "advance" : "duplicate", "Counted once.")
					}
				>
					{dates ? `The same, of ${other.occurredOn}` : "The same"}
				</button>
				{dates && (
					<button
						type="button"
						className={button}
						onClick={() => resolve("duplicate", "Counted once.", "this")}
					>
						The same, of {line.occurredOn}
					</button>
				)}
				<button
					type="button"
					className={button}
					onClick={() => resolve("distinct", "Kept as two transactions.")}
				>
					Two transactions
				</button>
			</div>
		</div>
	);
}

const sum = (rows: BookLine[]) => total(rows.map((row) => row.amount));
/** The entries of a set in a few words: whose, or what the entry says. */
export function setText({ units }: EntrySet, amounts = true) {
	const said = units.slice(0, 4).map(({ lines: [first], cents }) => {
		const name = first.party || first.reference;
		return amounts ? `${name} ${dollars(cents)}` : name;
	});
	const more = units.length - said.length;
	return `${said.join(" + ")}${more ? ` and ${more} more` : ""}`;
}
// More than these are no help to choose from.
const shownSets = 8;
/** What is in the books already: the likely ones first, then all others. */
function Entries({ line, data, bank, suggestion, save }: Props) {
	const sets = suggestion.kind === "set" ? suggestion.sets : [];
	// One set is ticked to begin with. Nothing is matched before somebody says so.
	const [selected, setSelected] = useState<string[]>(
		sets.length === 1 ? sets[0].lineIds : [],
	);
	const [words, setWords] = useState("");
	const [kept, setKept] = useState(false);
	const book = data.book[bank.id] ?? [];
	const likely = candidates(line, book);
	const same = new Set([
		...sets.slice(0, shownSets).flatMap(({ lineIds }) => lineIds),
		...likely.flatMap(({ lines }) =>
			lines.length === 1 ? lines.map((row) => row.id) : [],
		),
	]);
	const units = unitsOf(book);
	const beside = new Set(
		opposite(line, units).map((unit) => unit.lines[0].entryId),
	);
	const asked = words.trim().toLowerCase();
	const near = (row: BookLine) =>
		Math.abs(dayDistance(row.day, line.occurredOn));
	const rows = book
		.filter(
			(row) =>
				selected.includes(row.id) ||
				(asked
					? `${row.day} ${row.reference} ${row.about} ${row.party} ${dollars(row.amount)}`
							.toLowerCase()
							.includes(asked)
					: // Only one close by can take something off the others.
						row.amount > 0 === line.cents > 0 || beside.has(row.entryId)),
		)
		.sort(
			(a, b) =>
				Number(same.has(b.id)) - Number(same.has(a.id)) || near(a) - near(b),
		);
	const chosen = book.filter((row) => selected.includes(row.id));
	// A processor pays out less than the payments it covers.
	const over = sum(chosen) - line.cents;
	const fee =
		line.cents > 0 && over > 0 && chosen.every((row) => row.amount > 0)
			? over
			: 0;
	// The books can have the fee already. It then goes with the payments.
	const known = feeEntry(line, units, fee);
	const taken = known
		? [...selected, ...known.lines.map((row) => row.id)]
		: selected;
	return (
		<Block title="Match an entry in the books">
			{book.length ? (
				<>
					<input
						type="search"
						className={`${input} mt-0`}
						aria-label="Find an entry"
						placeholder="Find by name, reference, date or amount"
						value={words}
						onChange={(event) => setWords(event.target.value)}
					/>
					{sets.length > 1 && (
						<div className="space-y-1">
							<p>
								{sets.length > shownSets
									? `${sets.length} sets add up. The ${shownSets} likeliest:`
									: `${sets.length} sets add up. Choose one:`}
							</p>
							<ul className="flex flex-col items-start gap-1">
								{sets.slice(0, shownSets).map((one) => (
									<li key={one.lineIds.join()} className="min-w-0 max-w-full">
										<button
											type="button"
											aria-pressed={
												selected.length === one.lineIds.length &&
												one.lineIds.every((id) => selected.includes(id))
											}
											className="min-h-8 rounded-lg border px-2.5 py-1 text-left [overflow-wrap:anywhere] hover:bg-muted aria-pressed:border-primary aria-pressed:font-medium"
											onClick={() => setSelected(one.lineIds)}
										>
											{setText(one)}
											<span className="block text-xs text-muted-foreground">
												{one.days
													? `up to ${apart(one.days)}`
													: "all on the same day"}
											</span>
										</button>
									</li>
								))}
							</ul>
						</div>
					)}
					<ul className="max-h-60 divide-y overflow-y-auto border-y">
						{rows.slice(0, 100).map((row) => (
							<li key={row.id} className="flex items-start gap-2 py-1.5">
								<input
									type="checkbox"
									className="mt-1"
									aria-label={`Choose ${row.reference}`}
									checked={selected.includes(row.id)}
									onChange={(event) =>
										setSelected(
											event.target.checked
												? [...selected, row.id]
												: selected.filter((one) => one !== row.id),
										)
									}
								/>
								<span className="min-w-0 flex-1 [overflow-wrap:anywhere]">
									<span
										className={same.has(row.id) ? "font-medium" : undefined}
									>
										{row.about ?? row.reference}
									</span>
									<span className="block text-xs text-muted-foreground">
										<RecordLink
											id={row.entryId}
											className="underline"
											title="Open the entry"
										>
											{row.day}
										</RecordLink>
										{`, ${apart(dayDistance(line.occurredOn, row.day))}`}
										{row.reversed && ", reversed"}
									</span>
								</span>
								<span className="text-right tabular-nums">
									{dollars(row.amount)}
								</span>
							</li>
						))}
						{!rows.length && (
							<li className="py-2 text-muted-foreground">Nothing matches.</li>
						)}
					</ul>
					{known && (
						<p>
							The fee of {dollars(fee)} that the payment processor kept is in
							the books already, on {known.lines[0].day}. It is matched as well.
						</p>
					)}
					{fee > 0 && !known && (
						<label className="flex items-start gap-2">
							<input
								type="checkbox"
								className="mt-1"
								checked={kept}
								onChange={(event) => setKept(event.target.checked)}
							/>
							<span>
								The payment processor kept {dollars(fee)}. Record it as its fee.
							</span>
						</label>
					)}
					<button
						type="button"
						className={chosen.length ? primary : button}
						disabled={!chosen.length || (!!over && !known && !(fee && kept))}
						onClick={() =>
							save(
								{
									action: "match",
									transactionId: line.id,
									lineIds: taken,
									...(fee && kept && !known ? { feeCents: fee } : {}),
								},
								"Matched.",
							)
						}
					>
						{chosen.length
							? `Match ${dollars(known ? line.cents : sum(chosen))} of ${dollars(line.cents)}`
							: "Match the chosen"}
					</button>
				</>
			) : (
				<p className="text-muted-foreground">
					Every entry of this account is matched.
				</p>
			)}
		</Block>
	);
}
/** What a rule does with its lines. */
export const RuleMode = (props: ComponentProps<"select">) => (
	<select aria-label="What the rule does" className={input} {...props}>
		<option value="automatic">Record it automatically</option>
		<option value="suggest">Only suggest</option>
	</select>
);

type Part = { id: number; accountId: string; fundId: string; amount: string };
/** A new entry for the line: one account, several, or another bank account. */
function Record({
	setup,
	figures,
	data,
	bank,
	line,
	suggestion,
	near,
	save,
	fund,
}: Props) {
	const known =
		suggestion.kind === "record"
			? suggestion
			: suggestion.kind === "near"
				? suggestion.idea
				: undefined;
	const others = figures.banks.filter((row) => row.id !== bank.id);
	const start =
		suggestion.kind === "transfer"
			? `bank/${suggestion.bankId}`
			: (known?.accountId ?? "");
	const [target, setTarget] = useState(start);
	const [own, setOwn] = useState(known?.fundId ?? fund(bank.accountId));
	const [parts, setParts] = useState<Part[]>();
	const [rule, setRule] = useState(false);
	const accounts = plainAccounts(setup, figures.banks);
	const other = others.find((row) => `bank/${row.id}` === target);
	const out = line.cents < 0;
	const settled = new Set([
		...data.matches.map((row) => row.transactionId),
		...data.payouts.map((row) => row.transactionId),
	]);
	const pairs = data.transactions
		.filter(
			(row) =>
				row.bankId === other?.id &&
				row.cents === -line.cents &&
				!row.pending &&
				isOpen(row) &&
				!settled.has(row.id) &&
				Math.abs(dayDistance(row.occurredOn, line.occurredOn)) <= pairDays,
		)
		.sort(
			(a, b) =>
				Math.abs(dayDistance(a.occurredOn, line.occurredOn)) -
				Math.abs(dayDistance(b.occurredOn, line.occurredOn)),
		);
	const recorded =
		similar(line, data.book[bank.id] ?? []).length > 0 ||
		(!!other &&
			(data.book[other.id] ?? []).some(
				(row) =>
					row.amount === -line.cents &&
					!row.reversed &&
					dayDistance(line.occurredOn, row.day) <= pairDays + nearDays,
			));
	const given = (parts ?? []).map((part) => parseAmount(part.amount) ?? 0);
	const left = Math.abs(line.cents) - total(given);
	const change = (id: number, value: Partial<Part>) =>
		setParts(
			parts?.map((part) => (part.id === id ? { ...part, ...value } : part)),
		);
	async function submit(event: FormEvent<HTMLFormElement>) {
		event.preventDefault();
		const fields = new FormData(event.currentTarget);
		const base = {
			action: "record" as const,
			transactionId: line.id,
			memo: text(fields, "memo") || undefined,
			separate: fields.has("separate") || undefined,
		};
		const wording = text(fields, "wording");
		const automatic = text(fields, "mode") === "automatic";
		const account = accounts.find((row) => row.id === target);
		const done = await save(
			parts
				? {
						...base,
						fundId: parts[0].fundId,
						entry: {
							kind: "split",
							parts: parts.map((part, index) => ({
								accountId: part.accountId,
								fundId: part.fundId,
								cents: given[index],
							})),
						},
					}
				: other
					? {
							...base,
							fundId: own,
							entry: {
								kind: "transfer",
								bankId: other.id,
								fundId: text(fields, "otherFund"),
								transactionId: text(fields, "pair") || undefined,
							},
						}
					: {
							...base,
							fundId: own,
							entry: {
								kind:
									known?.as === "fee" && account?.kind === "expense"
										? "fee"
										: known?.as === "interest" && account?.kind === "income"
											? "interest"
											: "other",
								accountId: target,
							},
						},
			"Recorded.",
		);
		if (done && rule && !parts && !other && wording)
			await save(
				{
					action: "rule",
					bankId: fields.has("everywhere") ? null : bank.id,
					wording,
					direction: out ? "out" : "in",
					accountId: target,
					fundId: own,
					automatic,
				},
				automatic
					? "Recorded. Lines with this text are recorded by themselves from now on."
					: "Recorded. New lines with this text get the same suggestion.",
			);
	}
	return (
		<Block title="Record a new entry">
			<form className="space-y-3" onSubmit={submit}>
				{parts ? (
					<>
						<ul className="space-y-2">
							{parts.map((part, index) => (
								<li
									key={part.id}
									className="grid grid-cols-[minmax(0,1fr)_6rem_auto] items-end gap-2"
								>
									<div className="min-w-0 space-y-1">
										<select
											aria-label={`Account of part ${index + 1}`}
											required
											className={input}
											value={part.accountId}
											onChange={(event) =>
												change(part.id, { accountId: event.target.value })
											}
										>
											<option value="" disabled>
												Choose account
											</option>
											<AccountOptions accounts={accounts} />
										</select>
										<FundChoice
											setup={setup}
											label=""
											value={part.fundId}
											onChange={(fundId) => change(part.id, { fundId })}
										/>
									</div>
									<input
										aria-label={`Amount of part ${index + 1}`}
										inputMode="decimal"
										required
										className={`${input} text-right tabular-nums`}
										value={part.amount}
										onChange={(event) =>
											change(part.id, { amount: event.target.value })
										}
									/>
									<button
										type="button"
										className="icon-button"
										aria-label={`Remove part ${index + 1}`}
										disabled={parts.length < 3}
										onClick={() =>
											setParts(parts.filter((row) => row.id !== part.id))
										}
									>
										×
									</button>
								</li>
							))}
						</ul>
						<div className="flex flex-wrap items-center gap-3">
							<button
								type="button"
								className="underline"
								onClick={() =>
									setParts([
										...parts,
										{
											id: Math.max(...parts.map((row) => row.id)) + 1,
											accountId: "",
											fundId: own,
											amount: left > 0 ? (left / 100).toFixed(2) : "",
										},
									])
								}
							>
								Add a part
							</button>
							<button
								type="button"
								className="underline"
								onClick={() => setParts(undefined)}
							>
								One account
							</button>
							<span
								className={`ml-auto tabular-nums ${left ? "text-destructive" : ""}`}
							>
								Left {dollars(left)}
							</span>
						</div>
					</>
				) : (
					<>
						<div className="grid gap-3 sm:grid-cols-2">
							<label className="min-w-0 sm:col-span-2">
								{out ? "Paid for" : "Received for"}
								<select
									required
									className={input}
									value={target}
									onChange={(event) => setTarget(event.target.value)}
								>
									<option value="" disabled>
										Choose account
									</option>
									{others.length > 0 && (
										<optgroup label={out ? "Transfer to" : "Transfer from"}>
											{others.map((row) => (
												<option key={row.id} value={`bank/${row.id}`}>
													{row.code} · {row.name}
												</option>
											))}
										</optgroup>
									)}
									<AccountOptions accounts={accounts} />
								</select>
							</label>
							<FundChoice
								setup={setup}
								value={own}
								onChange={setOwn}
								label={other ? `Fund in ${bank.name}` : "Fund"}
							/>
							{other && (
								<>
									<FundChoice
										key={other.id}
										setup={setup}
										name="otherFund"
										value={fund(other.accountId)}
										label={`Fund in ${other.name}`}
									/>
									<label className="min-w-0" key={`${other.id}/pair`}>
										Its line at the bank
										<select
											name="pair"
											className={input}
											defaultValue={pairs[0]?.id ?? ""}
										>
											<option value="">Not there yet</option>
											{pairs.map((row) => (
												<option key={row.id} value={row.id}>
													{row.occurredOn} · {row.description}
												</option>
											))}
										</select>
									</label>
								</>
							)}
						</div>
						{!other && (
							<button
								type="button"
								className="underline"
								onClick={() =>
									setParts([
										{ id: 1, accountId: target, fundId: own, amount: "" },
										{ id: 2, accountId: "", fundId: own, amount: "" },
									])
								}
							>
								Split between several accounts
							</button>
						)}
					</>
				)}
				<label className="block">
					Note
					<input name="memo" className={input} maxLength={160} />
				</label>
				{!parts && !other && (
					<div className="space-y-2">
						<label className="flex items-center gap-2">
							<input
								type="checkbox"
								checked={rule}
								onChange={(event) => setRule(event.target.checked)}
							/>
							Do this from now on
							<Hint>
								Lines with this text are recorded to the same account and fund
								when they arrive, unless an unmatched entry could explain them.
								Each can be undone. Choose “Only suggest” to press Record
								yourself.
							</Hint>
						</label>
						{rule && (
							<>
								<RuleMode name="mode" defaultValue="automatic" />
								<label className="block">
									Lines with this text
									<input
										name="wording"
										required
										minLength={3}
										maxLength={200}
										className={input}
										defaultValue={wordingOf(line.description)}
									/>
								</label>
								{others.length > 0 && (
									<label className="flex items-center gap-2">
										<input type="checkbox" name="everywhere" />
										In every bank account
									</label>
								)}
							</>
						)}
					</div>
				)}
				{!recorded && near && Math.abs(near.cents) >= Math.abs(line.cents) && (
					<p role="note" className="border-l-4 border-destructive px-3 py-1">
						{near.count === 1
							? "1 entry near this date is not matched yet. It comes"
							: `${near.count} entries near this date are not matched yet. They come`}{" "}
						to {dollars(near.cents)}. If this line is part of that, match it
						instead. A new entry would count the money twice.
					</p>
				)}
				{recorded && (
					<label className="flex items-start gap-2">
						<input type="checkbox" name="separate" className="mt-1" required />
						<span>
							The books have an entry with this amount. This is something else.
						</span>
					</label>
				)}
				<button
					type="submit"
					className={primary}
					disabled={parts ? !!left || given.some((cents) => !cents) : !target}
				>
					Record {dollars(Math.abs(line.cents))} on {line.occurredOn}
				</button>
			</form>
		</Block>
	);
}

/** Not ours, or listed twice. It counts for nothing and can be put back. */
function Aside({ data, line, save }: Props) {
	const copies = data.transactions.filter(
		(row) =>
			row.bankId === line.bankId &&
			row.id !== line.id &&
			row.cents === line.cents &&
			isOpen(row) &&
			Math.abs(dayDistance(row.occurredOn, line.occurredOn)) <= 31,
	);
	return (
		<Block title="Set it aside">
			<form
				className="space-y-3"
				onSubmit={(event) => {
					event.preventDefault();
					const fields = new FormData(event.currentTarget);
					void save(
						{
							action: "dismiss",
							transactionIds: [line.id],
							reason: text(fields, "reason"),
							duplicateOf: text(fields, "copy") || undefined,
						},
						"Set aside.",
					);
				}}
			>
				{copies.length > 0 && (
					<label className="block">
						It is
						<select name="copy" className={input}>
							<option value="">not ours, or a mistake of the bank</option>
							{copies.map((row) => (
								<option key={row.id} value={row.id}>
									a copy of {row.occurredOn} · {row.description}
								</option>
							))}
						</select>
					</label>
				)}
				<label className="block">
					Reason
					<Hint>It counts for nothing and can be put back at any time.</Hint>
					<input name="reason" className={input} required maxLength={240} />
				</label>
				<button type="submit" className={button}>
					Set aside
				</button>
			</form>
		</Block>
	);
}
