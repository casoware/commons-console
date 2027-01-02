import { DialogButton, DialogForm } from "#/components/dialog";
import { input, secondary } from "#/features/account/security";
import { reasonText } from "./health";
import {
	type Box,
	field,
	type Inbox,
	minor,
	row,
	stamp,
	type Update,
} from "./view";

const size = (bytes: number) =>
	bytes < 1048576
		? `${Math.ceil(bytes / 1024).toLocaleString()} KB`
		: `${Math.ceil(bytes / 1048576).toLocaleString()} MB`;

export function Held({
	box,
	items,
	update,
}: {
	box: Box;
	items: Inbox["held"];
	update: Update;
}) {
	if (!items.length) return null;
	return (
		<section className="grid min-w-0 gap-3 border-t pt-3">
			<h3 className="font-semibold">Messages set aside ({box.held})</h3>
			<p className={minor}>
				These could not be imported. They are still at your mail provider. Read
				them there.
			</p>
			<ul className="grid gap-3">
				{items.map((item) => (
					<li key={item.id} className="grid gap-2 border-t pt-3">
						<div>
							<p>
								{item.subject ?? "(No subject available)"}
								{item.sender ? ` · from ${item.sender}` : ""}
							</p>
							<p className={minor}>
								{item.folder === "sent" ? "Sent" : "Inbox"}
								{item.receivedAt ? ` · ${stamp(item.receivedAt)}` : ""}
								{item.bytes ? ` · ${size(item.bytes)}` : ""}
							</p>
							<p>{reasonText(item.reason)}</p>
						</div>
						<div className={row}>
							<button
								type="button"
								className={secondary}
								disabled={item.state === "retry"}
								onClick={() =>
									update({
										kind: "retryHeld",
										mailboxId: box.id,
										itemId: item.id,
									})
								}
							>
								{item.state === "retry"
									? "Trying again with the next sync"
									: "Try again"}
							</button>
							<DialogButton label="Dismiss">
								<DialogForm
									label="Dismiss"
									save={(d) =>
										update({
											kind: "dismissHeld",
											mailboxId: box.id,
											itemId: item.id,
											reason: field(d, "reason"),
										})
									}
								>
									<p>{item.subject ?? "(No subject available)"}</p>
									<label>
										Reason to dismiss
										<input
											name="reason"
											required
											maxLength={200}
											className={input}
										/>
									</label>
								</DialogForm>
							</DialogButton>
						</div>
					</li>
				))}
			</ul>
		</section>
	);
}
