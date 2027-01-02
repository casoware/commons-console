import { useState } from "react";
import { toast } from "sonner";
import { FormDialog, text } from "../accounting/parts";
import { button, input } from "../accounting/style";
import { useRereadMoney } from "../billing/controls";
import { collectionAction, type Hold, holds } from "./model";
import { saveCollections } from "./payments.functions";

/** Why an invoice is left out of reminders and late charges. */
export const excludedText = (why: string) => holds[why as Hold] ?? why;

/** Puts an invoice on hold, or lets reminders and late charges apply again. */
export function HoldButton({
	id,
	number,
	held,
}: {
	id: string;
	number: string;
	held: boolean;
}) {
	const [open, setOpen] = useState(false);
	const reread = useRereadMoney();
	return (
		<>
			<button type="button" className={button} onClick={() => setOpen(true)}>
				{held ? "Change the hold" : "Put on hold"}
			</button>
			{open && (
				<FormDialog
					title={`Reminders and late charges of ${number}`}
					submit="Record"
					close={() => setOpen(false)}
					save={async (fields) => {
						const parsed = collectionAction.safeParse({
							action: "hold",
							id,
							kind: text(fields, "kind"),
							reason: text(fields, "reason"),
						});
						if (!parsed.success) return "Enter a reason.";
						const { error, result } = await saveCollections({
							data: parsed.data,
						});
						if (!error) {
							toast.success(result ?? "Saved.");
							await reread();
						}
						return error;
					}}
				>
					<label className="block">
						What applies
						<select
							className={input}
							name="kind"
							defaultValue={held ? "release" : "dispute"}
							title="The first three also stop reminders. A late charge that was issued stays until it is removed."
						>
							{Object.entries(holds)
								.filter(([kind]) => held || kind !== "release")
								.map(([kind, label]) => (
									<option key={kind} value={kind}>
										{label}
									</option>
								))}
						</select>
					</label>
					<label className="block">
						Reason or agreement
						<input className={input} name="reason" required maxLength={200} />
					</label>
				</FormDialog>
			)}
		</>
	);
}
