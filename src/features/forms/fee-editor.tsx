import { useState } from "react";
import { formatAmount } from "../accounting/journal";
import type { Field } from "../site/input";
import { field } from "../site/published";
import { type Fee, gates, payers } from "./fee";

type Form = { fee?: Fee | null; fields: Field[] };
export function FeeText({ fee, fields }: Form) {
	if (!fee) return null;
	return (
		<p className="rounded-md border p-3 text-sm">
			{payers[fee.payer]} · {formatAmount(fee.rate)}{" "}
			{fee.units
				? `per unit of ${fields.find((f) => f.id === fee.units)?.label} (positive whole units)`
				: "fixed fee"}{" "}
			·{" "}
			{fee.due === "issue"
				? "Due on issue"
				: "Due on the date set at invoicing"}{" "}
			·{" "}
			{fee.unlock === "none"
				? gates.none
				: `${gates[fee.unlock]} requires payment`}
		</p>
	);
}
export function FeeEditor({
	fee,
	fields,
	closing,
}: Form & { closing: boolean }) {
	const [enabled, setEnabled] = useState(!!fee);
	return (
		<fieldset className="grid min-w-0 gap-3 rounded-lg border p-3">
			<label>
				<input
					type="checkbox"
					checked={enabled}
					name="charge"
					onChange={(e) => setEnabled(e.target.checked)}
				/>{" "}
				Charge a fee
			</label>
			{enabled && (
				<div className="grid min-w-0 gap-3 sm:grid-cols-2">
					<label>
						Rate (USD)
						<input
							className={field}
							required
							inputMode="decimal"
							name="rate"
							defaultValue={fee ? (fee.rate / 100).toFixed(2) : ""}
						/>
					</label>
					<label>
						Calculation
						<select
							className={field}
							name="units"
							defaultValue={fee?.units ?? ""}
						>
							<option value="">Fixed</option>
							{fields
								.filter((f) => f.required && !f.when && f.type === "number")
								.map((f) => (
									<option key={f.id} value={f.id}>
										Per unit of {f.label}
									</option>
								))}
						</select>
					</label>
					<label>
						Payer
						<select
							className={field}
							required
							name="payer"
							defaultValue={fee?.payer ?? ""}
						>
							<option disabled value="">
								Choose
							</option>
							{Object.entries(payers).map(([k, v]) => (
								<option key={k} value={k}>
									{v}
								</option>
							))}
						</select>
					</label>
					<label>
						Due
						<select
							className={field}
							required
							name="due"
							defaultValue={fee?.due ?? ""}
						>
							<option disabled value="">
								Choose
							</option>
							<option value="issue">On issue</option>
							<option value="date">Date set at invoicing</option>
						</select>
					</label>
					<label>
						Payment unlocks
						<select
							className={field}
							required
							name="unlock"
							defaultValue={fee?.unlock ?? ""}
						>
							<option disabled value="">
								Choose
							</option>
							{Object.entries(gates)
								.filter(([k]) => closing || k === "none" || k === "approve")
								.map(([k, v]) => (
									<option key={k} value={k}>
										{v}
									</option>
								))}
						</select>
					</label>
				</div>
			)}
		</fieldset>
	);
}
