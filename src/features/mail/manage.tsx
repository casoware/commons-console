import { useState } from "react";
import { button, input, secondary } from "#/features/account/security";
import {
	Assignee,
	type Box,
	field,
	type Inbox,
	minor,
	panel,
	row,
	split,
	stamp,
	type Update,
} from "./view";
export function Manage({
	box,
	data,
	update,
}: {
	box: Box;
	data: Inbox;
	update: Update;
}) {
	const [templates, setTemplates] = useState(
		box.templates.map((t) => ({ ...t, key: crypto.randomUUID() })),
	);
	const [copied, setCopied] = useState(false);
	return (
		<details className={panel}>
			<summary className="cursor-pointer font-semibold">
				{box.title} · Mailbox settings and handoff
			</summary>
			<div className="mt-4 grid min-w-0 gap-4">
				<div className={row}>
					<code>{box.id}</code>
					<button
						type="button"
						className={secondary}
						onClick={async () => {
							await navigator.clipboard.writeText(box.id);
							setCopied(true);
						}}
					>
						{copied ? "Copied" : "Copy ID"}
					</button>
				</div>
				<div className={row}>
					<span>
						Sync {box.syncState}
						{box.lastSync ? ` · Last completed ${stamp(box.lastSync)}` : ""}
					</span>
					<button
						type="button"
						className={secondary}
						disabled={["unconfigured", "syncing"].includes(box.syncState)}
						onClick={() => update({ kind: "sync", mailboxId: box.id })}
					>
						Sync now
					</button>
				</div>
				{box.syncState === "unconfigured" && (
					<p>Give the mailbox ID to your installer to connect IMAP and SMTP.</p>
				)}
				<form
					className="grid min-w-0 gap-3"
					onSubmit={(e) => {
						e.preventDefault();
						const d = new FormData(e.currentTarget);
						void update({
							kind: "settings",
							mailboxId: box.id,
							signature: field(d, "signature"),
							autoSync: d.has("autoSync"),
							templates: templates.map(({ key }) => ({
								name: field(d, key),
								body: field(d, `${key}Body`),
							})),
						});
					}}
				>
					<label>
						<input
							type="checkbox"
							name="autoSync"
							defaultChecked={box.autoSync}
							disabled={box.syncState === "unconfigured"}
						/>{" "}
						Sync automatically under my current access
					</label>
					<label>
						Signature
						<textarea
							className={input}
							defaultValue={box.signature}
							name="signature"
							maxLength={5000}
						/>
					</label>
					{templates.map((t) => (
						<fieldset className={panel} key={t.key}>
							<label>
								Template name
								<input
									required
									name={t.key}
									className={input}
									defaultValue={t.name}
									maxLength={200}
								/>
							</label>
							<label>
								Template text
								<textarea
									required
									className={input}
									name={`${t.key}Body`}
									defaultValue={t.body}
									maxLength={30000}
								/>
							</label>
							<button
								type="button"
								className={secondary}
								onClick={() =>
									setTemplates(templates.filter((v) => v.key !== t.key))
								}
							>
								Remove template
							</button>
						</fieldset>
					))}
					<div className={row}>
						<button
							type="button"
							className={secondary}
							disabled={templates.length >= 25}
							onClick={() =>
								setTemplates([
									...templates,
									{ key: crypto.randomUUID(), name: "", body: "" },
								])
							}
						>
							Add template
						</button>
						<button type="submit" className={button}>
							Save mailbox settings
						</button>
					</div>
				</form>
				{box.view && (
					<>
						<h3 className="font-semibold">Unresolved assignments</h3>
						{!data.summary.length && <p>No open or waiting conversations.</p>}
						{data.summary.map((group) => {
							const person = data.people.find((p) => p.id === group.id);
							return (
								<form
									key={group.id ?? "none"}
									className={split}
									onSubmit={(e) => {
										e.preventDefault();
										if (group.id)
											void update({
												kind: "handoff",
												mailboxId: box.id,
												from: group.id,
												to:
													field(new FormData(e.currentTarget), "assignedTo") ||
													null,
											});
									}}
								>
									<div>
										{person?.name ?? "Unassigned"} · {group.count}{" "}
										{person && !person.eligible ? "· coverage needed" : ""}
										<p className={minor}>
											{group.next
												? `Next follow-up ${stamp(group.next)}`
												: "No follow-up date"}
										</p>
									</div>
									{group.id && (
										<div className={row}>
											<Assignee
												label="Transfer to"
												people={data.people.filter((p) => p.id !== group.id)}
											/>
											<button className={button} type="submit">
												Transfer
											</button>
										</div>
									)}
								</form>
							);
						})}
						<p className={minor}>
							Transfers keep follow-up dates. Change appointments and grants in
							Offices and access. Save settings under a current manager to take
							over automatic sync.
						</p>
					</>
				)}
			</div>
		</details>
	);
}
