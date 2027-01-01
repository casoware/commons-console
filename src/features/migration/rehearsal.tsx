import { type ReactNode, useState } from "react";
import { formatAmount } from "../accounting/journal";
import { button, input, primary } from "../accounting/style";
import { card, dollars, grid, small, text } from "./fields";
import {
	type Created,
	categories,
	type Exception,
	type HistoryAction,
	type Options,
	type Outcome,
	type Result,
	type Totals,
} from "./history-model";

import { publicCounts } from "./public-model";

export type Act = (action: HistoryAction) => Promise<Result | null>;
const size = 20;
export const day = (value: Date | string) =>
	new Date(value).toLocaleString("en-US", {
		dateStyle: "medium",
		timeStyle: "short",
	});
const made: [keyof Created, string][] = [
	["homes", "Homes"],
	["people", "People"],
	["links", "Owners and residents"],
	["past", "Former owners"],
	["recipients", "Billing contacts"],
	["choices", "Contact preferences"],
	["vendors", "Vendors"],
	["accounts", "Accounts"],
	["invoices", "Invoices"],
	["credits", "Credits"],
	["payments", "Payments applied"],
	["entries", "Journal entries"],
	["parcels", "Parcels"],
	["assessments", "Assessments"],
	["transfers", "Transfers"],
	["instruments", "Recorded documents"],
	["filings", "Filings"],
];
const counted = (n: number, one: string, many = `${one}s`) =>
	`${n} ${n === 1 ? one : many}`;
const amount = (value = "0") => formatAmount(BigInt(value));

export function Summary({ totals: t }: { totals: Totals }) {
	return (
		<p className="tabular-nums">
			{[
				counted(t.rows, "row"),
				t.skipped ? `${t.skipped} left out` : "",
				t.lots ? counted(t.lots, "home") : "",
				t.people ? counted(t.people, "person", "people") : "",
				t.unowned ? `${counted(t.unowned, "home")} with no owner` : "",
				t.attachments ? counted(t.attachments, "supporting file") : "",
				BigInt(t.debits) ? `Posted ${amount(t.debits)}` : "",
				BigInt(t.inflow ?? 0) ? `Money in ${amount(t.inflow)}` : "",
				BigInt(t.outflow ?? 0) ? `Money out ${amount(t.outflow)}` : "",
				BigInt(t.fees ?? 0) ? `Processing fees ${amount(t.fees)}` : "",
				BigInt(t.applied ?? 0) ? `Applied to charges ${amount(t.applied)}` : "",
				BigInt(t.untied ?? 0)
					? `Not matched to the ledger ${amount(t.untied)}`
					: "",
				BigInt(t.archived ?? 0) ? `Payment history ${amount(t.archived)}` : "",
				...Object.entries(t.counts).flatMap(([kind, count]) =>
					Object.hasOwn(categories, kind)
						? [`${categories[kind as keyof typeof categories]} × ${count}`]
						: Object.hasOwn(publicCounts, kind)
							? [`${publicCounts[kind]} × ${count}`]
							: [],
				),
			]
				.filter(Boolean)
				.join(" · ")}
		</p>
	);
}

export function Undo({
	id,
	type,
	financial,
	act,
	done,
}: {
	id: string;
	type: Options["plan"]["type"];
	financial: boolean;
	act: Act;
	done?: () => void;
}) {
	return (
		<details>
			<summary className="cursor-pointer">Undo this batch</summary>
			<form
				className="mt-2 grid gap-2"
				onSubmit={async (event) => {
					event.preventDefault();
					const reason = text(new FormData(event.currentTarget), "reason");
					// Undoing answers nothing, and so does a refusal, which is shown.
					await act({ kind: "undo", id, reason });
					done?.();
				}}
			>
				<p>
					{type === "fees"
						? "The entry of each deposit gets its own reversal on the original date. The payments lose their fee and stay as they were."
						: financial
							? "Each posting gets its own reversal on the original date. The invoices are voided and stay on record."
							: type === "titles"
								? "The former owners come back. Sign-in access and automatic payments that ended do not: invite those people again."
								: "The records this batch added are removed."}{" "}
					Undo is refused if anything already depends on them.
				</p>
				<label>
					Reason
					<input className={input} name="reason" required maxLength={200} />
				</label>
				<button type="submit" className={`${button} justify-self-start`}>
					Undo batch
				</button>
			</form>
		</details>
	);
}

// The sheet was rehearsed again after its batch was applied.
function Applied({
	options,
	result,
	applied,
	act,
	done,
}: {
	options: Options;
	result: Result;
	applied: NonNullable<Result["applied"]>;
	act: Act;
	done: () => void;
}) {
	return (
		<section className={card} aria-label="Already applied">
			<h3 className="font-semibold">Already applied</h3>
			<p>
				This sheet was applied on {day(applied.at)}, and there is nothing left
				to apply. To import other rows, choose another sheet.
				{!applied.kept && " To import this one again, undo its batch first."}
			</p>
			<Summary totals={result.totals} />
			{applied.kept ? (
				<p>{applied.kept}</p>
			) : (
				result.id && (
					<Undo
						id={result.id}
						type={options.plan.type}
						financial={applied.financial}
						act={act}
						done={done}
					/>
				)
			)}
		</section>
	);
}

// What the batch would do, and the form that applies exactly that.
export function Rehearsal(props: Parameters<typeof Proposed>[0]) {
	const { applied } = props.result;
	return applied ? (
		<Applied {...props} applied={applied} />
	) : (
		<Proposed {...props} />
	);
}

function Proposed({
	options,
	result,
	act,
	adjust,
	decide,
	rows,
	done,
}: {
	options: Options;
	result: Result;
	act: Act;
	// Records let the operator leave a row out or split its amount.
	adjust?: (row: number, change: Exception | null) => void;
	// Public records have decisions of their own for each row.
	decide?: (row: Outcome) => ReactNode;
	// What the rows are, where they come from no file.
	rows?: string;
	done: () => void;
}) {
	const broken = result.rows.some((r) => r.issues.length);
	const [only, setOnly] = useState(broken);
	const [page, setPage] = useState(0);
	const [notice, setNotice] = useState("");
	const { totals, created, blockers, warnings } = result;
	const shown = result.rows.filter((r) => !(only && broken) || r.issues.length);
	const at = Math.min(page, Math.max(0, Math.ceil(shown.length / size) - 1));
	// A problem of one row is shown with that row.
	const general = blockers.filter((b) => !/^Row \d+: /.test(b));
	const exceptions = new Map(
		"rows" in options.plan &&
			["records", "fees", "accounts"].includes(options.plan.type)
			? (options.plan.rows ?? []).map((r) => [r.row, r])
			: [],
	);
	const homes = options.plan.type === "titles";
	const asked = [
		[
			"rows",
			rows ?? (homes ? "Homes you reviewed" : "Rows"),
			String(totals.rows),
		],
		...(totals.inflow || totals.outflow
			? [
					["inflow", "Money in (USD)", totals.inflow ?? "0"],
					["outflow", "Money out (USD)", totals.outflow ?? "0"],
					[
						"other",
						"Other amounts posted (USD)",
						String(
							BigInt(totals.debits) -
								BigInt(totals.inflow ?? 0) -
								BigInt(totals.outflow ?? 0) -
								BigInt(totals.fees ?? 0),
						),
					],
				]
			: options.plan.type === "fees"
				? []
				: [["debits", "Amount posted (USD)", totals.debits]]),
		["fees", "Processing fees (USD)", totals.fees ?? "0"],
		["archived", "Payment history (USD)", totals.archived ?? "0"],
		["attachments", "Supporting files", String(totals.attachments)],
	].filter(([, , value]) => value !== "0");
	return (
		<section className={card} aria-label="Rehearsal">
			<h3 className="font-semibold">Rehearsal</h3>
			<p>
				{blockers.length
					? "This batch cannot be applied yet. Nothing was saved."
					: "This is what the batch would do. Nothing was saved."}
			</p>
			<Summary totals={totals} />
			{general.length > 0 && (
				<ul className="list-disc pl-5 font-medium text-destructive">
					{general.slice(0, 50).map((issue) => (
						<li key={issue}>{issue}</li>
					))}
				</ul>
			)}
			{warnings.length > 0 && (
				<div className="border-l-4 border-l-warning pl-3">
					<h4 className="font-medium">Points to check</h4>
					<ul className="list-disc pl-5">
						{warnings.map((point) => (
							<li key={point}>{point}</li>
						))}
					</ul>
				</div>
			)}
			{created && (
				<dl className="flex flex-wrap gap-x-6 gap-y-2 tabular-nums">
					{made.flatMap(([field, label]) => {
						const value = created[field] ?? 0;
						const count = typeof value === "number" ? value : value.length;
						return count ? (
							<div key={field}>
								<dt className={small}>New: {label}</dt>
								<dd className="font-semibold">{count}</dd>
							</div>
						) : (
							[]
						);
					})}
				</dl>
			)}
			{result.postings.length > 0 && (
				<div className="overflow-x-auto">
					<table className="w-full tabular-nums">
						<caption className="text-left font-medium">Postings</caption>
						<thead>
							<tr className="border-b text-left">
								<th className="py-1 pr-3">Fund</th>
								<th className="py-1 pr-3">Account</th>
								<th className="py-1 pr-3 text-right">Debit</th>
								<th className="py-1 text-right">Credit</th>
							</tr>
						</thead>
						<tbody>
							{result.postings.map((p) => (
								<tr key={`${p.fund}-${p.account}`} className="border-b">
									<td className="py-1 pr-3">{p.fund}</td>
									<td className="py-1 pr-3">
										{p.account} {p.name}
									</td>
									<td className="py-1 pr-3 text-right">{amount(p.debit)}</td>
									<td className="py-1 text-right">{amount(p.credit)}</td>
								</tr>
							))}
						</tbody>
					</table>
				</div>
			)}
			<details open={broken}>
				<summary className="cursor-pointer font-medium">
					{homes ? "Every home" : "Every row"} · {result.rows.length}
				</summary>
				<div className="mt-2 grid gap-2">
					{broken && (
						<label>
							<input
								type="checkbox"
								checked={only}
								onChange={(e) => {
									setPage(0);
									setOnly(e.target.checked);
								}}
							/>{" "}
							Show only rows with a problem
						</label>
					)}
					<ul className="divide-y">
						{shown.slice(at * size, (at + 1) * size).map((r) => (
							<Row
								key={r.row}
								row={r}
								exception={exceptions.get(r.row)}
								split={options.plan.type === "records"}
								adjust={adjust}
								numbered={!homes}
							>
								{decide?.(r)}
							</Row>
						))}
					</ul>
					{shown.length > size && (
						<div className="flex flex-wrap items-center gap-3">
							<button
								type="button"
								className={button}
								disabled={!at}
								onClick={() => setPage(at - 1)}
							>
								Previous
							</button>
							<span className="tabular-nums">
								{at * size + 1}–{Math.min(shown.length, (at + 1) * size)} of{" "}
								{shown.length}
							</span>
							<button
								type="button"
								className={button}
								disabled={(at + 1) * size >= shown.length}
								onClick={() => setPage(at + 1)}
							>
								Next
							</button>
						</div>
					)}
				</div>
			</details>
			{!blockers.length && (
				<form
					className="grid gap-3"
					onSubmit={async (event) => {
						event.preventDefault();
						const d = new FormData(event.currentTarget);
						const wrong = asked.filter(([field, , value]) => {
							const entry = text(d, field);
							const typed =
								field !== "rows" && field !== "attachments"
									? dollars(entry)
									: /^\d+$/.test(entry)
										? BigInt(entry)
										: null;
							return typed === null || typed !== BigInt(value);
						});
						if (wrong.length)
							return setNotice(
								`Differs from the rehearsal: ${wrong.map(([, label]) => label).join(", ")}. Check the source before you apply.`,
							);
						setNotice("");
						const applied = await act({
							kind: "apply",
							options,
							confirmation: {
								snapshot: result.snapshot,
								rows: totals.rows,
								debits: totals.debits,
								archived: totals.archived ?? "0",
								attachments: totals.attachments,
								...(warnings.length ? { accepted: true } : {}),
							},
						});
						if (applied) done();
					}}
				>
					<h4 className="font-medium">
						{homes || rows
							? "Confirm these changes"
							: "Enter the totals of your source"}
					</h4>
					<div className={`${grid} lg:grid-cols-4`}>
						{asked.map(([field, label]) => (
							<label key={field}>
								{label}
								<input
									className={input}
									inputMode="decimal"
									required
									name={field}
								/>
							</label>
						))}
					</div>
					{warnings.length > 0 && (
						<label>
							<input type="checkbox" required name="accepted" /> I have read the
							points to check above and accept them
						</label>
					)}
					{notice && <p role="alert">{notice}</p>}
					<button type="submit" className={`${primary} justify-self-start`}>
						Apply batch
					</button>
				</form>
			)}
		</section>
	);
}

function Row({
	row: r,
	exception,
	split,
	adjust,
	numbered,
	children,
}: {
	row: Outcome;
	numbered: boolean;
	children?: ReactNode;
	exception?: Exception;
	split: boolean;
	adjust?: (row: number, change: Exception | null) => void;
}) {
	const [skip, setSkip] = useState(!split || !!r.issues.length);
	const [notice, setNotice] = useState("");
	return (
		<li className="grid gap-1 py-2">
			<p>
				{numbered && <span className={small}>Row {r.row}</span>} {r.label}
			</p>
			{r.outcome && <p>{r.outcome}</p>}
			{r.notes.map((note) => (
				<p key={note} className={small}>
					{note}
				</p>
			))}
			{r.issues.length > 0 && (
				<p className="font-medium text-destructive">{r.issues.join(" · ")}</p>
			)}
			{children}
			{adjust &&
				(exception ? (
					<button
						type="button"
						className={`${button} justify-self-start`}
						onClick={() => adjust(r.row, null)}
					>
						Use the row as it is
					</button>
				) : (
					<details>
						<summary className="cursor-pointer">Change</summary>
						<form
							className="mt-2 grid gap-2"
							onSubmit={(event) => {
								event.preventDefault();
								const d = new FormData(event.currentTarget);
								if (skip)
									return adjust(r.row, { row: r.row, skip: text(d, "reason") });
								const part = (field: string) =>
									text(d, field) ? dollars(text(d, field)) : 0n;
								const late = part("late"),
									legal = part("legal");
								if (
									late === null ||
									legal === null ||
									late < 0n ||
									legal < 0n ||
									!(late + legal)
								)
									return setNotice("Enter a late fee or a legal cost.");
								adjust(r.row, {
									row: r.row,
									...(late ? { late: Number(late) } : {}),
									...(legal ? { legal: Number(legal) } : {}),
								});
							}}
						>
							{split && (
								<label>
									Change
									<select
										className={input}
										value={skip ? "skip" : "split"}
										onChange={(e) => setSkip(e.target.value === "skip")}
									>
										<option value="split">
											Separate late fees and legal cost
										</option>
										<option value="skip">Leave this row out</option>
									</select>
								</label>
							)}
							{skip ? (
								<label>
									Reason
									<input
										className={input}
										name="reason"
										required
										maxLength={200}
									/>
								</label>
							) : (
								<div className={grid}>
									<label>
										Late fees in the amount (USD)
										<input className={input} name="late" inputMode="decimal" />
									</label>
									<label>
										Legal cost in the amount (USD)
										<input className={input} name="legal" inputMode="decimal" />
									</label>
								</div>
							)}
							{notice && <p role="alert">{notice}</p>}
							<button type="submit" className={`${button} justify-self-start`}>
								Save and rehearse again
							</button>
						</form>
					</details>
				))}
		</li>
	);
}

export function RosterBatch({
	sourceId,
	previewId,
	act,
}: {
	sourceId: string;
	previewId: string;
	act: Act;
}) {
	const [preview, setPreview] = useState<{
		options: Options;
		result: Result;
	}>();
	return (
		<section className="grid min-w-0 gap-3">
			<form
				className="grid gap-3"
				onChange={() => setPreview(undefined)}
				onSubmit={async (event) => {
					event.preventDefault();
					const options: Options = {
						sourceId,
						agreement: text(new FormData(event.currentTarget), "agreement"),
						plan: { type: "roster", previewId },
					};
					const result = await act({ kind: "rehearse", options });
					setPreview(result ? { options, result } : undefined);
				}}
			>
				<Agreement />
				<button type="submit" className={`${primary} justify-self-start`}>
					Rehearse batch
				</button>
			</form>
			{preview && (
				<Rehearsal {...preview} act={act} done={() => setPreview(undefined)} />
			)}
		</section>
	);
}

export const Agreement = ({ value }: { value?: string }) => (
	<label>
		Approval or reference
		<input
			className={input}
			required
			name="agreement"
			maxLength={200}
			defaultValue={value}
			title="For example the minutes or the person who approved this import"
		/>
	</label>
);
