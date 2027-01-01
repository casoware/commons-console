import { type ReactNode, useState } from "react";
import { formatAmount } from "#/features/accounting/journal";
import { button, input } from "#/features/accounting/style";
import type { Books, Screen } from "./controls";

type Payment = Books["imported"][number];
type Payers = Books["payers"];
export const nameless = (row: Payment) => !row.personId;

const tag = "rounded-md border px-1.5 py-0.5 text-xs whitespace-nowrap";
// One payment from before the move: who paid, what it settled and which ledger
// row holds the money.
export function ImportedPayment({
	row,
	home,
	payers,
	save,
	children,
}: {
	row: Payment;
	// Named in lists of several homes.
	home?: string;
	// Empty when the viewer may not correct it.
	payers: Payers;
	save: Screen["save"];
	children?: ReactNode;
}) {
	const [open, setOpen] = useState(false);
	const here = payers.filter((p) => p.propertyId === row.propertyId);
	const amount = row.amount ?? 0,
		applied = row.applied ?? 0;
	const who =
		row.payer ??
		(row.payerName
			? `${row.payerName}, not matched to a person`
			: "Payer not recorded");
	return (
		<li className="space-y-1 py-2">
			<p>
				<span className="tabular-nums">
					{row.date} · <strong>{formatAmount(amount)}</strong>
				</span>{" "}
				· {[home, who, row.label, row.reference].filter(Boolean).join(" · ")}{" "}
				<span className={tag}>Imported</span>
			</p>
			{row.details &&
				row.details !== `Paid by ${row.payerName ?? row.payer}` && (
					<p className="text-muted-foreground">{row.details}</p>
				)}
			{row.compared && (
				<p className="text-muted-foreground">
					{row.ledger
						? `In the ledger · ${row.ledger.date} · ${row.ledger.label} · ${formatAmount(row.ledger.amount ?? 0)}${row.ledgerBasis === "matched" ? " · matched by amount and date" : ""}`
						: "Not matched to a ledger row"}
				</p>
			)}
			{row.compared && (
				<p className="text-muted-foreground">
					{applied
						? `Applied to charges · ${formatAmount(applied)}${applied < amount ? ` · ${formatAmount(amount - applied)} kept as history` : ""}`
						: "Not applied to a charge"}
				</p>
			)}
			{!!row.fee && (
				<p className="text-muted-foreground">
					Processing fee · {formatAmount(row.fee)}
				</p>
			)}
			{here.length > 0 &&
				(open ? (
					<form
						className="flex flex-wrap items-end gap-2"
						onSubmit={async (event) => {
							event.preventDefault();
							const personId = String(
								new FormData(event.currentTarget).get("personId"),
							);
							if (await save({ action: "assign", ids: [row.id], personId }))
								setOpen(false);
						}}
					>
						<label>
							Paid by
							<select
								name="personId"
								className={input}
								required
								defaultValue={row.personId ?? ""}
							>
								<option value="">Choose a present or past owner</option>
								{here.map((p) => (
									<option key={p.id} value={p.id}>
										{p.name}
									</option>
								))}
							</select>
						</label>
						<button type="submit" className={button}>
							Save payer
						</button>
						<button
							type="button"
							className={button}
							onClick={() => setOpen(false)}
						>
							Cancel
						</button>
					</form>
				) : (
					<button
						type="button"
						className="text-primary underline underline-offset-2"
						onClick={() => setOpen(true)}
						aria-label={`${row.personId ? "Change" : "Record"} the payer of ${formatAmount(amount)} on ${row.date}`}
					>
						{row.personId ? "Change payer" : "Record payer"}
					</button>
				))}
			{children}
		</li>
	);
}
