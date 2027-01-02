import { useState } from "react";
import { toast } from "sonner";
import { formatAmount } from "../accounting/journal";
import { FormDialog, text } from "../accounting/parts";
import { input } from "../accounting/style";
import { HeldNotice } from "../outbound/limited";
import {
	collectionAction,
	justReminded,
	type Reminded,
	remindedDay,
} from "../payments/model";
import { saveCollections } from "../payments/payments.functions";
import { useRereadMoney } from "./controls";

const count = (n: number, word: string) =>
	`${n} ${n === 1 ? word : `${word}s`}`;
/** The day of a reminder, for a column. */
export const remindedOn = (last: Reminded) => (
	<span
		className="whitespace-nowrap"
		title={`Last reminder ${remindedText(last)}`}
	>
		{remindedDay(last)}
	</span>
);
/** How and when somebody was reminded, in words. */
export const remindedText = (last: Reminded) =>
	last.on
		? `on paper, mailed ${last.on}`
		: `${last.cycle ? "automatically " : ""}by email, ${last.at.toLocaleString([], { dateStyle: "medium", timeStyle: "short" })}${last.held ? ", held because mail is limited" : ""}`;

type Row = {
	id: string;
	number: string;
	home?: string | null;
	remaining: number;
	email?: string | null;
	reminded: Reminded | null;
};
/**
 * Sends a reminder of each invoice, or records the ones on paper. Who was
 * reminded today or yesterday is left out, unless somebody says otherwise.
 */
export function Remind({
	method,
	rows,
	aside = 0,
	today,
	close,
	done,
}: {
	method: "email" | "postal";
	rows: Row[];
	// Invoices that were chosen and get no reminder.
	aside?: number;
	today: string;
	close: () => void;
	done: () => void;
}) {
	const reread = useRereadMoney();
	const [again, setAgain] = useState(false);
	const recent = rows.filter(
		(row) => row.reminded && justReminded(row.reminded, today),
	);
	const going = again ? rows : rows.filter((row) => !recent.includes(row));
	return (
		<FormDialog
			title={method === "email" ? "Email a reminder" : "Record paper reminders"}
			submit={`${method === "email" ? "Send" : "Record"} ${count(going.length, "reminder")}`}
			disabled={!going.length}
			close={close}
			save={async (fields) => {
				const told: string[] = [];
				// The server takes so many at a time.
				for (let start = 0; start < going.length; start += 200) {
					const { result, error } = await saveCollections({
						data: collectionAction.parse({
							action: "follow",
							ids: going.slice(start, start + 200).map((row) => row.id),
							method,
							sentOn: text(fields, "on") || undefined,
						}),
					});
					if (error) return error;
					if (result) told.push(result);
				}
				toast.success(told.join(" · "));
				await reread();
				done();
			}}
		>
			<p>
				{count(rows.length, "invoice")} past due,{" "}
				{formatAmount(rows.reduce((n, row) => n + row.remaining, 0))}
				{aside > 0 &&
					`. ${count(aside, "other invoice")} of these homes ${aside === 1 ? "is" : "are"} not due, on hold or left without reminders`}
				.
			</p>
			{recent.length > 0 && (
				<div className="space-y-2 border-l-4 border-primary px-3 py-1">
					<p>Reminded today or yesterday:</p>
					<ul className="max-h-40 overflow-y-auto">
						{recent.map((row) => (
							<li key={row.id}>
								{[row.home, row.number].filter(Boolean).join(" · ")} ·{" "}
								{row.reminded && remindedText(row.reminded)}
							</li>
						))}
					</ul>
					<label className="flex items-center gap-2">
						<input
							type="checkbox"
							checked={again}
							onChange={(event) => setAgain(event.target.checked)}
						/>
						Remind {recent.length === 1 ? "this one" : "these"} again
					</label>
				</div>
			)}
			{method === "email" ? (
				<HeldNotice
					separate
					addresses={going.flatMap((row) => row.email ?? [])}
				/>
			) : (
				<label className="block">
					Mailed on
					<input
						type="date"
						name="on"
						required
						max={today}
						defaultValue={today}
						className={input}
					/>
				</label>
			)}
		</FormDialog>
	);
}
