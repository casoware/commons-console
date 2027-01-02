import { useState } from "react";
import { Hint } from "#/components/hint";
import { total } from "#/features/billing/model";
import { Correspondence } from "#/features/correspondence/panel";
import { EvidenceField } from "#/features/documents/evidence-field";
import { fileOf } from "#/features/references/names";
import { Reference } from "#/features/references/reference";
import { ControlNotice } from "./control-notice";
import {
	balanceError,
	entryKinds,
	manualKinds,
	manualSchema,
	nextOccurrence,
	origin,
	parseAmount,
} from "./journal";
import { submitJournal } from "./journal.functions";
import { AccountOptions } from "./line-view";
import { type Change, dollars, FormDialog, text, useDialogSave } from "./parts";
import { button, input } from "./style";
import type { Entry, Journal } from "./transactions-view";
import type { Setup } from "./workspace";

/** One posted entry under its row, with what can be done about it. */
export function EntryDetail({
	entry,
	entries,
	may,
	today,
	change,
	show,
}: {
	entry: Entry;
	entries: Entry[];
	may: Journal["permissions"];
	today: string;
	change: Change;
	show: (id: string) => void;
}) {
	const [reversing, setReversing] = useState(false);
	const save = useDialogSave();
	const related = (title: string, id: string | null) => {
		const other = id && entries.find((row) => row.id === id);
		return (
			other && (
				<button
					type="button"
					className="underline"
					onClick={() => show(other.id)}
				>
					{title} {other.reference}, {other.accountingDate}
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
	// What another part of the application recorded is corrected there.
	const own =
		entry.kind !== "source" &&
		(entry.kind !== "adjustment" || entry.sourceType === "manual");
	const facts = [
		entry.sourceType === "manual"
			? entryKinds[entry.kind]
			: origin(entry.sourceType),
		entry.frequency,
		entry.serviceDate && `service ${entry.serviceDate}`,
		entry.paymentDate && `paid ${entry.paymentDate}`,
		entry.importDate && `imported ${entry.importDate}`,
		entry.memo,
	].filter(Boolean);
	return (
		<article className="max-w-4xl space-y-3 px-1 py-3 [overflow-wrap:anywhere]">
			<p className="text-muted-foreground">{facts.join(" · ")}</p>
			<table className="rows w-full">
				<thead>
					<tr>
						<th className="w-full">Account</th>
						<th>Fund</th>
						<th className="text-right">Debit</th>
						<th className="text-right">Credit</th>
					</tr>
				</thead>
				<tbody>
					{entry.lines.map((line) => (
						<tr key={line.id}>
							<td>
								{line.accountCode} · {line.accountName}
								{line.memo && (
									<span className="block text-xs text-muted-foreground">
										{line.memo}
									</span>
								)}
							</td>
							<td className="whitespace-nowrap">{line.fundName}</td>
							{(["debit", "credit"] as const).map((side) => (
								<td
									key={side}
									className="text-right whitespace-nowrap tabular-nums"
								>
									{line.side === side && dollars(line.cents)}
								</td>
							))}
						</tr>
					))}
				</tbody>
			</table>
			<div className="flex flex-wrap items-center gap-x-4 gap-y-2">
				{entry.evidenceVersionId && (
					<a
						className="underline"
						href={fileOf("documents", entry.evidenceVersionId)}
					>
						{entry.evidenceName}
					</a>
				)}
				{related("Reversed by", entry.reversedBy)}
				{related("Reverses", entry.reversalOf)}
				{related("Repeats", entry.recurringFrom)}
				{next && may.post && (
					<button
						type="button"
						className={button}
						disabled={change.busy}
						onClick={() =>
							change.run(
								() =>
									submitJournal({
										data: {
											action: "repeat",
											entry: { entryId: entry.id, accountingDate: next },
										},
									}),
								(answer) =>
									answer.replayed ? "It was posted already." : "Posted.",
							)
						}
					>
						Post the next one, {next}
					</button>
				)}
				{may.correct && own && !entry.reversedBy && !entry.reversalOf && (
					<button
						type="button"
						className={button}
						onClick={() => setReversing(true)}
					>
						Reverse…
					</button>
				)}
				{!own && !entry.reversedBy && (
					<span className="text-muted-foreground">
						Corrected where it was recorded
					</span>
				)}
			</div>
			<Reference id={entry.id} />
			<Correspondence kind="entry" id={entry.id} />
			{reversing && (
				<FormDialog
					title={`Reverse “${entry.reference}”`}
					submit="Post reversal"
					close={() => setReversing(false)}
					save={(fields) =>
						save(() =>
							submitJournal({
								data: {
									action: "reverse",
									entry: {
										entryId: entry.id,
										accountingDate: text(fields, "day"),
										reference: text(fields, "reference"),
									},
								},
							}),
						)
					}
				>
					<label className="block">
						Date
						<Hint>
							The entry stays. A second one undoes it on this day. A bank line
							that it answered needs an answer again.
						</Hint>
						<input
							type="date"
							name="day"
							className={input}
							defaultValue={today}
							required
						/>
					</label>
					<label className="block">
						Reason
						<input
							name="reference"
							className={input}
							maxLength={120}
							required
						/>
					</label>
				</FormDialog>
			)}
		</article>
	);
}

type Line = {
	key: number;
	accountId: string;
	fundId: string;
	debit: string;
	credit: string;
	memo: string;
};
/** A new entry by hand: lines with a debit or a credit, balanced per fund. */
export function EntryDialog({
	setup,
	data,
	today,
	account,
	close,
}: {
	setup: Setup;
	data: Journal;
	today: string;
	// The register it was opened from.
	account?: string;
	close: () => void;
}) {
	const funds = setup.funds.filter((row) => row.active);
	const accounts = setup.accounts.filter((row) => row.active);
	const usual = (funds.find((row) => row.kind === "operating") ?? funds[0])?.id;
	const line = (key: number, accountId = ""): Line => ({
		key,
		accountId,
		fundId: usual ?? "",
		debit: "",
		credit: "",
		memo: "",
	});
	// The same request when the answer got lost, so that it posts once.
	const [requestId] = useState(() => crypto.randomUUID());
	const [lines, setLines] = useState(() => [line(0, account), line(1)]);
	const [kind, setKind] = useState(
		data.permissions.post ? "manual" : "adjustment",
	);
	const save = useDialogSave();
	const set = (key: number, value: Partial<Line>) =>
		setLines(
			lines.map((row) => (row.key === key ? { ...row, ...value } : row)),
		);
	const sum = (side: "debit" | "credit", fundId?: string) =>
		total(
			lines
				.filter((row) => !fundId || row.fundId === fundId)
				.map((row) => parseAmount(row[side]) ?? 0),
		);
	const off = funds
		.map((fund) => ({
			fund,
			cents: sum("debit", fund.id) - sum("credit", fund.id),
		}))
		.filter((row) => row.cents);
	return (
		<FormDialog
			wide
			title="New entry"
			submit="Post entry"
			disabled={!funds.length || !accounts.length}
			close={close}
			save={async (fields) => {
				const optional = (name: string) => text(fields, name) || undefined;
				const parsed = manualSchema.safeParse({
					requestId,
					kind,
					currency: "USD",
					reference: text(fields, "reference"),
					memo: optional("memo"),
					frequency: optional("frequency"),
					evidenceVersionId: optional("evidence"),
					accountingDate: text(fields, "day"),
					serviceDate: optional("serviceDate"),
					paymentDate: optional("paymentDate"),
					lines: lines.map((row) => ({
						fundId: row.fundId,
						accountId: row.accountId,
						side: row.debit ? "debit" : "credit",
						cents: parseAmount(row.debit || row.credit),
						memo: row.memo.trim() || undefined,
					})),
				});
				if (!parsed.success)
					return "Every line needs an account and one amount, as a debit or a credit.";
				return (
					balanceError(parsed.data.lines) ??
					(await save(() =>
						submitJournal({ data: { action: "post", entry: parsed.data } }),
					))
				);
			}}
		>
			<div className="grid gap-3 sm:grid-cols-4">
				<label>
					Date
					<input
						type="date"
						name="day"
						className={input}
						defaultValue={today}
						required
					/>
				</label>
				<label className="sm:col-span-2">
					Reference
					<input name="reference" className={input} required maxLength={120} />
				</label>
				<label>
					Type
					<select
						className={input}
						value={kind}
						onChange={(event) => setKind(event.target.value)}
					>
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
			</div>
			<div className="overflow-x-auto">
				<table className="rows w-full min-w-[40rem]">
					<thead>
						<tr>
							<th>Account</th>
							{funds.length > 1 && <th>Fund</th>}
							<th>Note</th>
							<th className="text-right">Debit</th>
							<th className="text-right">Credit</th>
							<th>
								<span className="sr-only">Remove</span>
							</th>
						</tr>
					</thead>
					<tbody>
						{lines.map((row, index) => (
							<tr key={row.key}>
								<td>
									<select
										aria-label={`Account, line ${index + 1}`}
										className={`${input} mt-0`}
										required
										value={row.accountId}
										onChange={(event) =>
											set(row.key, { accountId: event.target.value })
										}
									>
										<option value="" disabled>
											Choose account
										</option>
										<AccountOptions accounts={accounts} />
									</select>
								</td>
								{funds.length > 1 && (
									<td>
										<select
											aria-label={`Fund, line ${index + 1}`}
											className={`${input} mt-0`}
											value={row.fundId}
											onChange={(event) =>
												set(row.key, { fundId: event.target.value })
											}
										>
											{funds.map((fund) => (
												<option key={fund.id} value={fund.id}>
													{fund.name}
												</option>
											))}
										</select>
									</td>
								)}
								<td>
									<input
										aria-label={`Note, line ${index + 1}`}
										className={`${input} mt-0`}
										maxLength={500}
										value={row.memo}
										onChange={(event) =>
											set(row.key, { memo: event.target.value })
										}
									/>
								</td>
								{(["debit", "credit"] as const).map((side) => (
									<td key={side} className="w-28">
										<input
											aria-label={`${side === "debit" ? "Debit" : "Credit"}, line ${index + 1}`}
											inputMode="decimal"
											className={`${input} mt-0 text-right tabular-nums`}
											value={row[side]}
											onChange={(event) =>
												// A line has one side.
												set(row.key, {
													debit: "",
													credit: "",
													[side]: event.target.value,
												})
											}
										/>
									</td>
								))}
								<td>
									<button
										type="button"
										className="icon-button"
										aria-label={`Remove line ${index + 1}`}
										disabled={lines.length < 3}
										onClick={() =>
											setLines(lines.filter((one) => one.key !== row.key))
										}
									>
										×
									</button>
								</td>
							</tr>
						))}
					</tbody>
					<tfoot>
						<tr>
							<td colSpan={funds.length > 1 ? 3 : 2}>
								<button
									type="button"
									className="font-normal underline"
									disabled={lines.length >= 500}
									onClick={() =>
										setLines([
											...lines,
											line(Math.max(...lines.map((row) => row.key)) + 1),
										])
									}
								>
									Add a line
								</button>
							</td>
							<td className="text-right tabular-nums">
								{dollars(sum("debit"))}
							</td>
							<td className="text-right tabular-nums">
								{dollars(sum("credit"))}
							</td>
							<td />
						</tr>
					</tfoot>
				</table>
			</div>
			{off.length > 0 && (
				<p className="text-destructive tabular-nums">
					{off
						.map(
							({ fund, cents }) =>
								`${funds.length > 1 ? `${fund.name}: ` : ""}${dollars(Math.abs(cents))} more ${cents > 0 ? "debit" : "credit"}`,
						)
						.join(" · ")}
				</p>
			)}
			<ControlNotice setup={setup} lines={lines} />
			<div className="grid gap-3 sm:grid-cols-4">
				{kind === "recurring" && (
					<label>
						Repeats
						<Hint>
							Each repetition is offered in the entry and posted when somebody
							confirms it.
						</Hint>
						<select name="frequency" className={input} required>
							<option value="monthly">Monthly</option>
							<option value="quarterly">Quarterly</option>
							<option value="annually">Annually</option>
						</select>
					</label>
				)}
				<label className="sm:col-span-2">
					Note
					<input name="memo" className={input} maxLength={500} />
				</label>
				<label>
					Date of the service
					<input type="date" name="serviceDate" className={input} />
				</label>
				<label>
					Date of the payment
					<input type="date" name="paymentDate" className={input} />
				</label>
			</div>
			<EvidenceField
				kind="journal"
				label="Document"
				name="evidence"
				empty="None"
				options={data.evidence}
				className={input}
			/>
			{kind === "opening" && (
				<p className="text-muted-foreground">
					What every account held on the day the books start. The difference
					goes to an equity account.
				</p>
			)}
		</FormDialog>
	);
}
