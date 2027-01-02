import { useRef, useState } from "react";
import { Hint } from "#/components/hint";
import type { Finance } from "./finance";
import { formatAmount } from "./journal";
import { Figures, useReread } from "./parts";
import { sendStatement } from "./statement-file";
import {
	type Fillable,
	fillable,
	mappingColumns,
	mappingSchema,
	maxBytes,
	plainText,
	rememberedMapping,
	type StatementColumns,
	type StatementMapping,
	type StatementPreview,
	usedTwice,
} from "./statements";
import { button, input, list, primary } from "./style";

type Draft = Partial<StatementMapping>;
const outcomes = {
	existing: "Here already",
	advanced: "Posts a pending line",
	review: "Possible copy",
	new: "",
} as const;
/** Adds the lines of a file that a bank offers for download. */
export function ImportLines({
	bankId,
	imports,
	close,
}: {
	bankId: string;
	imports: Finance["imports"];
	close: () => void;
}) {
	const reread = useReread();
	const [format, setFormat] = useState<"csv" | "ofx">("csv");
	const [file, setFile] = useState<File>();
	const [found, setFound] = useState<StatementColumns>();
	const [mapping, setMapping] = useState<Draft>({});
	const [preview, setPreview] = useState<StatementPreview>();
	const [fill, setFill] = useState(true);
	const [error, setError] = useState("");
	const [status, setStatus] = useState("");
	const [busy, setBusy] = useState(false);
	const form = useRef<HTMLFormElement>(null);
	// Only the answer to the latest choice may change the screen.
	const latest = useRef(0);
	const profiles = imports.filter(
		(row) => row.bankId === bankId && row.mapping,
	);
	// The columns of earlier files that this one has too, the latest first.
	const remembered = (columns: StatementColumns) =>
		profiles.flatMap(({ id, importedOn, mapping }) => {
			const draft = mapping && rememberedMapping(mapping, columns);
			return draft ? [{ id, importedOn, draft }] : [];
		});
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
		if (kind === "csv" && (!parsed.success || usedTwice(draft))) return;
		const result = await sendStatement<StatementPreview>(source, {
			bankId: bankId,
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
				bankId: bankId,
				format: "csv",
				inspect: true,
			});
			if (!current()) return;
			const draft = remembered(columns)[0]?.draft ?? columns.guess;
			setFound(columns);
			setMapping(draft);
			await read(source, kind, draft, current);
		});
	};
	const change = (draft: Draft) => {
		setMapping(draft);
		if (file) void work((current) => read(file, format, draft, current));
	};
	const check = preview?.check;
	const missing = check?.missing.lines ?? 0;
	const fills = fill && missing > 0;
	const lines = (n: number) => `${n} ${n === 1 ? "line" : "lines"}`;
	async function confirm() {
		if (!file || !preview) return;
		const parsed = mappingSchema.safeParse(mapping);
		const { confirmation } = preview;
		setBusy(true);
		await work(async () => {
			const result = await sendStatement<{ replayed: boolean }>(file, {
				bankId: bankId,
				format,
				mapping: format === "csv" ? parsed.data : undefined,
				confirmation,
				fill: fills || undefined,
			});
			form.current?.reset();
			setFile(undefined);
			setFound(undefined);
			setMapping({});
			setStatus(
				result.replayed
					? `The lines of this file are here already.${fills ? ` Filled in ${lines(missing)}.` : ""}`
					: `Added. The lines are under Bank.${fills ? ` Filled in ${lines(missing)} that ${missing === 1 ? "was" : "were"} here.` : ""}`,
			);
			await reread();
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
	const count = (outcome: keyof typeof outcomes) =>
		Object.values(preview?.check.outcomes ?? {}).filter(
			(one) => one === outcome,
		).length;
	const ready = mappingSchema.safeParse(mapping).success;
	const twice = usedTwice(mapping);
	return (
		<form
			ref={form}
			onSubmit={(event) => {
				event.preventDefault();
				void confirm();
			}}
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
						File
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
						{remembered(found).length > 0 && (
							<label className="block max-w-sm">
								Start from
								<select
									className={input}
									onChange={(event) =>
										change(
											remembered(found).find(
												(row) => row.id === event.target.value,
											)?.draft ?? found.guess,
										)
									}
								>
									{remembered(found).map((row) => (
										<option key={row.id} value={row.id}>
											Columns used on {row.importedOn}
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
							{found.dates.length > 1 && (
								<label className="sm:col-span-2">
									Day of a line
									<Hint>
										A statement counts by the day the bank posted a line. Take
										the other day only if it fits the lines that are here
										better.
									</Hint>
									<select
										className={input}
										value={
											found.dates.find(
												(name) =>
													plainText(name) === plainText(mapping.date ?? ""),
											) ?? ""
										}
										onChange={(event) =>
											change({ ...mapping, date: event.target.value })
										}
									>
										{found.dates.map((name) => {
											const fits = preview?.check.pairs.find(
												(row) => row.column === name,
											)?.rows;
											return (
												<option key={name} value={name}>
													{name}
													{fits !== undefined &&
														` · ${fits} of ${preview?.lines.length} fit lines that are here`}
												</option>
											);
										})}
									</select>
								</label>
							)}
							{columnKeys.map((key) => {
								if (key === "date" && found.dates.length > 1) return null;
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
						{twice ? (
							<p role="alert">{twice}</p>
						) : (
							!ready && <p>Choose the date, description and amount columns.</p>
						)}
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
						<Figures
							items={[
								{ label: "New", value: count("new") },
								{
									label: "Here already",
									value: count("existing"),
									hint: "From the feed or an earlier file. They are not added again.",
								},
								count("advanced") > 0 && {
									label: "Post a pending line",
									value: count("advanced"),
								},
								{
									label: "Possible copies",
									value: count("review"),
									hint: "They are added, and wait under Bank until you say whether they are the same line.",
								},
							]}
						/>
						{preview.check.refusal ? (
							<p role="alert">{preview.check.refusal}</p>
						) : (
							preview.check.before && (
								<p>
									This file was added before.
									{!missing && !check?.gains && " There is nothing to add."}
								</p>
							)
						)}
						{missing > 0 && !preview.check.refusal && (
							<label className="flex items-start gap-2">
								<input
									type="checkbox"
									className="mt-1"
									checked={fill}
									onChange={(event) => setFill(event.target.checked)}
								/>
								<span>
									Fill in what {lines(missing)} here already{" "}
									{missing === 1 ? "lacks" : "lack"}:{" "}
									{(Object.keys(fillable) as Fillable[])
										.flatMap((key) => {
											const n = preview.check.missing[key];
											return n
												? `${n} ${fillable[key]}${n === 1 ? "" : "s"}`
												: [];
										})
										.join(", ")}
									.
									<Hint>
										Only empty fields are filled. The amount, the day, the
										wording and what a line is matched to stay as they are.
									</Hint>
								</span>
							</label>
						)}
						{preview.balance && (
							<p>
								{preview.balance.wrong
									? `${preview.balance.wrong} of ${preview.balance.rows} rows disagree with the running balance of the file. A row may be missing.`
									: `The amounts agree with the running balance of the file.${
											preview.balance.monthEnds.length
												? ` It gives the balance of ${preview.balance.monthEnds.length === 1 ? "1 month end" : `${preview.balance.monthEnds.length} month ends`}, which Reconcile offers.`
												: ""
										}`}
							</p>
						)}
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
									<div className="grid grid-cols-[minmax(0,1fr)_auto] gap-3">
										<span className="[overflow-wrap:anywhere]">
											<span className="tabular-nums">{row.occurredOn}</span> ·{" "}
											{row.description}
											{row.checkNumber &&
												!row.description.includes(row.checkNumber) &&
												` · Check ${row.checkNumber}`}
											{row.reference && ` · Ref. ${row.reference}`}
											{row.pending && " · Pending"}
											<span className="ml-2 text-xs text-muted-foreground">
												{outcomes[preview.check.outcomes[row.rowNumber]]}
											</span>
										</span>
										<span className="tabular-nums">
											{formatAmount(row.cents)}
										</span>
									</div>
								</li>
							))}
						</ul>
					</>
				)}
				{error && <p role="alert">{error}</p>}
				<p role="status" className="empty:hidden">
					{busy ? "Working…" : status}
				</p>
				<div className="flex justify-end gap-2">
					<button type="button" className={button} onClick={close}>
						Close
					</button>
					<button
						type="submit"
						className={primary}
						disabled={
							!check ||
							!!check.refusal ||
							(check.before && !fills && !check.gains)
						}
					>
						{!check?.before
							? "Add to review"
							: fills || !check.gains
								? `Fill in ${lines(missing)}`
								: "Keep its balances"}
					</button>
				</div>
			</fieldset>
		</form>
	);
}
