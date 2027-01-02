import { useState } from "react";
import { toast } from "sonner";
import { formatAmount } from "../accounting/journal";
import { FormDialog, text } from "../accounting/parts";
import { input } from "../accounting/style";
import { useRereadMoney } from "../billing/controls";
import { total } from "../billing/model";
import type { LateCharge as Charge } from "./late.server";
import { collectionAction, removalCauses } from "./model";
import { saveCollections } from "./payments.functions";

type Line = {
	id: string;
	day: string;
	cents: number;
	remaining?: number;
	// Named for a month by somebody, or carried over from the earlier system.
	month?: string | null;
	carriedFrom?: string | null;
	removedOn: string | null;
	reason: string | null;
	// Who took it back. Nobody means the rule did.
	remover?: string | null;
};
/** The late charges of an invoice. One that was taken back stays, struck through. */
export function LateLines({
	lines,
	standing = [],
	allowed = false,
	column = false,
}: {
	lines: Line[];
	standing?: Charge[];
	allowed?: boolean;
	// The amounts stand in a column of their own, at the end.
	column?: boolean;
}) {
	return lines.map((line) => {
		const charge = standing.find((one) => one.id === line.id);
		const text = [
			`Late charge ${line.day}`,
			line.month && `for ${line.month}`,
			line.carriedFrom && "carried over",
			!column && formatAmount(line.cents),
		]
			.filter(Boolean)
			.join(" · ");
		return (
			<div
				key={line.id}
				className="flex flex-wrap items-center gap-x-3 tabular-nums"
			>
				{line.removedOn ? (
					<p>
						<s>{text}</s> · Removed {line.removedOn}
						{line.remover !== undefined &&
							` by ${line.remover ?? "the late charge rule"}`}{" "}
						· {line.reason}
					</p>
				) : (
					<p>
						{text}
						{line.remaining !== undefined &&
							!(column && line.remaining === line.cents) &&
							` · ${line.remaining ? `${formatAmount(line.remaining)} open` : "Paid"}`}
					</p>
				)}
				{charge && <LateCharge charge={charge} allowed={allowed} />}
				{column && (
					<span className="ml-auto">
						{line.removedOn ? (
							<s>{formatAmount(line.cents)}</s>
						) : (
							formatAmount(line.cents)
						)}
					</span>
				)}
			</div>
		);
	});
}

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
				<button
					type="button"
					className="py-0.5 underline underline-offset-4"
					onClick={() => setOpen(true)}
				>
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
	const { paid } = charge;
	return (
		<FormDialog
			title={`Remove a late charge from ${charge.number}`}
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
				{charge.home} · {formatAmount(charge.cents)} · added {charge.day}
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
				<li>
					No other late charge is added for the installment due{" "}
					{charge.lateSince}
				</li>
				<li>
					The line stays on {charge.number}, struck through, with the reason
				</li>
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
				{cause === "other"
					? "Which reason, as the home reads it"
					: "Note, which the home can read (optional)"}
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
