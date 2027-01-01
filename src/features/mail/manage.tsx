import { useState } from "react";
import { PageHeader } from "#/components/section";
import { button, input, secondary } from "#/features/account/security";
import { MailboxPeople } from "#/features/personal/mailbox-people";
import { Held } from "./held";
import { Connection } from "./setup";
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
	syncStatus,
	type Update,
} from "./view";
export function Manage({
	box,
	data,
	update,
	refresh,
}: {
	box: Box;
	data: Inbox;
	update: Update;
	refresh: () => Promise<unknown>;
}) {
	const [templates, setTemplates] = useState(
		box.templates.map((t) => ({ ...t, key: crypto.randomUUID() })),
	);
	const [copied, setCopied] = useState(false);
	return (
		<section className="grid min-w-0 max-w-3xl gap-5 text-sm">
			<PageHeader
				title={`${box.title} · Mailbox settings`}
				detail={box.address}
			/>
			<div className="grid min-w-0 gap-5">
				<div className={row}>
					<span>{syncStatus(box).text}</span>
					<button
						type="button"
						className={secondary}
						disabled={["unconfigured", "syncing"].includes(box.syncState)}
						onClick={() => update({ kind: "sync", mailboxId: box.id })}
					>
						Sync now
					</button>
				</div>
				<Held box={box} items={data.held} update={update} />
				<Connection box={box} refresh={refresh} />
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
							// Connecting turns this on. Saving must not turn it off again.
							key={String(box.autoSync)}
							type="checkbox"
							name="autoSync"
							defaultChecked={box.autoSync}
							disabled={box.syncState === "unconfigured"}
						/>{" "}
						Sync automatically every five minutes
					</label>
					<label>
						Text around the signature of whoever sends
						<textarea
							className={input}
							defaultValue={box.signature}
							name="signature"
							rows={5}
							placeholder={"{signature}\n\n{association}"}
							maxLength={5000}
						/>
						<span className={minor}>
							{"{signature}"} is the signature of the person. Without it, their
							signature comes first. {"{name}"}, {"{office}"}, {"{mailbox}"} and{" "}
							{"{association}"} are filled in.
						</span>
					</label>
					<p>
						Saved replies{" "}
						<span className={minor}>
							Short texts to insert in an answer. {"{name}"}, {"{office}"},{" "}
							{"{mailbox}"} and {"{association}"} are filled in.
						</span>
					</p>
					{templates.map((t) => (
						<fieldset className={panel} key={t.key}>
							<label>
								Name
								<input
									required
									name={t.key}
									className={input}
									defaultValue={t.name}
									maxLength={200}
								/>
							</label>
							<label>
								Text
								<textarea
									required
									className={input}
									name={`${t.key}Body`}
									rows={5}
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
								Remove saved reply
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
							Add saved reply
						</button>
						<button type="submit" className={button}>
							Save mailbox settings
						</button>
					</div>
				</form>
				<details>
					<summary className="cursor-pointer font-semibold">
						People: notices and signatures
					</summary>
					<div className="mt-3">
						<MailboxPeople box={box} />
					</div>
				</details>
				<div className={row}>
					<span className={minor}>Mailbox ID for the server command</span>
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
				{box.view && (
					<>
						<h3 className="font-semibold">Unresolved assignments</h3>
						{!data.summary.length && <p>No open or pending conversations.</p>}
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
							Offices and access. Automatic sync continues when officers change.
						</p>
					</>
				)}
			</div>
		</section>
	);
}
