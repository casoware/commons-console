import { useState } from "react";
import { toast } from "sonner";
import { formatAmount } from "../accounting/journal";
import { FormDialog, text } from "../accounting/parts";
import { button, input } from "../accounting/style";
import { useRereadMoney } from "../billing/controls";
import { total } from "../billing/model";
import type { LateCharge as Charge } from "./late.server";
import { collectionAction, removalCauses } from "./model";
import { saveCollections } from "./payments.functions";

/** A late charge that stands, and the one action that takes it back. */
export function LateCharge({
	charge,
	allowed,
}: {
	charge: Charge;
	allowed: boolean;
}) {
	const [open, setOpen] = useState(false);
	return (
		<div className="flex flex-wrap items-center gap-x-3 gap-y-1">
			{charge.due === 0 && (
				<span
					className="font-medium"
					title="The payment was received before this late charge applied"
				>
					Paid on time
				</span>
			)}
			{allowed && (
				<button type="button" className={button} onClick={() => setOpen(true)}>
					Remove this late charge
				</button>
			)}
			{open && <Removal charge={charge} close={() => setOpen(false)} />}
		</div>
	);
}

function Removal({ charge, close }: { charge: Charge; close: () => void }) {
	const reread = useRereadMoney();
	const [cause, setCause] = useState(charge.due === 0 ? "ontime" : "");
	const { paid, source } = charge;
	return (
		<FormDialog
			title={`Remove late charge ${charge.number}`}
			submit="Remove late charge"
			danger
			close={close}
			save={async (fields) => {
				const parsed = collectionAction.safeParse({
					action: "remove",
					id: charge.id,
					cause,
					note: text(fields, "note") || undefined,
					paid: total(paid.map((row) => row.cents)),
				});
				if (!parsed.success) return "Choose a reason.";
				const { error, result } = await saveCollections({ data: parsed.data });
				if (!error) {
					toast.success(result);
					await reread();
				}
				return error;
			}}
		>
			<p>
				{charge.home} · {formatAmount(charge.cents)} · issued {charge.issuedOn}
			</p>
			<ul className="list-disc space-y-1 pl-5 tabular-nums">
				<li>{formatAmount(charge.cents)} is reversed in the books today</li>
				{paid.map((row, index) => (
					// biome-ignore lint/suspicious/noArrayIndexKey: what was paid has no identity here
					<li key={index}>
						{row.money
							? `${formatAmount(row.cents)} of ${row.reference} becomes credit of ${row.payer} for this home`
							: `${row.kind} of ${formatAmount(row.cents)}, ${row.reference}, is reversed`}
					</li>
				))}
				{source && !source.voided && (
					<li>
						No other late charge is added for what was late on {source.number}
					</li>
				)}
				<li>The invoice and its PDF stay, marked as removed</li>
			</ul>
			<label className="block">
				Reason
				<select
					required
					className={input}
					value={cause}
					onChange={(event) => setCause(event.target.value)}
				>
					<option value="">Choose a reason</option>
					{Object.entries(removalCauses).map(([id, label]) => (
						<option key={id} value={id}>
							{label}
						</option>
					))}
				</select>
			</label>
			<label className="block">
				{cause === "other" ? "Which reason" : "Note (optional)"}
				<input
					name="note"
					className={input}
					maxLength={80}
					required={cause === "other"}
				/>
			</label>
		</FormDialog>
	);
}
