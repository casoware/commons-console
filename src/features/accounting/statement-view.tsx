import { useRef, useState } from "react";
import { type Column, Listing } from "#/components/listing";
import { SectionGroup, SectionLink, SectionMore } from "#/components/section";
import type { BankLine } from "#/features/reports/model";
import { type Comparison, explain } from "./bank-balance";
import { FeedControls } from "./feed-view";
import type { Finance } from "./finance";
import type { FinanceProps } from "./finance-view";
import { formatAmount } from "./journal";
import { exceptionReasons } from "./simplefin";
import { sendStatement } from "./statement-file";
import {
	Amount,
	Decision,
	EnterLine,
	LineActions,
} from "./statement-line-view";
import {
	isMerged,
	isOpen,
	isUndecided,
	mappingColumns,
	mappingSchema,
	maxBytes,
	plainText,
	recordKinds,
	type StatementColumns,
	type StatementMapping,
	type StatementPreview,
} from "./statements";
import { button, input, list, primary } from "./style";

type Props = FinanceProps & { bank: Finance["banks"][number] };
type Row = Finance["transactions"][number];
const outcomes = {
	new: "new",
	existing: "already held",
	advanced: "now posted",
	review: "possible copies",
};
const filters = {
	todo: "Needs attention",
	pending: "Pending",
	matched: "Matched",
	aside: "Set aside",
	all: "All lines",
};
const keys = Object.keys(filters) as (keyof typeof filters)[];

const rowId = (row: Row) => row.id;
export function Statements(props: Props & { show?: string }) {
	const { data, bank, save } = props;
	const filter = keys.find((key) => key === props.show) ?? "todo";
	const [picked, setPicked] = useState<string[]>([]);
	const imports = data.imports.filter((row) => row.bankId === bank.id);
	const formats = new Map(imports.map((row) => [row.id, row.format]));
	const rows = data.transactions.filter((row) => row.bankId === bank.id);
	const explained = new Set([
		...data.matches.map((row) => row.transactionId),
		...data.payouts.map((row) => row.transactionId),
	]);
	const waiting = (row: Row) =>
		isUndecided(row) || (isOpen(row) && !explained.has(row.id));
	const groups = {
		todo: rows.filter(
			(row) => waiting(row) && (!row.pending || isUndecided(row)),
		),
		pending: rows.filter((row) => row.pending && isOpen(row)),
		matched: rows.filter((row) => explained.has(row.id)),
		aside: rows.filter((row) => isMerged(row) || row.resolution === "excluded"),
		all: rows,
	};
	const visible = groups[filter];
	const describe = (row: Row): BankLine => {
		const sources = new Set(
			data.observations
				.filter((item) => item.transactionId === row.id)
				.map((item) =>
					formats.get(item.importId) === "feed" ? "Bank feed" : "File",
				),
		);
		return {
			id: row.id,
			day: row.occurredOn,
			description: row.description,
			amount: row.cents,
			pending: row.pending,
			sources: sources.size ? [...sources] : ["Entered by hand"],
		};
	};
	const through = data.reconciled.find((r) => r.bankId === bank.id)?.through;
	const closed = (row: Row) => !!through && row.occurredOn <= through;
	// Lines that somebody may set aside, one or many at a time.
	const loose = (row: Row) =>
		data.access.correct && isOpen(row) && !explained.has(row.id);
	const chosen = visible.filter((row) => loose(row) && picked.includes(row.id));
	const sourceOf = (row: Row) => describe(row).sources?.join(", ") ?? "";
	const stateOf = (row: Row) => {
		const match = data.matches.find((item) => item.transactionId === row.id);
		if (match)
			return match.recorded
				? `Recorded as ${recordKinds[match.recorded].toLowerCase()}`
				: "Matched";
		if (isUndecided(row)) return "Possible copy";
		if (isMerged(row)) return "Copy";
		if (row.resolution === "excluded") return "Not counted";
		if (explained.has(row.id)) return "Payout";
		return row.pending ? "Pending" : "To match";
	};
	const live = useRef({ stateOf, sourceOf });
	live.current = { stateOf, sourceOf };
	const [columns] = useState((): Column<Row>[] => [
		{ title: "Date", value: (r) => r.occurredOn },
		{ title: "Description", value: (r) => r.description, opens: true },
		{ title: "State", value: (r) => live.current.stateOf(r), wide: true },
		{ title: "Source", value: (r) => live.current.sourceOf(r), wide: true },
		{
			title: "Amount",
			value: (r) => r.cents,
			show: (r) => formatAmount(r.cents),
			amount: true,
		},
	]);
	return (
		<>
			<SectionMore>
				<SectionGroup title="Bank lines">
					{keys.map((key) => (
						<SectionLink
							key={key}
							to="/app/accounting"
							search={{ section: "statements", show: key }}
							current={filter === key}
							count={groups[key].length}
							countLabel="lines"
						>
							{filters[key]}
						</SectionLink>
					))}
				</SectionGroup>
			</SectionMore>
			{data.balances[bank.id] && (
				<BankBalance comparison={data.balances[bank.id]} />
			)}
			<Exceptions
				rows={data.exceptions.filter((row) => row.bankId === bank.id)}
				save={save}
			/>
			<h2
				className="font-semibold"
				title="A bank line never posts by itself. Match it to the register, record it or set it aside."
			>
				{filters[filter]} · {visible.length}
			</h2>
			{chosen.length > 0 && (
				<div className="max-w-xl space-y-1">
					<p role="status">{chosen.length} chosen</p>
					<Aside ids={chosen.map(rowId)} save={save} />
				</div>
			)}
			<Listing
				key={filter}
				label="Bank lines"
				rows={visible}
				columns={columns}
				id={rowId}
				empty={filter === "todo" ? "Nothing is waiting." : "No lines."}
				pick={
					visible.some(loose)
						? {
								ids: picked,
								change: setPicked,
								can: loose,
								name: (row) => `${row.occurredOn} ${row.description}`,
							}
						: undefined
				}
				detail={(row) => {
					const line = describe(row);
					const other = rows.find((item) => item.id === row.candidateId);
					const match = data.matches.find(
						(item) => item.transactionId === row.id,
					);
					return (
						<div className="space-y-2" key={row.id}>
							{isUndecided(row) && data.access.correct ? (
								<Decision
									line={line}
									other={other && describe(other)}
									save={save}
								/>
							) : (
								<Amount day={row.occurredOn} amount={row.cents}>
									{row.description}
								</Amount>
							)}
							<p className="text-muted-foreground">
								{row.pending
									? row.resolution
										? "Was pending"
										: "Pending, not counted until the bank posts it"
									: "Posted"}{" "}
								· {line.sources?.join(", ")}
								{match &&
									` · ${match.recorded ? `Recorded as ${recordKinds[match.recorded].toLowerCase()}` : "Matched"}`}
								{isMerged(row) &&
									other &&
									` · Copy of ${other.occurredOn} ${other.description}`}
								{row.resolution === "excluded" && " · Not counted"}
								{row.reason && ` · ${row.reason}`}
							</p>
							{data.access.correct &&
								!row.pending &&
								isOpen(row) &&
								!explained.has(row.id) &&
								(closed(row) ? (
									<>
										<p>
											This account is reconciled through {through}. Set the line
											aside, or reopen that reconciliation.
										</p>
										<Aside ids={[row.id]} save={save} />
									</>
								) : (
									<LineActions
										setup={props.setup}
										finance={data}
										bankId={bank.id}
										line={line}
										options={data.book[bank.id] ?? []}
										save={save}
									/>
								))}
							{data.access.correct && row.pending && isOpen(row) && (
								<details>
									<summary className="cursor-pointer underline">
										Set aside
									</summary>
									<Aside ids={[row.id]} save={save} />
								</details>
							)}
							{data.access.correct && (
								<div className="flex flex-wrap gap-2">
									{match && !closed(row) && (
										<button
											type="button"
											className={button}
											onClick={() =>
												save({ action: "unmatch", transactionId: row.id })
											}
										>
											{match.recorded ? "Reverse the entry" : "Undo match"}
										</button>
									)}
									{(row.resolution === "duplicate" ||
										row.resolution === "excluded") &&
										!closed(row) && (
											<button
												type="button"
												className={button}
												onClick={() =>
													save({ action: "restore", transactionId: row.id })
												}
											>
												{row.resolution === "duplicate"
													? "Split into two lines"
													: "Count it again"}
											</button>
										)}
								</div>
							)}
						</div>
					);
				}}
			/>
			{data.access.correct && (
				<>
					<h2 className="font-semibold">Add lines</h2>
					<FeedControls {...props} />
					<Uploader {...props} />
					<EnterLine bankId={bank.id} save={save} />
				</>
			)}
			<h2 className="font-semibold">Source history</h2>
			{imports.length === 0 ? (
				<p>No statements yet.</p>
			) : (
				<ul className={list}>
					{imports.map((receipt) => {
						const source = data.observations.filter(
							(row) => row.importId === receipt.id,
						);
						const ids = new Set(source.map((row) => row.transactionId));
						// Lines nothing else lists and nobody has used.
						const only = rows.filter(
							(row) =>
								ids.has(row.id) &&
								waiting(row) &&
								!data.observations.some(
									(item) =>
										item.transactionId === row.id &&
										item.importId !== receipt.id,
								),
						);
						return (
							<li className="space-y-1 p-3" key={receipt.id}>
								<div className="flex flex-wrap justify-between gap-2">
									<strong>
										{receipt.createdAt.toISOString().slice(0, 10)} ·{" "}
										{receipt.format === "feed"
											? "Bank feed"
											: receipt.format.toUpperCase()}
									</strong>
									<span className="tabular-nums">
										{`${receipt.rowCount} rows · ${formatAmount(receipt.totalCents)}`}
									</span>
								</div>
								{source.length > 0 && (
									<p>
										{(Object.keys(outcomes) as (keyof typeof outcomes)[])
											.map((key) => ({
												key,
												count: source.filter((row) => row.outcome === key)
													.length,
											}))
											.filter(({ count }) => count)
											.map(({ key, count }) => `${count} ${outcomes[key]}`)
											.join(" · ")}
									</p>
								)}
								{receipt.mapping && (
									<details>
										<summary className="cursor-pointer underline">
											Applied columns
										</summary>
										<dl>
											{Object.entries(mappingColumns).map(([key, label]) => {
												const name =
													receipt.mapping?.[key as keyof StatementMapping];
												return (
													name && (
														<div className="flex flex-wrap gap-2" key={key}>
															<dt>{label}</dt>
															<dd>{name}</dd>
														</div>
													)
												);
											})}
										</dl>
									</details>
								)}
								{data.access.correct &&
									receipt.format !== "feed" &&
									only.length > 0 && (
										<details>
											<summary className="cursor-pointer underline">
												Wrong file? Set aside its {only.length} unused lines
											</summary>
											<Aside ids={only.map((row) => row.id)} save={save} />
										</details>
									)}
								{data.access.export && receipt.format !== "feed" && (
									<a
										href={`/api/statements?id=${receipt.id}`}
										className="underline"
									>
										Download original
									</a>
								)}
							</li>
						);
					})}
				</ul>
			)}
		</>
	);
}

/** What a source listed and a register cannot hold, until somebody looked. */
function Exceptions({
	rows,
	save,
}: {
	rows: Finance["exceptions"];
	save: Props["save"];
}) {
	if (!rows.length) return null;
	return (
		<section className="space-y-2">
			<h2 className="font-semibold">
				Lines that could not be imported · {rows.length}
			</h2>
			<p>
				They count for nothing. If one moved money, add it by hand as a bank
				line.
			</p>
			<ul className={list}>
				{rows.map((row) => (
					<li key={row.id} className="space-y-2 p-3">
						<div className="grid grid-cols-[minmax(0,1fr)_auto] gap-3">
							<span className="[overflow-wrap:anywhere]">
								<span className="tabular-nums">
									{row.occurredOn ?? "No date"}
								</span>{" "}
								· {row.description || "No description"}
							</span>
							<strong className="text-right tabular-nums [overflow-wrap:anywhere]">
								{row.amount || "No amount"}
							</strong>
						</div>
						<p className="text-muted-foreground">
							{exceptionReasons[row.reason]}
						</p>
						<button
							type="button"
							className={button}
							onClick={() => save({ action: "review", exceptionId: row.id })}
						>
							Mark as reviewed
						</button>
					</li>
				))}
			</ul>
		</section>
	);
}

/** What the bank reports, next to the register. It changes nothing. */
function BankBalance({ comparison }: { comparison: Comparison }) {
	const { day, bank, register, since, notInRegister, notAtBank, pending } =
		comparison;
	const result = explain(comparison);
	const rows: [string, number, boolean?][] = [
		[`Bank’s balance on ${day}`, bank],
		...(register === null
			? []
			: [["Register on the same day", register] as [string, number]]),
		...(result
			? [["Difference", result.difference, true] as [string, number, boolean]]
			: []),
		...(result?.difference
			? ([
					[
						`Bank lines without a match · ${notInRegister.count}`,
						notInRegister.cents,
					],
					[
						`Register entries without a match${since ? ` since ${since}` : ""} · ${notAtBank.count}`,
						-notAtBank.cents,
					],
					...(result.pendingCounted
						? [
								[
									`Pending lines the bank already counts · ${pending.count}`,
									pending.cents,
								],
							]
						: []),
					["Left to explain", result.rest, true],
				] as [string, number, boolean?][])
			: []),
	];
	return (
		<section className="surface space-y-2">
			<h2 className="font-semibold">
				{!result
					? "Bank balance"
					: !result.difference
						? "The register agrees with the bank"
						: result.rest
							? "The register differs from the bank"
							: "The register differs from the bank, and the unmatched lines explain it"}
			</h2>
			<dl className="max-w-xl space-y-1">
				{rows.map(([label, amount, total]) => (
					<div
						key={label}
						className={`grid grid-cols-[minmax(0,1fr)_auto] gap-3 ${total ? "border-t pt-1 font-semibold" : ""} ${total && amount ? "text-destructive" : ""}`}
					>
						<dt>{label}</dt>
						<dd className="text-right tabular-nums">{formatAmount(amount)}</dd>
					</div>
				))}
			</dl>
			{register === null && (
				<p>
					This register has no opening balance, so the two cannot be compared.
				</p>
			)}
			{!!result?.rest && comparison.undecided > 0 && (
				<p>Possible copies still to decide: {comparison.undecided}</p>
			)}
			{!result?.pendingCounted && pending.count > 0 && (
				<p className="text-muted-foreground">
					Pending at the bank, in neither figure: {pending.count} ·{" "}
					<span className="whitespace-nowrap">
						{formatAmount(pending.cents)}
					</span>
				</p>
			)}
		</section>
	);
}

function Aside({ ids, save }: { ids: string[]; save: Props["save"] }) {
	return (
		<form
			className="flex flex-wrap items-end gap-3"
			onSubmit={(event) => {
				event.preventDefault();
				void save({
					action: "dismiss",
					transactionIds: ids,
					reason: String(new FormData(event.currentTarget).get("reason") ?? ""),
				});
			}}
		>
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

type Draft = Partial<StatementMapping>;
function Uploader({ bank, data, refresh }: Props) {
	const [format, setFormat] = useState<"csv" | "ofx">("csv");
	const [file, setFile] = useState<File>();
	const [found, setFound] = useState<StatementColumns>();
	const [mapping, setMapping] = useState<Draft>({});
	const [preview, setPreview] = useState<StatementPreview>();
	const [error, setError] = useState("");
	const [status, setStatus] = useState("");
	const [busy, setBusy] = useState(false);
	const form = useRef<HTMLFormElement>(null);
	// Only the answer to the latest choice may change the screen.
	const latest = useRef(0);
	const profiles = data.imports.filter(
		(row) => row.bankId === bank.id && row.mapping,
	);
	const usable = (columns: string[]) => {
		const names = columns.map(plainText);
		return profiles.filter((row) =>
			Object.entries(row.mapping ?? {}).every(
				([key, name]) => key === "order" || names.includes(plainText(name)),
			),
		);
	};
	const clear = () => {
		latest.current += 1;
		setPreview(undefined);
		setError("");
		setStatus("");
	};
	async function work(job: (current: () => boolean) => Promise<void>) {
		clear();
		const ticket = latest.current;
		const current = () => latest.current === ticket;
		try {
			await job(current);
		} catch (reason) {
			if (current())
				setError(
					reason instanceof Error
						? reason.message
						: "Could not read this statement.",
				);
		}
	}
	async function read(
		source: File,
		kind: typeof format,
		draft: Draft,
		current: () => boolean,
	) {
		const parsed = mappingSchema.safeParse(draft);
		if (kind === "csv" && !parsed.success) return;
		const result = await sendStatement<StatementPreview>(source, {
			bankId: bank.id,
			format: kind,
			mapping: kind === "csv" ? parsed.data : undefined,
		});
		if (current()) setPreview(result);
	}
	const choose = (source: File | undefined, kind: typeof format) => {
		setFile(source);
		setFound(undefined);
		setMapping({});
		if (!source) return clear();
		void work(async (current) => {
			if (!source.size || source.size > maxBytes)
				throw new Error("Select a file of at most 2 MB.");
			if (kind === "ofx") return read(source, kind, {}, current);
			const columns = await sendStatement<StatementColumns>(source, {
				bankId: bank.id,
				format: "csv",
				inspect: true,
			});
			if (!current()) return;
			const draft = usable(columns.columns)[0]?.mapping ?? columns.guess;
			setFound(columns);
			setMapping(draft);
			await read(source, kind, draft, current);
		});
	};
	const change = (draft: Draft) => {
		setMapping(draft);
		if (file) void work((current) => read(file, format, draft, current));
	};
	async function confirm() {
		if (!file || !preview) return;
		const parsed = mappingSchema.safeParse(mapping);
		const { confirmation } = preview;
		setBusy(true);
		await work(async () => {
			const result = await sendStatement<{ replayed: boolean }>(file, {
				bankId: bank.id,
				format,
				mapping: format === "csv" ? parsed.data : undefined,
				confirmation,
			});
			form.current?.reset();
			setFile(undefined);
			setFound(undefined);
			setMapping({});
			setStatus(
				result.replayed
					? "This statement was already imported."
					: "Imported for review.",
			);
			await refresh();
		});
		setBusy(false);
	}
	const signed =
		mapping.amount !== undefined || !(mapping.debit || mapping.credit);
	const columnKeys = (
		Object.keys(mappingColumns) as (keyof typeof mappingColumns)[]
	).filter((key) =>
		signed ? key !== "debit" && key !== "credit" : key !== "amount",
	);
	const ready = mappingSchema.safeParse(mapping).success;
	return (
		<form
			ref={form}
			onSubmit={(event) => {
				event.preventDefault();
				void confirm();
			}}
			className="surface"
		>
			<fieldset disabled={busy} className="min-w-0 space-y-3">
				<div className="grid gap-3 sm:grid-cols-2">
					<label>
						Format
						<select
							value={format}
							onChange={(event) => {
								const kind = event.target.value === "ofx" ? "ofx" : "csv";
								setFormat(kind);
								form.current?.reset();
								choose(undefined, kind);
							}}
							className={input}
						>
							<option value="csv">CSV</option>
							<option value="ofx">OFX or QFX</option>
						</select>
					</label>
					<label>
						Statement file
						<input
							type="file"
							className={input}
							accept={format === "csv" ? ".csv" : ".ofx,.qfx"}
							required
							onChange={(event) => choose(event.target.files?.[0], format)}
						/>
					</label>
				</div>
				{format === "csv" && found && (
					<>
						{usable(found.columns).length > 0 && (
							<label className="block max-w-sm">
								Start from
								<select
									className={input}
									onChange={(event) =>
										change(
											profiles.find((row) => row.id === event.target.value)
												?.mapping ?? found.guess,
										)
									}
								>
									{usable(found.columns).map((row) => (
										<option key={row.id} value={row.id}>
											Columns used on {row.createdAt.toISOString().slice(0, 10)}
										</option>
									))}
									<option value="">Suggested columns</option>
								</select>
							</label>
						)}
						<div className="overflow-x-auto rounded-lg border">
							<table className="w-full text-left text-sm">
								<caption className="p-2 text-left">
									First rows as written
								</caption>
								<thead>
									<tr className="border-t">
										{found.columns.map((name, position) => (
											<th
												scope="col"
												className="whitespace-nowrap p-2"
												// biome-ignore lint/suspicious/noArrayIndexKey: A file may repeat a column name.
												key={position}
											>
												{name}
											</th>
										))}
									</tr>
								</thead>
								<tbody>
									{found.sample.map((row, index) => (
										<tr
											className="border-t"
											// biome-ignore lint/suspicious/noArrayIndexKey: The sample never changes order.
											key={index}
										>
											{row.map((cell, position) => (
												<td
													className="whitespace-nowrap p-2"
													// biome-ignore lint/suspicious/noArrayIndexKey: The sample never changes order.
													key={position}
												>
													{cell}
												</td>
											))}
										</tr>
									))}
								</tbody>
							</table>
						</div>
						<div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
							<label>
								Amounts
								<select
									className={input}
									value={signed ? "one" : "two"}
									onChange={(event) => {
										const { amount, debit, credit, ...rest } = mapping;
										change(
											event.target.value === "one"
												? { ...rest, amount: found.guess.amount ?? "" }
												: {
														...rest,
														debit: found.guess.debit ?? debit ?? "",
														credit: found.guess.credit ?? credit ?? "",
													},
										);
									}}
								>
									<option value="one">One signed column</option>
									<option value="two">Separate out and in columns</option>
								</select>
							</label>
							{columnKeys.map((key) => {
								const needed = [
									"date",
									"description",
									"amount",
									"debit",
									"credit",
								].includes(key);
								return (
									<label key={key}>
										{mappingColumns[key]}
										<select
											className={input}
											required={needed}
											value={
												found.columns.find(
													(name) =>
														plainText(name) === plainText(mapping[key] ?? ""),
												) ?? ""
											}
											onChange={(event) =>
												change({
													...mapping,
													[key]:
														event.target.value || (needed ? "" : undefined),
												})
											}
										>
											<option value="">
												{needed ? "Choose column" : "Not in this file"}
											</option>
											{found.columns.map((name) => (
												<option key={name}>{name}</option>
											))}
										</select>
									</label>
								);
							})}
							<label>
								Dates are written
								<select
									className={input}
									value={mapping.order ?? "mdy"}
									onChange={(event) =>
										change({
											...mapping,
											order: event.target.value as StatementMapping["order"],
										})
									}
								>
									<option value="mdy">Month first, 3/31/2025</option>
									<option value="dmy">Day first, 31/3/2025</option>
									<option value="iso">Year first, 2025-03-31</option>
								</select>
							</label>
						</div>
						{!ready && <p>Choose the date, description and amount columns.</p>}
					</>
				)}
				{preview && (
					<>
						<p className="font-semibold tabular-nums">
							{preview.bankSuffix && `Account ending ${preview.bankSuffix} · `}
							{preview.lines.length}{" "}
							{preview.lines.length === 1 ? "row" : "rows"} · Net{" "}
							{formatAmount(preview.totalCents)}
						</p>
						{preview.aside.length > 0 && (
							<p>
								{preview.aside.length === 1
									? "1 line of $0.00 is"
									: `${preview.aside.length} lines of $0.00 are`}{" "}
								set aside as a bank memo, because no money moved.
							</p>
						)}
						{!preview.lines.length && !preview.aside.length && (
							<p>
								This file lists no transactions. You can keep it as the document
								for a quiet month.
							</p>
						)}
						<ul className={`${list} max-h-80 overflow-auto`}>
							{preview.lines.map((row) => (
								<li className="p-2" key={row.rowNumber}>
									<Amount day={row.occurredOn} amount={row.cents}>
										{row.description}
										{row.externalId && ` · ${row.externalId}`}
										{row.pending && " · Pending"}
									</Amount>
								</li>
							))}
						</ul>
					</>
				)}
				{error && <p role="alert">{error}</p>}
				<p role="status" className="empty:hidden">
					{busy ? "Working…" : status}
				</p>
				<button type="submit" className={primary} disabled={!preview}>
					Import statement
				</button>
			</fieldset>
		</form>
	);
}
