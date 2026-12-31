import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { getFinance } from "../accounting/finance.functions";
import { formatAmount } from "../accounting/journal";
import { button, input, primary } from "../accounting/style";
import { card, grid, link, value } from "../billing/controls";
import { total } from "../billing/model";
import {
	type BookLine,
	type Reconciled,
	type Reconciliation,
	reconciliation,
	signedInput,
	suggest,
} from "./model";
import { getStatement } from "./reports.functions";
import type { Workspace } from "./view";

function Difference({ data }: { data: Reconciled }) {
	return (
		<div className="space-y-2 tabular-nums">
			<p>
				Opening difference {formatAmount(data.openingVariance)} · expected
				closing {formatAmount(data.expected)} · statement difference{" "}
				{formatAmount(data.statementVariance)}
			</p>
			<p>
				Book balance {formatAmount(data.bookBalance)} · unexplained difference{" "}
				{formatAmount(data.bookVariance)}
			</p>
			{(
				[
					["Deposits in transit", data.transit],
					["Outstanding withdrawals", data.checks],
					["Adjustments", data.adjustments],
				] as [string, BookLine[]][]
			).map(([name, rows]) => (
				<details key={name}>
					<summary>
						{name} · {rows.length} ·{" "}
						{formatAmount(total(rows.map((r) => r.amount)))}
					</summary>
					{rows.map((r) => (
						<p key={r.id}>
							{r.day} · {r.reference} · {formatAmount(r.amount)}
						</p>
					))}
				</details>
			))}
		</div>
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
export function Reconcile({ data, save, setup, scope, journal }: Workspace) {
	const finance = useQuery({
		queryKey: ["finance", scope],
		queryFn: () => getFinance(),
		gcTime: 0,
		retry: false,
	});
	const [account, setAccount] = useState("");
	const [draft, setDraft] = useState<Reconciliation>();
	const [message, setMessage] = useState("");
	const [selected, setSelected] = useState<string[]>([]);
	const [current, setCurrent] = useState("");
	const preview = useQuery({
		queryKey: ["reconciliation", scope, draft],
		enabled: !!draft,
		queryFn: () => (draft ? getStatement({ data: draft }) : null),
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
	const bank =
		finance.data.banks.find((b) => b.id === account) ?? finance.data.banks[0];
	if (!bank) return <p>Set up a bank register to reconcile a statement.</p>;
	const bankId = bank.id;
	const imports = finance.data.imports.filter(
		(r) => r.bankId === bankId && r.format !== "feed",
	);
	const details = preview.data?.result;
	const matched = new Set(draft?.matches.map((r) => r.transactionId));
	const focus =
		details?.result.bank.find((r) => r.id === current && !matched.has(r.id)) ??
		details?.result.unmatched[0];
	const lines = details?.result.book.filter((r) => !r.matched) ?? [];
	const suggestions = focus ? suggest(focus, lines) : [];
	const combined = total(
		lines.filter((l) => selected.includes(l.id)).map((l) => l.amount),
	);
	const choose = (lineIds: string[]) => {
		if (!draft || !focus) return;
		setDraft({
			...draft,
			matches: [...draft.matches, { transactionId: focus.id, lineIds }],
		});
		setSelected([]);
		setCurrent("");
	};
	return (
		<>
			<label className="block">
				Reconcile register
				<select
					className={input}
					value={bankId}
					onChange={(e) => {
						setAccount(e.target.value);
						setDraft(undefined);
						setSelected([]);
					}}
				>
					{finance.data.banks.map((b) => (
						<option key={b.id} value={b.id}>
							{setup.accounts.find((a) => a.id === b.accountId)?.name} ·{" "}
							{b.kind}
						</option>
					))}
				</select>
			</label>
			{!imports.length ? (
				<p>Import a CSV or OFX statement in Statements.</p>
			) : (
				<form
					className={card}
					key={bankId}
					onChange={() => setDraft(undefined)}
					onSubmit={(event) => {
						event.preventDefault();
						const f = new FormData(event.currentTarget);
						const parsed = reconciliation.safeParse({
							bankId,
							importId: value(f, "source"),
							startsOn: value(f, "from"),
							endsOn: value(f, "to"),
							opening: signedInput(value(f, "opening")),
							closing: signedInput(value(f, "closing")),
							matches: [],
						});
						if (!parsed.success) {
							setMessage("Check the dates and signed amounts.");
							return;
						}
						setMessage("");
						setSelected([]);
						setCurrent("");
						setDraft(parsed.data);
					}}
				>
					<label>
						Original statement
						<select name="source" className={input} required>
							<option value="">Select statement</option>
							{imports.map((r) => (
								<option key={r.id} value={r.id}>
									{r.createdAt.toLocaleString()} · {r.rowCount} rows ·{" "}
									{formatAmount(r.totalCents)}
								</option>
							))}
						</select>
					</label>
					<div className={grid}>
						<label>
							First date
							<input name="from" className={input} type="date" required />
						</label>
						<label>
							Last date
							<input
								name="to"
								className={input}
								type="date"
								required
								max={access.today}
							/>
						</label>
						<label>
							Statement opening (USD)
							<input name="opening" className={input} required />
						</label>
						<label>
							Statement closing (USD)
							<input name="closing" className={input} required />
						</label>
					</div>
					<button type="submit" className={primary}>
						Review statement
					</button>
				</form>
			)}
			{message && <p role="alert">{message}</p>}
			{draft && preview.isPending && <p role="status">Checking differences…</p>}
			{draft && preview.data?.error && <p role="alert">{preview.data.error}</p>}
			{draft && details && (
				<article className={card}>
					<Difference data={details.result} />
					<p>
						{details.result.unmatched.length} unmatched · {details.unresolved}{" "}
						duplicates to resolve · {details.missing} absent from source ·{" "}
						{details.outside} outside dates
					</p>
					{focus && (
						<>
							<label>
								Unmatched bank line
								<select
									className={input}
									value={focus.id}
									onChange={(e) => {
										setCurrent(e.target.value);
										setSelected([]);
									}}
								>
									{details.result.unmatched.map((r) => (
										<option key={r.id} value={r.id}>
											{r.day} · {r.description} · {formatAmount(r.amount)}
										</option>
									))}
								</select>
							</label>
							<p>
								{focus.day} · {focus.description} · {formatAmount(focus.amount)}
							</p>
							<h3 className="font-semibold">
								{suggestions.length > 1
									? "Several possible matches · review each"
									: "Suggested matches"}
							</h3>
							{suggestions.map((s) => (
								<button
									type="button"
									className={button}
									key={s.lines.map((l) => l.id).join("/")}
									onClick={() => choose(s.lines.map((l) => l.id))}
								>
									Match {s.lines[0].day} · {s.lines[0].reference} · amount{" "}
									{s.reasons.join(" · ")}
								</button>
							))}
							<details open={!suggestions.length}>
								<summary>
									Combine journal lines · {formatAmount(combined)}
								</summary>
								{lines
									.filter(
										(l) =>
											!focus.payoutEntry || l.entryId === focus.payoutEntry,
									)
									.map((l) => (
										<label className="block py-2" key={l.id}>
											<input
												type="checkbox"
												checked={selected.includes(l.id)}
												onChange={(e) =>
													setSelected(
														e.target.checked
															? [...selected, l.id]
															: selected.filter((i) => i !== l.id),
													)
												}
											/>{" "}
											{l.day} · {l.type} · {l.reference} ·{" "}
											{formatAmount(l.amount)}
										</label>
									))}
								<button
									type="button"
									className={button}
									disabled={!selected.length || combined !== focus.amount}
									onClick={() => choose(selected)}
								>
									Match selected lines
								</button>
							</details>
						</>
					)}
					{draft.matches.map((m) => (
						<p key={m.transactionId}>
							{
								details.result.bank.find((l) => l.id === m.transactionId)
									?.description
							}{" "}
							· {m.lineIds.length} matched{" "}
							<button
								type="button"
								className={button}
								onClick={() =>
									setDraft({
										...draft,
										matches: draft.matches.filter((v) => v !== m),
									})
								}
							>
								Undo match
							</button>
						</p>
					))}
					{access.correct && (
						<button
							type="button"
							disabled={!details.ready}
							className={primary}
							onClick={async () => {
								if (
									await save({
										action: "reconcile",
										id: crypto.randomUUID(),
										digest: details.digest,
										statement: draft,
									})
								)
									setDraft(undefined);
							}}
						>
							Complete reconciliation
						</button>
					)}
				</article>
			)}
			<h2 className="font-semibold">Completed statements</h2>
			{history
				.filter((h) => h.bankId === bankId)
				.map((r) => (
					<details className={card} id={"record-" + r.id} key={r.id}>
						<summary>
							{r.startsOn} – {r.endsOn} · {formatAmount(r.statement.closing)} ·{" "}
							{r.reopenedAt ? "Reopened" : "Complete"}
						</summary>
						<p>
							Opening {formatAmount(r.statement.opening)} · closed{" "}
							{r.createdAt.toLocaleString()} · {r.reason}
						</p>
						{access.export && (
							<a className={link} href={"/api/statements?id=" + r.importId}>
								Original statement
							</a>
						)}
						<Difference data={r.snapshot} />
						{r.snapshot.bank.map((b) => (
							<div key={b.id}>
								<p>
									{b.day} · {b.description} · {formatAmount(b.amount)}
								</p>
								{r.snapshot.book
									.filter((l) => l.matched === b.id)
									.map((l) => (
										<button
											className={button}
											type="button"
											key={l.id}
											onClick={() => journal(l.entryId)}
										>
											{l.reference} · {formatAmount(l.amount)}
										</button>
									))}
							</div>
						))}
						{!r.reopenedAt && access.approve && access.correct && (
							<Reopen target="reconciliation" save={save} id={r.id} />
						)}
					</details>
				))}
		</>
	);
}
