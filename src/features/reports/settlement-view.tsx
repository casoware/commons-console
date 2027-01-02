import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { Hint } from "#/components/hint";
import {
	dollars,
	Figures,
	FormDialog,
	text,
	useDialogSave,
} from "../accounting/parts";
import { Rows } from "../accounting/rows";
import { button, input } from "../accounting/style";
import { EvidenceField } from "../documents/evidence-field";
import { type Settlement, settlement, signedInput } from "./model";
import { getSettlement, saveFinancial } from "./reports.functions";

/**
 * Imported entries from before settle together, when the books equal a balance
 * that the bank stated. The officer names what the balance rests on.
 */
export function SettleImported({
	bankId,
	name,
	evidence,
	today,
	close,
}: {
	bankId: string;
	name: string;
	evidence: Parameters<typeof EvidenceField>[0]["options"];
	today: string;
	close: () => void;
}) {
	const [draft, setDraft] = useState<Settlement>();
	const [id] = useState(() => crypto.randomUUID());
	const save = useDialogSave();
	const preview = useQuery({
		queryKey: ["settlement", draft],
		enabled: !!draft,
		queryFn: () => (draft ? getSettlement({ data: draft }) : null),
		placeholderData: (previous) => previous,
		retry: false,
		gcTime: 0,
	});
	const result = draft ? preview.data?.result : undefined;
	const ready = !!result && !result.difference && result.settled.length > 0;
	return (
		<FormDialog
			wide
			title={`Settle imported entries · ${name}`}
			submit={result ? `Settle ${result.settled.length} entries` : "Compare"}
			disabled={!!draft && (!ready || preview.isFetching)}
			close={close}
			save={async (fields) => {
				if (draft && result)
					return save(() =>
						saveFinancial({
							data: {
								action: "settle",
								id,
								settlement: draft,
								basis: text(fields, "basis"),
								digest: result.digest,
							},
						}),
					);
				const parsed = settlement.safeParse({
					bankId,
					through: text(fields, "through"),
					balance: signedInput(text(fields, "balance").replace(/[$,]/g, "")),
					outstanding: [],
					evidenceId: text(fields, "evidence") || undefined,
				});
				if (!parsed.success) return "Check the date and the balance.";
				setDraft(parsed.data);
			}}
			stay={!draft}
		>
			{draft ? (
				<>
					{preview.data?.error && <p role="alert">{preview.data.error}</p>}
					{preview.isPending && <p role="status">Comparing…</p>}
					{result && (
						<>
							<Figures
								items={[
									{
										label: "Before these entries",
										value: dollars(result.start),
									},
									{
										label: `${result.settled.length} entries`,
										value: dollars(result.amount),
									},
									{
										label: `Bank, ${draft.through}`,
										value: dollars(draft.balance),
									},
									{
										label: "Difference",
										value: dollars(result.difference),
										alert: !!result.difference,
									},
								]}
							/>
							<p>
								Choose the entries that the bank had not seen by {draft.through}
								.
							</p>
							<div className="max-h-80 overflow-y-auto">
								<Rows
									label="Imported entries"
									rows={[...result.lines].reverse()}
									id={(row) => row.id}
									empty="None."
									chosen={{
										ids: draft.outstanding,
										change: (outstanding) =>
											setDraft({ ...draft, outstanding }),
										can: () => true,
										name: (row) => row.reference,
									}}
									columns={[
										{ title: "Date", value: (row) => row.day },
										{
											title: "Reference",
											value: (row) => row.reference,
											grows: true,
										},
										{
											title: "Amount",
											value: (row) => row.amount,
											show: (row) => dollars(row.amount),
											amount: true,
										},
									]}
								/>
							</div>
							{ready && (
								<label className="block">
									What this rests on
									<input
										className={input}
										name="basis"
										required
										maxLength={240}
										placeholder="For example the bank’s statement and who compared it"
									/>
								</label>
							)}
						</>
					)}
					<button
						type="button"
						className={button}
						onClick={() => setDraft(undefined)}
					>
						Other date or balance
					</button>
				</>
			) : (
				<>
					<div className="grid gap-3 sm:grid-cols-2">
						<label>
							Closing date of a statement
							<Hint>
								The imported entries through this day are marked as cleared, if
								the books equal the balance of that statement.
							</Hint>
							<input
								className={input}
								type="date"
								name="through"
								max={today}
								required
							/>
						</label>
						<label>
							Closing balance
							<input
								className={`${input} text-right tabular-nums`}
								name="balance"
								required
							/>
						</label>
					</div>
					<EvidenceField
						kind="statement"
						label="Statement of the bank"
						name="evidence"
						empty="None"
						options={evidence}
						className={input}
					/>
				</>
			)}
		</FormDialog>
	);
}
