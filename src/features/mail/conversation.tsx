import { Link } from "@tanstack/react-router";
import { button, input, secondary } from "#/features/account/security";
import { Correspondence } from "#/features/correspondence/panel";
import { HeldNotice } from "#/features/outbound/limited";
import { statusText } from "#/features/outbound/model";
import type { Editing } from "./compose";
import { addresses } from "./input";
import {
	Assignee,
	type Box,
	type Detail,
	field,
	type Inbox,
	minor,
	panel,
	row,
	split,
	stamp,
	type Update,
} from "./view";

export function Conversation({
	canDraftPayable,
	detail,
	box,
	people,
	userId,
	officeId,
	update,
	edit,
}: {
	canDraftPayable: boolean;
	detail: Detail;
	box: Box;
	people: Inbox["people"];
	userId: string;
	officeId: string | null;
	update: Update;
	edit: (e: Editing) => void;
}) {
	const { thread, internal, history, attachments, contents } = detail;
	const revision = { threadId: thread.id, version: thread.version };
	const latest = { boxId: box.id, version: thread.version };
	const deadline = thread.followUp;
	return (
		<div className="grid min-w-0 gap-4 [overflow-wrap:anywhere]">
			<header>
				<p className={minor}>{box.title}</p>
				<h2 className="text-lg font-semibold">{thread.subject}</h2>
			</header>
			{box.view && <Correspondence kind="thread" id={thread.id} />}
			{box.view && (
				<details className={panel}>
					<summary className="cursor-pointer">
						{thread.state} ·{" "}
						{people.find((p) => p.id === thread.assignedTo)?.name ??
							"Unassigned"}{" "}
						{deadline ? `· ${stamp(deadline)}` : ""} · Edit queue
					</summary>
					<form
						className="mt-3 grid min-w-0 gap-3"
						key={thread.version}
						onSubmit={(e) => {
							e.preventDefault();
							const d = new FormData(e.currentTarget);
							const date = field(d, "date");
							void update({
								kind: "assign",
								...revision,
								assignedTo: field(d, "assignedTo") || null,
								state: field(d, "state") as typeof thread.state,
								priority: d.has("priority"),
								tags: addresses(field(d, "tags")),
								followUp: date ? new Date(date).toISOString() : null,
							});
						}}
					>
						<div className={split}>
							<Assignee value={thread.assignedTo} people={people} />
							<label>
								Status
								<select
									name="state"
									className={input}
									defaultValue={thread.state}
								>
									<option value="open">Open</option>
									<option value="waiting">Waiting</option>
									<option value="resolved">Resolved</option>
								</select>
							</label>
							<label>
								Tags, comma separated
								<input
									name="tags"
									className={input}
									defaultValue={thread.tags.join(", ")}
								/>
							</label>
							<label>
								Follow up
								<input
									name="date"
									type="datetime-local"
									className={input}
									defaultValue={
										deadline
											? new Date(
													deadline.getTime() -
														deadline.getTimezoneOffset() * 60000,
												)
													.toISOString()
													.slice(0, 16)
											: ""
									}
								/>
							</label>
						</div>
						<div className={row}>
							<label>
								<input
									type="checkbox"
									name="priority"
									defaultChecked={thread.priority}
								/>{" "}
								Priority
							</label>
							<button type="submit" className={button}>
								Update queue
							</button>
						</div>
					</form>
				</details>
			)}
			{box.view && (
				<div className={row}>
					{[true, false].map((read) => (
						<button
							key={String(read)}
							type="button"
							className={secondary}
							onClick={() => update({ kind: "mark", ...revision, read })}
						>
							{read ? "Mark read" : "Mark unread"}
						</button>
					))}
				</div>
			)}
			{contents.map((m) => {
				const draft = m.status === "draft";
				const mine = m.actorId === userId && m.officeId === officeId;
				const permission = m.replyToId ? box.view && box.reply : box.send;
				const stale = thread.version !== m.threadVersion;
				const limited = m.status === "restricted";
				const review =
					limited ||
					["held", "failed", "partial", "uncertain"].includes(m.status);
				return (
					<article className={panel} key={m.id}>
						<div>
							<div className={row}>
								<strong>
									{m.bounce
										? "Bounce"
										: draft
											? "Draft preview"
											: statusText(m.status)}
								</strong>
								<span className={minor}>
									{stamp(m.receivedAt)} {m.author ? `· ${m.author}` : ""}
								</span>
							</div>
							<h3 className="mt-2 font-semibold">{m.subject}</h3>
							<p>From {m.sender}</p>
							<p>To {m.recipients.join(", ")}</p>
							{m.cc.length > 0 && <p>Cc {m.cc.join(", ")}</p>}
							{m.bcc.length > 0 && (
								<p>Bcc {m.bcc.join(", ")} · hidden from the others</p>
							)}
							{m.bounced.length > 0 && (
								<p role="alert">
									Not delivered to {m.bounced.join(", ")}. The mail was
									returned.
								</p>
							)}
							{m.sentCopy === "failed" && (
								<p className={minor}>
									The mail provider did not accept a copy for its Sent folder.
									The message itself was sent.
								</p>
							)}
						</div>
						<p className="max-h-96 overflow-auto whitespace-pre-wrap">
							{m.body}
						</p>
						{attachments
							.filter((f) => f.messageId === m.id)
							.map((f) => (
								<div key={f.id}>
									{box.view ? (
										<a
											className={secondary}
											href={`/api/mail-attachment?id=${f.id}`}
											download
										>
											{f.name}
										</a>
									) : (
										f.name
									)}{" "}
									· {f.bytes.toLocaleString()} bytes
								</div>
							))}
						{m.status === "received" && canDraftPayable && (
							<Link
								className={secondary}
								to="/app/vendors"
								search={{ message: m.id }}
							>
								Draft payable from message
							</Link>
						)}
						{history
							.filter((h) => h.messageId === m.id)
							.map((h) => (
								<p className={minor} key={h.id}>
									{stamp(h.createdAt)} · {h.author} · {statusText(h.outcome)} ·{" "}
									{h.accepted} accepted
								</p>
							))}
						{box.view && (m.status === "received" || m.status === "sent") && (
							<div className={row}>
								{box.reply && (
									<>
										<button
											type="button"
											className={secondary}
											onClick={() => edit({ ...latest, source: m })}
										>
											Reply
										</button>
										<button
											type="button"
											className={secondary}
											onClick={() => edit({ ...latest, source: m, all: true })}
										>
											Reply all
										</button>
									</>
								)}
								{box.send && !m.incomplete && (
									<button
										type="button"
										className={secondary}
										onClick={() =>
											edit({ boxId: box.id, source: m, forward: true })
										}
									>
										Forward
									</button>
								)}
							</div>
						)}
						{draft && permission && mine && (
							<>
								<HeldNotice addresses={[...m.recipients, ...m.cc, ...m.bcc]} />
								{stale && (
									<p role="alert">
										Conversation changed. Read the latest messages and edit this
										draft before sending.
									</p>
								)}
								<div className={row}>
									<button
										type="button"
										className={secondary}
										onClick={() => edit({ ...latest, source: m })}
									>
										Edit draft
									</button>
									<button
										type="button"
										className={button}
										disabled={stale || box.syncState === "unconfigured"}
										onClick={() =>
											update({
												kind: "send",
												messageId: m.id,
												version: m.draftVersion,
											})
										}
									>
										Send from {m.sender}
									</button>
								</div>
							</>
						)}
						{review && permission && box.view && (
							<details>
								<summary className="cursor-pointer font-semibold">
									Review delivery
								</summary>
								<p className="my-2">
									{limited
										? "Nobody received this message. An administrator can release it under Operations, or you can take it back."
										: "Check the provider’s delivery record before retrying. Some recipients may have received this message. For partial delivery, create a separate message to missing recipients."}
								</p>
								<div className={row}>
									{(["sent", "cancel", "retry"] as const).map((disposition) =>
										(disposition === "retry" && m.status === "partial") ||
										(disposition === "sent" && limited) ? null : (
											<button
												key={disposition}
												type="button"
												className={secondary}
												onClick={() =>
													update({
														kind: "review",
														messageId: m.id,
														disposition,
													})
												}
											>
												{disposition === "retry"
													? "Return to draft"
													: disposition === "cancel"
														? "Cancel message"
														: "Confirm sent"}
											</button>
										),
									)}
								</div>
							</details>
						)}
					</article>
				);
			})}
			{box.view && (
				<section className="grid min-w-0 gap-3 rounded-xl border border-dashed bg-muted p-4">
					<h3 className="font-semibold">Private notes</h3>
					{internal.map((note) => (
						<div key={note.id}>
							<p className={minor}>
								{note.name} · {stamp(note.createdAt)}
							</p>
							<p className="whitespace-pre-wrap">{note.body}</p>
						</div>
					))}
					<form
						className="space-y-2"
						onSubmit={async (e) => {
							e.preventDefault();
							const form = e.currentTarget;
							if (
								await update({
									kind: "note",
									...revision,
									body: field(new FormData(form), "note"),
								})
							)
								form.reset();
						}}
					>
						<label>
							Visible only to mailbox readers
							<textarea
								name="note"
								required
								className={input}
								maxLength={20000}
							/>
						</label>
						<button className={secondary} type="submit">
							Add private note
						</button>
					</form>
				</section>
			)}
		</div>
	);
}
