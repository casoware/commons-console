import { useQuery, useQueryClient } from "@tanstack/react-query";
import { type ReactNode, useState } from "react";
import { getFinance, saveFinance } from "../accounting/finance.functions";
import { formatAmount } from "../accounting/journal";
import {
	Amount,
	bankName,
	Decision,
	EnterLine,
	LineActions,
	type LineProps,
} from "../accounting/statement-line-view";
import { recordKinds } from "../accounting/statements";
import { button, input, primary } from "../accounting/style";
import { card, grid, link, localMoney, value } from "../billing/controls";
import { total } from "../billing/model";
import { EvidenceField } from "../documents/evidence-field";
import { plusDays } from "../payments/model";
import {
	type BankLine,
	type BookLine,
	type Reconciled,
	reconciliation,
	type StatementInput,
	signedInput,
} from "./model";
import { getStatement } from "./reports.functions";
import { SettleImported } from "./settlement-view";
import type { Workspace } from "./view";

const sum = (rows: { amount: number }[] = []) =>
	total(rows.map((row) => row.amount));

function Section({
	title,
	rows,
	amount,
	open,
	children,
}: {
	title: string;
	rows: number;
	amount?: number;
	open?: boolean;
	children: ReactNode;
}) {
	return (
		<details className="rounded-lg border p-3" open={open && rows > 0}>
			<summary className="cursor-pointer">
				<span className="inline-grid w-[calc(100%-1.5rem)] grid-cols-[minmax(0,1fr)_auto] gap-3 align-top">
					<span>
						{title} · {rows}
					</span>
					{amount !== undefined && (
						<span className="text-right tabular-nums">
							{formatAmount(amount)}
						</span>
					)}
				</span>
			</summary>
			<div className="mt-3 divide-y [&>*]:py-3">
				{rows ? children : <p>None</p>}
			</div>
		</details>
	);
}
function Book({
	rows,
	journal,
}: {
	rows: BookLine[];
	journal: Workspace["journal"];
}) {
	return rows.map((row) => (
		<Amount key={row.id} day={row.day} amount={row.amount}>
			<button
				type="button"
				className={`${link} text-left`}
				onClick={() => journal(row.entryId)}
			>
				{row.reference}
			</button>
			{row.party && ` · ${row.party}`}
		</Amount>
	));
}
function Balances({ data, closing }: { data: Reconciled; closing: number }) {
	const rows: [string, number, boolean?][] = [
		["Last reconciled balance", data.priorBalance],
		["Bank lines on this statement", sum(data.bank)],
		["Expected closing balance", data.expected - data.openingVariance],
		["Opening difference", data.openingVariance, true],
		["Statement difference", data.statementVariance, true],
	];
	const book: [string, number, boolean?][] = [
		["Register balance", data.bookBalance],
		["Less deposits in transit", -sum(data.transit)],
		["Less checks and payments not cleared", -sum(data.checks)],
		...(data.later?.length
			? [
					["Plus entries recorded after the last date", sum(data.later)] as [
						string,
						number,
					],
				]
			: []),
		["Adjusted register balance", total([closing, -data.bookVariance])],
		["Statement closing balance", closing],
		["Unexplained difference", data.bookVariance, true],
	];
	return (
		<div className="grid gap-4 md:grid-cols-2">
			{[rows, book].map((list) => (
				<dl key={list[0][0]} className="space-y-1">
					{list.map(([label, amount, difference]) => (
						<div
							key={label}
							className={`grid grid-cols-[minmax(0,1fr)_auto] gap-3 ${difference ? "border-t pt-1 font-semibold" : ""} ${difference && amount ? "text-destructive" : ""}`}
						>
							<dt>{label}</dt>
							<dd className="text-right tabular-nums">
								{formatAmount(amount)}
							</dd>
						</div>
					))}
				</dl>
			))}
		</div>
	);
}
function Outstanding({
	data,
	journal,
}: {
	data: Reconciled;
	journal: Workspace["journal"];
}) {
	return (
		<>
			<Section
				title="Deposits in transit"
				rows={data.transit.length}
				amount={sum(data.transit)}
			>
				<Book rows={data.transit} journal={journal} />
			</Section>
			<Section
				title="Checks and payments not cleared"
				rows={data.checks.length}
				amount={sum(data.checks)}
			>
				<Book rows={data.checks} journal={journal} />
			</Section>
			{!!data.later?.length && (
				<Section
					title="Cleared, recorded after the last date"
					rows={data.later.length}
					amount={sum(data.later)}
				>
					<Book rows={data.later} journal={journal} />
				</Section>
			)}
			{!!data.adjustments.length && (
				<Section
					title="Fees, interest and adjustments"
					rows={data.adjustments.length}
					amount={sum(data.adjustments)}
				>
					<Book rows={data.adjustments} journal={journal} />
				</Section>
			)}
		</>
	);
}
function Matched({
	data,
	journal,
	undo,
}: {
	data: Reconciled;
	journal: Workspace["journal"];
	undo?: (line: BankLine) => ReactNode;
}) {
	const rows = data.bank.filter((line) =>
		data.book.some((item) => item.matched === line.id),
	);
	return (
		<Section title="Matched bank lines" rows={rows.length} amount={sum(rows)}>
			{rows.map((line) => (
				<div key={line.id} className="space-y-1">
					<Amount day={line.day} amount={line.amount}>
						{line.description}
						{line.sources?.length ? ` (${line.sources.join(", ")})` : ""}
					</Amount>
					<div className="border-l-2 pl-3">
						<Book
							rows={data.book.filter((item) => item.matched === line.id)}
							journal={journal}
						/>
					</div>
					{undo?.(line)}
				</div>
			))}
		</Section>
	);
}
export function Reopen({
	save,
	id,
	target,
}: {
	save: Workspace["save"];
	id: string;
	target: "period" | "reconciliation";
}) {
	return (
		<form
			className={grid}
			onSubmit={(event) => {
				event.preventDefault();
				const f = new FormData(event.currentTarget);
				void save({ action: "reopen", target, id, reason: value(f, "reason") });
			}}
		>
			<label>
				Reason for reopening
				<input name="reason" className={input} required maxLength={240} />
			</label>
			<button type="submit" className={button}>
				Reopen {target}
			</button>
		</form>
	);
}
const monthEnd = (day: string) => {
	const date = new Date(`${day.slice(0, 7)}-01T00:00:00Z`);
	date.setUTCMonth(date.getUTCMonth() + 1, 0);
	return date.toISOString().slice(0, 10);
};
export function Reconcile({
	data,
	save: saveReport,
	setup,
	scope,
	journal,
}: Workspace) {
	const cache = useQueryClient();
	const finance = useQuery({
		queryKey: ["finance", scope],
		queryFn: () => getFinance(),
		gcTime: 0,
		retry: false,
	});
	// Looking up an entry in the journal must not lose the statement.
	const draftKey = ["reconciliation-draft", scope];
	const stored = useQuery<StatementInput | null>({
		queryKey: draftKey,
		queryFn: () => null,
		enabled: false,
		staleTime: Number.POSITIVE_INFINITY,
		gcTime: Number.POSITIVE_INFINITY,
	});
	const draft = stored.data ?? undefined;
	const setDraft = (next?: StatementInput) =>
		cache.setQueryData(draftKey, next ?? null);
	const [account, setAccount] = useState(draft?.bankId ?? "");
	const [message, setMessage] = useState("");
	const [busy, setBusy] = useState(false);
	// Each completed statement starts a clean form for the next one.
	const [round, setRound] = useState(0);
	const preview = useQuery({
		queryKey: ["reconciliation", scope, draft],
		enabled: !!draft,
		queryFn: () => (draft ? getStatement({ data: draft }) : null),
		placeholderData: (previous, query) =>
			(query?.queryKey[2] as StatementInput | undefined)?.bankId ===
			draft?.bankId
				? previous
				: undefined,
		retry: false,
		gcTime: 0,
	});
	const { access, history } = data;
	if (!finance.data)
		return (
			<p role="status">
				{finance.isPending
					? "Loading bank registers…"
					: "Registers unavailable"}
			</p>
		);
	const books = finance.data;
	const bank = books.banks.find((b) => b.id === account) ?? books.banks[0];
	if (!bank) return <p>Set up a bank register to reconcile a statement.</p>;
	const bankId = bank.id;
	const own = history.filter((row) => row.bankId === bankId);
	const prior = own
		.filter((row) => !row.reopenedAt)
		.sort((a, b) => b.endsOn.localeCompare(a.endsOn))[0];
	const from = prior ? plusDays(prior.endsOn, 1) : bank.zeroOpeningOn;
	const defaults: Partial<StatementInput> =
		draft?.bankId === bankId
			? draft
			: {
					startsOn: from ?? undefined,
					endsOn: from ? monthEnd(from) : undefined,
					opening:
						prior?.statement.closing ?? (bank.zeroOpeningOn ? 0 : undefined),
				};
	const documents = books.imports.filter(
		(row) => row.bankId === bankId && row.format !== "feed",
	);
	const current = draft?.bankId === bankId ? preview.data?.result : undefined;
	const act: LineProps["save"] = async (change) => {
		setBusy(true);
		setMessage("");
		try {
			const result = await saveFinance({ data: change });
			setMessage(result.error ?? "Saved.");
			await Promise.all([
				finance.refetch(),
				preview.refetch(),
				...["journal", "report"].map((key) =>
					cache.invalidateQueries({ queryKey: [key] }),
				),
			]);
			return !result.error;
		} catch {
			setMessage("Could not confirm this change. Refresh before trying again.");
			return false;
		} finally {
			setBusy(false);
		}
	};
	const lineProps = { setup, finance: books, bankId, save: act };
	return (
		<fieldset disabled={busy} className="min-w-0 space-y-3">
			<label className="block max-w-sm">
				Bank register
				<select
					className={input}
					value={bankId}
					onChange={(event) => {
						setAccount(event.target.value);
						setDraft();
						setMessage("");
					}}
				>
					{books.banks.map((row) => (
						<option key={row.id} value={row.id}>
							{bankName(setup, books, row.id)} · {row.kind}
						</option>
					))}
				</select>
			</label>
			<p>
				{prior
					? `Reconciled through ${prior.endsOn} at ${formatAmount(prior.statement.closing)}`
					: "Not reconciled yet"}
			</p>
			<form
				className={card}
				key={`${bankId}/${prior?.id}/${round}`}
				onSubmit={(event) => {
					event.preventDefault();
					const f = new FormData(event.currentTarget);
					setMessage("");
					const fields = {
						bankId,
						importId: value(f, "source") || undefined,
						evidenceId: value(f, "evidence") || undefined,
						startsOn: value(f, "from"),
						endsOn: value(f, "to"),
						opening: signedInput(value(f, "opening").replace(/[$,]/g, "")),
						closing: signedInput(value(f, "closing").replace(/[$,]/g, "")),
					};
					const parsed = reconciliation.safeParse(fields);
					if (!parsed.success) {
						setMessage("Check the dates and balances.");
						return;
					}
					setDraft(parsed.data);
				}}
			>
				<div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
					<label>
						First date
						<input
							name="from"
							className={input}
							type="date"
							required
							defaultValue={defaults.startsOn}
						/>
					</label>
					<label>
						Last date
						<input
							name="to"
							className={input}
							type="date"
							required
							max={access.today}
							defaultValue={defaults.endsOn}
						/>
					</label>
					<label>
						Opening balance (USD)
						<input
							name="opening"
							inputMode="text"
							className={`${input} text-right tabular-nums`}
							required
							defaultValue={balanceText(defaults.opening)}
						/>
					</label>
					<label>
						Closing balance (USD)
						<input
							name="closing"
							inputMode="text"
							className={`${input} text-right tabular-nums`}
							required
							defaultValue={balanceText(defaults.closing)}
						/>
					</label>
				</div>
				<div className={grid}>
					{access.correct && (
						<EvidenceField
							kind="statement"
							label="Bank’s statement"
							name="evidence"
							empty="None"
							options={books.evidence}
							value={draft?.evidenceId}
							className={input}
						/>
					)}
					{documents.length > 0 && (
						<label>
							Imported file
							<select
								name="source"
								className={input}
								defaultValue={draft?.importId ?? ""}
							>
								<option value="">None</option>
								{documents.map((row) => (
									<option key={row.id} value={row.id}>
										{row.createdAt.toISOString().slice(0, 10)} ·{" "}
										{row.format.toUpperCase()} · {row.rowCount} rows ·{" "}
										{formatAmount(row.totalCents)}
									</option>
								))}
							</select>
						</label>
					)}
				</div>
				<button type="submit" className={primary}>
					Review statement
				</button>
			</form>
			{access.correct && data.waiting.includes(bankId) && (
				<SettleImported
					key={`${bankId}/${prior?.id}`}
					bankId={bankId}
					evidence={books.evidence}
					today={access.today}
					save={saveReport}
				/>
			)}
			{message && (
				<p role="status" className="sticky top-1 z-10 bg-background p-2">
					{message}
				</p>
			)}
			{draft?.bankId === bankId && preview.isPending && (
				<p role="status">Checking differences…</p>
			)}
			{draft?.bankId === bankId && preview.data?.error && (
				<p role="alert">{preview.data.error}</p>
			)}
			{draft && current && (
				<article className={card}>
					<h2 className="font-semibold">
						{draft.startsOn} – {draft.endsOn}
					</h2>
					<Balances data={current.result} closing={draft.closing} />
					<Section
						title="Needs a decision"
						rows={current.undecided.length + current.result.unmatched.length}
						open
					>
						{current.undecided.map(({ other, ...line }) => (
							<div key={line.id}>
								{access.correct ? (
									<Decision line={line} other={other} save={act} />
								) : (
									<Amount day={line.day} amount={line.amount}>
										{line.description} · Possible copy
									</Amount>
								)}
							</div>
						))}
						{current.result.unmatched.map((line) => (
							<div key={line.id} className="space-y-2">
								<Amount day={line.day} amount={line.amount}>
									{line.description}
									{line.sources?.length ? ` (${line.sources.join(", ")})` : ""}
								</Amount>
								{access.correct && (
									<LineActions
										{...lineProps}
										line={line}
										options={current.options}
									/>
								)}
							</div>
						))}
					</Section>
					<Matched
						data={current.result}
						journal={journal}
						undo={(line) =>
							access.correct &&
							!line.payoutEntry && (
								<button
									type="button"
									className={button}
									onClick={() =>
										act({ action: "unmatch", transactionId: line.id })
									}
								>
									{line.recorded
										? `Reverse the ${recordKinds[line.recorded as keyof typeof recordKinds].toLowerCase()} entry`
										: "Undo match"}
								</button>
							)
						}
					/>
					<Outstanding data={current.result} journal={journal} />
					{!!current.result.excluded?.length && (
						<Excluded
							rows={current.result.excluded}
							restore={
								access.correct
									? (id) => act({ action: "restore", transactionId: id })
									: undefined
							}
						/>
					)}
					{current.pending > 0 && (
						<p>
							Pending bank lines, not counted until they post: {current.pending}
						</p>
					)}
					{current.late > 0 && (
						<p>
							Bank lines dated in a period that is already reconciled:{" "}
							{current.late}. Review them under Statements.
						</p>
					)}
					{access.correct && (
						<>
							<EnterLine bankId={bankId} day={draft.endsOn} save={act} />
							{!current.ready && (
								<p>
									{current.undecided.length || current.result.unmatched.length
										? "Decide every bank line above to complete this statement."
										: current.result.openingVariance
											? "The opening balance differs from the last reconciled balance."
											: "The balances do not agree yet. Look for a missing bank line or a wrong balance."}
								</p>
							)}
							<button
								type="button"
								disabled={!current.ready || preview.isFetching}
								className={primary}
								onClick={async () => {
									if (
										await saveReport({
											action: "reconcile",
											id: crypto.randomUUID(),
											digest: current.digest,
											statement: draft,
										})
									) {
										setDraft();
										setRound((count) => count + 1);
									} else void preview.refetch();
								}}
							>
								Complete reconciliation
							</button>
						</>
					)}
				</article>
			)}
			<h2 className="font-semibold">Completed statements</h2>
			{!own.length && <p>None yet.</p>}
			{own.map((r) => (
				<details className={card} id={`record-${r.id}`} key={r.id}>
					<summary className="cursor-pointer">
						{r.startsOn} – {r.endsOn} ·{" "}
						<span className="tabular-nums">
							{formatAmount(r.statement.closing)}
						</span>{" "}
						· {r.reopenedAt ? "Reopened" : "Complete"}
					</summary>
					<p>
						Opening {formatAmount(r.statement.opening)} · closed{" "}
						{r.createdAt.toLocaleString()}
						{r.reason && ` · ${r.reason}`}
					</p>
					{r.basis && <p>Imported history settled · {r.basis}</p>}
					{!r.evidenceId && !r.importId && (
						<p>No statement document attached</p>
					)}
					{r.attached && (
						<a
							className={`${link} block`}
							href={`/api/documents?version=${r.evidenceId}`}
						>
							Bank’s statement
						</a>
					)}
					{r.importId && access.export && (
						<a
							className={`${link} block`}
							href={`/api/statements?id=${r.importId}`}
						>
							Imported file
						</a>
					)}
					<Balances data={r.snapshot} closing={r.statement.closing} />
					<Matched data={r.snapshot} journal={journal} />
					<Outstanding data={r.snapshot} journal={journal} />
					{!!r.snapshot.excluded?.length && (
						<Excluded rows={r.snapshot.excluded} />
					)}
					{!r.reopenedAt && access.approve && access.correct && (
						<Reopen target="reconciliation" save={saveReport} id={r.id} />
					)}
				</details>
			))}
		</fieldset>
	);
}
const balanceText = (cents?: number) =>
	cents === undefined ? undefined : localMoney(cents).replace("−", "-");
function Excluded({
	rows,
	restore,
}: {
	rows: NonNullable<Reconciled["excluded"]>;
	restore?: (id: string) => void;
}) {
	return (
		<Section
			title="Set aside, not counted"
			rows={rows.length}
			amount={sum(rows)}
		>
			{rows.map((row) => (
				<div key={row.id} className="space-y-1">
					<Amount day={row.day} amount={row.amount}>
						{row.description}
					</Amount>
					<p>{row.reason}</p>
					{restore && (
						<button
							type="button"
							className={button}
							onClick={() => restore(row.id)}
						>
							Count it again
						</button>
					)}
				</div>
			))}
		</Section>
	);
}
