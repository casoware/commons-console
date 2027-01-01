import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { formatAmount } from "../accounting/journal";
import { Amount } from "../accounting/statement-line-view";
import { button, input, primary } from "../accounting/style";
import { card, value } from "../billing/controls";
import { EvidenceField } from "../documents/evidence-field";
import { Fees } from "./fees-view";
import { type Settlement, settlement, signedInput } from "./model";
import { getSettlement } from "./reports.functions";
import type { Workspace } from "./view";

const size = 50;
// Imported ledger rows settle together when the register equals a balance that
// the bank stated. The officer names what the balance rests on.
export function SettleImported({
	bankId,
	evidence,
	today,
	save,
}: {
	bankId: string;
	evidence: Parameters<typeof EvidenceField>[0]["options"];
	today: string;
	save: Workspace["save"];
}) {
	const [draft, setDraft] = useState<Settlement>();
	const [message, setMessage] = useState("");
	const [count, setCount] = useState(size);
	const preview = useQuery({
		queryKey: ["settlement", draft],
		enabled: !!draft,
		queryFn: () => (draft ? getSettlement({ data: draft }) : null),
		placeholderData: (previous) => previous,
		retry: false,
		gcTime: 0,
	});
	const result = draft ? preview.data?.result : undefined;
	const left = new Set(draft?.outstanding);
	const rows = [...(result?.lines ?? [])].reverse();
	return (
		<details className={card}>
			<summary className="cursor-pointer font-semibold">
				Settle imported history
			</summary>
			<form
				className="mt-3 space-y-3"
				onChange={() => setDraft(undefined)}
				onSubmit={(event) => {
					event.preventDefault();
					const f = new FormData(event.currentTarget);
					const parsed = settlement.safeParse({
						bankId,
						through: value(f, "through"),
						balance: signedInput(value(f, "balance").replace(/[$,]/g, "")),
						outstanding: [],
						evidenceId: value(f, "evidence") || undefined,
					});
					setMessage(parsed.success ? "" : "Check the date and the balance.");
					setDraft(parsed.data);
					setCount(size);
				}}
			>
				<p>
					Marks imported rows as cleared by the bank through a statement date.
					This works only if the register equals the balance of that statement.
				</p>
				<div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
					<label>
						Statement date
						<input
							className={input}
							type="date"
							name="through"
							max={today}
							required
						/>
					</label>
					<label>
						Balance on the statement (USD)
						<input
							className={`${input} text-right tabular-nums`}
							name="balance"
							required
						/>
					</label>
					<EvidenceField
						kind="statement"
						label="Bank’s statement"
						name="evidence"
						empty="None"
						options={evidence}
						className={input}
					/>
				</div>
				<button type="submit" className={button}>
					Compare with the register
				</button>
			</form>
			{message && <p role="alert">{message}</p>}
			{draft && preview.isPending && <p role="status">Comparing…</p>}
			{draft && preview.data?.error && <p role="alert">{preview.data.error}</p>}
			{draft && result && (
				<div className="mt-3 space-y-3">
					<dl className="max-w-md space-y-1">
						{(
							[
								["Balance before these rows", result.start],
								[
									`Imported rows to settle · ${result.settled.length}`,
									result.amount,
								],
								["Balance on the statement", draft.balance],
								["Difference", result.difference],
							] as const
						).map(([label, amount]) => (
							<div
								key={label}
								className={`grid grid-cols-[minmax(0,1fr)_auto] gap-3 ${label === "Difference" ? "border-t pt-1 font-semibold" : ""}`}
							>
								<dt>{label}</dt>
								<dd className="text-right tabular-nums">
									{formatAmount(amount)}
								</dd>
							</div>
						))}
					</dl>
					<details className="rounded-lg border p-3">
						<summary className="cursor-pointer">
							Rows · {result.lines.length}
							{left.size > 0 && ` · ${left.size} left outstanding`}
						</summary>
						<p className="mt-2">
							Mark the rows the bank had not seen by {draft.through}.
						</p>
						<div className="divide-y [&>*]:py-2">
							{rows.slice(0, count).map((row) => (
								<label key={row.id} className="flex items-start gap-2">
									<input
										type="checkbox"
										className="mt-1"
										checked={left.has(row.id)}
										onChange={(event) =>
											setDraft({
												...draft,
												outstanding: event.target.checked
													? [...draft.outstanding, row.id]
													: draft.outstanding.filter((id) => id !== row.id),
											})
										}
									/>
									<span className="min-w-0 grow">
										<Amount day={row.day} amount={row.amount}>
											{row.reference}
										</Amount>
									</span>
								</label>
							))}
						</div>
						{rows.length > count && (
							<button
								type="button"
								className={button}
								onClick={() => setCount(count + size)}
							>
								Show more
							</button>
						)}
					</details>
					<Fees rows={result.lines} />
					{result.difference ? (
						<p>
							The register does not equal this balance, so nothing can be
							settled. Look for a missing or repeated row, or mark the rows
							still outstanding.
						</p>
					) : (
						<form
							className="space-y-3"
							onSubmit={async (event) => {
								event.preventDefault();
								const basis = value(new FormData(event.currentTarget), "basis");
								if (
									await save({
										action: "settle",
										id: crypto.randomUUID(),
										settlement: draft,
										basis,
										digest: result.digest,
									})
								)
									setDraft(undefined);
								else void preview.refetch();
							}}
						>
							<label className="block">
								What this rests on
								<input
									className={input}
									name="basis"
									required
									maxLength={240}
									placeholder="For example the bank statement and who compared it"
								/>
							</label>
							<button
								type="submit"
								className={primary}
								disabled={preview.isFetching || !result.settled.length}
							>
								Settle {result.settled.length}{" "}
								{result.settled.length === 1 ? "row" : "rows"}
							</button>
						</form>
					)}
				</div>
			)}
		</details>
	);
}
