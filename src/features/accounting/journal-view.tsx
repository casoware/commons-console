import { useQuery } from "@tanstack/react-query";
import { type FormEvent, useState } from "react";
import { type Column, Listing } from "#/components/listing";
import { Correspondence } from "#/features/correspondence/panel";
import { EvidenceField } from "#/features/documents/evidence-field";
import {
	balanceError,
	entryKinds,
	formatAmount,
	manualKinds,
	manualSchema,
	nextOccurrence,
	origin,
	parseAmount,
} from "./journal";
import {
	getJournal,
	type JournalCommand,
	submitJournal,
} from "./journal.functions";
import type { getSetup } from "./setup.functions";
import { button, input, primary } from "./style";

type Setup = Awaited<ReturnType<typeof getSetup>>;
type JournalData = Awaited<ReturnType<typeof getJournal>>;
type Entry = JournalData["entries"][number];
const entryId = (entry: Entry) => entry.id;
const debits = (entry: Entry) =>
	entry.lines.reduce(
		(sum, row) => sum + (row.side === "debit" ? row.cents : 0),
		0,
	);
const columns: Column<Entry>[] = [
	{ title: "Date", value: (r) => r.accountingDate },
	{ title: "Reference", value: (r) => r.reference, opens: true },
	{ title: "Type", value: (r) => entryKinds[r.kind], wide: true },
	{ title: "Source", value: (r) => origin(r.sourceType), wide: true },
	{
		title: "Amount",
		value: debits,
		show: (r) => formatAmount(debits(r)),
		amount: true,
	},
];
type Send = (command: JournalCommand) => Promise<boolean>;

export function Journal({
	setup,
	userId,
	entryId: first,
}: {
	setup: Setup;
	userId: string;
	entryId: string;
}) {
	const [busy, setBusy] = useState(false);
	const [message, setMessage] = useState("");
	const [error, setError] = useState("");
	const [filter, setFilter] = useState("");
	// Another entry to open, from a link inside an entry.
	const [opened, setOpened] = useState(first);
	const query = useQuery({
		queryKey: ["journal", userId],
		queryFn: () => getJournal(),
		retry: false,
		gcTime: 0,
	});
	const data = query.data;
	if (query.isPending) return <p role="status">Loading journal…</p>;
	if (query.isError || !data)
		return (
			<p role="alert">
				{query.error?.message ?? "The journal did not load. Try again."}
			</p>
		);
	const { post, correct } = data.permissions;
	const send: Send = async (command) => {
		setBusy(true);
		setError("");
		setMessage("");
		try {
			const result = await submitJournal({ data: command });
			if (result.error) {
				setError(result.error);
				return false;
			}
			setMessage(
				result.replayed
					? "This entry was already posted."
					: "Posted to the journal.",
			);
			await query.refetch();
			return true;
		} catch {
			setError("Review the journal before retrying this posting.");
			return false;
		} finally {
			setBusy(false);
		}
	};
	const matches = data.entries.filter((entry) =>
		[
			entry.id,
			entry.reference,
			entry.accountingDate,
			origin(entry.sourceType),
			entry.sourceId,
			entry.memo,
			...entry.lines.flatMap((row) => [
				row.accountCode,
				row.accountName,
				row.fundCode,
				row.fundName,
			]),
		]
			.join(" ")
			.toLowerCase()
			.includes(filter.trim().toLowerCase()),
	);
	return (
		<fieldset disabled={busy} className="min-w-0 space-y-4">
			<div className="flex flex-wrap items-center justify-between gap-2">
				<h2 className="text-lg font-semibold">Journal · USD</h2>
				<span>Accounting date · Accrual basis</span>
			</div>
			<div className="sticky top-1 z-10 rounded-lg bg-background">
				{error && (
					<p className="border-l-4 border-destructive p-2" role="alert">
						{error}
					</p>
				)}
				<p role="status" className="empty:hidden p-2">
					{busy ? "Posting…" : message}
				</p>
			</div>
			{post || correct ? (
				<EntryForm data={data} setup={setup} send={send} />
			) : (
				<p>Read only</p>
			)}
			<label className="block max-w-md print:hidden">
				Filter journal
				<input
					type="search"
					value={filter}
					onChange={(event) => setFilter(event.target.value)}
					className={input}
				/>
			</label>
			<Listing
				key={opened}
				label="Journal entries"
				rows={matches}
				columns={columns}
				id={entryId}
				first={opened}
				sort={{ by: "Date", down: true }}
				empty="No matching entries."
				detail={(entry) => (
					<Posted
						key={entry.id}
						entry={entry}
						entries={data.entries}
						open={(id) => {
							setFilter("");
							setOpened(id);
						}}
						permissions={data.permissions}
						send={send}
					/>
				)}
			/>
		</fieldset>
	);
}

const initialLines = () => [
	{ key: 0, amount: "", side: "debit" },
	{ key: 1, amount: "", side: "credit" },
];
function EntryForm({
	setup,
	data,
	send,
}: {
	setup: Setup;
	data: JournalData;
	send: Send;
}) {
	const [requestId, setRequestId] = useState(() => crypto.randomUUID());
	const [rows, setRows] = useState(initialLines);
	const [kind, setKind] = useState("");
	const [error, setError] = useState("");
	const funds = setup.funds.filter((f) => f.active);
	const accounts = setup.accounts.filter((a) => a.active);
	if (
		!funds.length ||
		!accounts.length ||
		!setup.periods.some((p) => !p.locked)
	)
		return (
			<p>
				Posting requires an active fund, active accounts and an open period.
			</p>
		);
	const total = (side: string) =>
		rows.reduce(
			(sum, row) =>
				sum + (row.side === side ? BigInt(parseAmount(row.amount) ?? 0) : 0n),
			0n,
		);
	const debit = total("debit");
	const credit = total("credit");
	async function post(event: FormEvent<HTMLFormElement>) {
		event.preventDefault();
		setError("");
		const form = event.currentTarget;
		const fields = new FormData(form);
		const parsed = manualSchema.safeParse({
			requestId,
			kind,
			currency: "USD",
			reference: fields.get("reference"),
			memo: fields.get("memo") || undefined,
			frequency: fields.get("frequency") || undefined,
			evidenceVersionId: fields.get("evidence") || undefined,
			accountingDate: fields.get("accountingDate"),
			serviceDate: fields.get("serviceDate") || undefined,
			paymentDate: fields.get("paymentDate") || undefined,
			importDate: fields.get("importDate") || undefined,
			lines: rows.map((row) => ({
				fundId: fields.get(`fund-${row.key}`),
				accountId: fields.get(`account-${row.key}`),
				side: row.side,
				cents: parseAmount(row.amount),
				memo: fields.get(`line-${row.key}`) || undefined,
			})),
		});
		if (!parsed.success) {
			setError(
				"Check the dates and reference. Enter positive amounts with at most two decimal places.",
			);
			return;
		}
		const issue = balanceError(parsed.data.lines);
		if (issue) {
			setError(issue);
			return;
		}
		if (await send({ action: "post", entry: parsed.data })) {
			form.reset();
			setRows(initialLines());
			setKind("");
			setRequestId(crypto.randomUUID());
		}
	}
	return (
		<details className="rounded-xl border bg-card p-4 print:hidden">
			<summary className="cursor-pointer font-medium">
				New journal entry
			</summary>
			<form onSubmit={post} className="mt-4 space-y-3">
				<div className="grid gap-3 sm:grid-cols-2">
					<label>
						Entry type
						<select
							className={input}
							required
							value={kind}
							onChange={(event) => setKind(event.target.value)}
						>
							<option value="">Choose type</option>
							{Object.entries(manualKinds)
								.filter(([key]) =>
									key === "adjustment"
										? data.permissions.correct
										: data.permissions.post,
								)
								.map(([key, label]) => (
									<option key={key} value={key}>
										{label}
									</option>
								))}
						</select>
					</label>
					{kind === "recurring" && (
						<label>
							Repeat with confirmation
							<select
								className={input}
								name="frequency"
								required
								defaultValue=""
							>
								<option value="">Choose interval</option>
								<option value="monthly">Monthly</option>
								<option value="quarterly">Quarterly</option>
								<option value="annually">Annually</option>
							</select>
						</label>
					)}
					<label>
						Reference
						<input
							className={input}
							name="reference"
							required
							maxLength={120}
						/>
					</label>
					<label>
						Accounting date
						<input
							className={input}
							name="accountingDate"
							type="date"
							required
						/>
					</label>
					<label>
						Service date
						<input className={input} name="serviceDate" type="date" />
					</label>
					<label>
						Payment date
						<input className={input} name="paymentDate" type="date" />
					</label>
					<label>
						Import date
						<input className={input} name="importDate" type="date" />
					</label>
					<label>
						Memo
						<input className={input} name="memo" maxLength={500} />
					</label>
					<EvidenceField
						kind="journal"
						label="Evidence"
						name="evidence"
						empty="No document"
						options={data.evidence}
						className={input}
					/>
				</div>
				{rows.map((row, index) => (
					<fieldset className="min-w-0 rounded-lg border p-2" key={row.key}>
						<legend>Line {index + 1}</legend>
						<div className="grid grid-cols-2 items-end gap-2 sm:grid-cols-4">
							<label className="col-span-2 sm:col-span-1">
								Fund
								<select
									className={input}
									required
									name={`fund-${row.key}`}
									defaultValue=""
								>
									<option value="">Choose fund</option>
									{funds.map((fund) => (
										<option key={fund.id} value={fund.id}>
											{fund.code} · {fund.name}
										</option>
									))}
								</select>
							</label>
							<label className="col-span-2">
								Account
								<select
									className={input}
									required
									name={`account-${row.key}`}
									defaultValue=""
								>
									<option value="">Choose account</option>
									{accounts.map((account) => (
										<option key={account.id} value={account.id}>
											{account.code} · {account.name}
										</option>
									))}
								</select>
							</label>
							<label>
								Side
								<select
									className={input}
									value={row.side}
									onChange={(event) =>
										setRows(
											rows.map((r) =>
												r === row ? { ...r, side: event.target.value } : r,
											),
										)
									}
								>
									<option value="debit">Debit</option>
									<option value="credit">Credit</option>
								</select>
							</label>
							<label>
								Amount
								<input
									required
									className={`${input} text-right tabular-nums`}
									inputMode="decimal"
									value={row.amount}
									onChange={(event) =>
										setRows(
											rows.map((r) =>
												r === row ? { ...r, amount: event.target.value } : r,
											),
										)
									}
								/>
							</label>
							<label className="col-span-2">
								Line memo
								<input
									className={input}
									name={`line-${row.key}`}
									maxLength={500}
								/>
							</label>
							{rows.length > 2 && (
								<button
									type="button"
									className={button}
									onClick={() => setRows(rows.filter((r) => r !== row))}
								>
									Remove
								</button>
							)}
						</div>
					</fieldset>
				))}
				<div className="flex flex-wrap items-center justify-between gap-3">
					<button
						className={button}
						type="button"
						disabled={rows.length >= 500}
						onClick={() =>
							setRows([
								...rows,
								{
									key: rows[rows.length - 1].key + 1,
									amount: "",
									side: "credit",
								},
							])
						}
					>
						Add split
					</button>
					<div className="flex flex-wrap gap-3 tabular-nums">
						<span>Debits {formatAmount(debit)}</span>
						<span>Credits {formatAmount(credit)}</span>
						<strong>Difference {formatAmount(debit - credit)}</strong>
					</div>
				</div>
				{error && <p role="alert">{error}</p>}
				<label className="flex items-center gap-2">
					<input required type="checkbox" /> I reviewed these lines. Corrections
					require a reversal.
				</label>
				<button type="submit" className={primary}>
					Post entry
				</button>
			</form>
		</details>
	);
}

function Posted({
	entry,
	entries,
	open,
	permissions,
	send,
}: {
	entry: Entry;
	entries: Entry[];
	open: (id: string) => void;
	permissions: JournalData["permissions"];
	send: Send;
}) {
	const [copied, setCopied] = useState(false);
	const related = (title: string, id: string | null) => {
		const other = id && entries.find((row) => row.id === id);
		return (
			other && (
				<button
					type="button"
					className="block text-left underline"
					onClick={() => open(other.id)}
				>
					{title} {other.reference} · {other.accountingDate}
				</button>
			)
		);
	};
	const next =
		entry.frequency &&
		!entry.recurringFrom &&
		!entry.reversedBy &&
		entry.sourceType === "manual"
			? nextOccurrence(
					entry.accountingDate,
					entry.latest ?? entry.accountingDate,
					entry.frequency,
				)
			: null;
	return (
		<article
			id={entry.id}
			className="space-y-3 break-inside-avoid rounded-xl border bg-card p-4 [overflow-wrap:anywhere]"
		>
			<h3 className="font-semibold">
				{entry.accountingDate} · {entry.reference}
			</h3>
			<p>
				{entryKinds[entry.kind]}
				{entry.frequency && ` · ${entry.frequency}`}
				{entry.serviceDate && ` · Service ${entry.serviceDate}`}
				{entry.paymentDate && ` · Payment ${entry.paymentDate}`}
				{entry.importDate && ` · Imported ${entry.importDate}`}
			</p>
			{entry.memo && <p>{entry.memo}</p>}
			<div className="space-y-2 tabular-nums">
				<div className="hidden grid-cols-[1fr_minmax(7rem,auto)_minmax(7rem,auto)] text-right text-muted-foreground sm:grid">
					<span className="text-left">Fund · Account</span>
					<span>Debit</span>
					<span>Credit</span>
				</div>
				{entry.lines.map((row) => (
					<div
						key={row.id}
						className="grid gap-y-1 border-t pt-2 sm:grid-cols-[1fr_minmax(7rem,auto)_minmax(7rem,auto)]"
					>
						<div>
							{row.fundCode} · {row.accountCode} {row.accountName}
							{row.memo && <p className="text-muted-foreground">{row.memo}</p>}
						</div>
						<div
							className={`text-right ${row.side === "credit" ? "sm:col-start-3" : ""}`}
						>
							<span className="sm:hidden">
								{row.side === "credit" ? "Credit" : "Debit"}{" "}
							</span>
							{formatAmount(row.cents)}
						</div>
					</div>
				))}
			</div>
			{entry.evidenceVersionId && (
				<a
					className="block underline"
					href={`/api/documents?version=${entry.evidenceVersionId}`}
				>
					Evidence · {entry.evidenceName}
				</a>
			)}
			<p className="text-xs text-muted-foreground">
				{origin(entry.sourceType)}
			</p>
			<Correspondence kind="entry" id={entry.id} />
			<div className="flex flex-wrap items-center gap-2 text-xs">
				<button
					type="button"
					className="underline print:hidden"
					onClick={async () => {
						try {
							await navigator.clipboard.writeText(entry.id);
							setCopied(true);
						} catch {
							setCopied(false);
						}
					}}
				>
					{copied ? "Copied" : "Copy entry ID"}
				</button>
			</div>
			{related("Reversed by", entry.reversedBy)}
			{related("Reverses", entry.reversalOf)}
			{related("Repeats", entry.recurringFrom)}
			{next && permissions.post && (
				<button
					type="button"
					className={`${button} print:hidden`}
					onClick={() =>
						send({
							action: "repeat",
							entry: { entryId: entry.id, accountingDate: next },
						})
					}
				>
					Post next occurrence · {next}
				</button>
			)}
			{permissions.correct &&
				!entry.reversedBy &&
				!entry.reversalOf &&
				entry.kind !== "source" &&
				(entry.kind !== "adjustment" || entry.sourceType === "manual") && (
					<details className="print:hidden">
						<summary className="cursor-pointer">Reverse entry</summary>
						<form
							className="mt-2 flex flex-wrap items-end gap-2"
							onSubmit={(event) => {
								event.preventDefault();
								const fields = new FormData(event.currentTarget);
								void send({
									action: "reverse",
									entry: {
										entryId: entry.id,
										accountingDate: String(fields.get("date")),
										reference: String(fields.get("reference")),
									},
								});
							}}
						>
							<label>
								Reversal date
								<input type="date" className={input} name="date" required />
							</label>
							<label>
								Reason
								<input
									className={input}
									name="reference"
									required
									maxLength={120}
								/>
							</label>
							<button type="submit" className={button}>
								Post reversal
							</button>
						</form>
					</details>
				)}
		</article>
	);
}
