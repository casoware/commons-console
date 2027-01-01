import { Link } from "@tanstack/react-router";
import { button, input, secondary } from "#/features/account/security";
import { Correspondence } from "#/features/correspondence/panel";
import { HeldNotice } from "#/features/outbound/limited";
import { heldText, statusText } from "#/features/outbound/model";
import type { Editing } from "./compose";
import { addresses } from "./input";
import {
	EventLine,
	MessageText,
	NoteCard,
	Presence,
	timeline,
	who,
} from "./timeline";
import {
	Assignee,
	type Box,
	type Detail,
	field,
	type Inbox,
	type Message,
	minor,
	panel,
	row,
	split,
	stamp,
	stateHint,
	states,
	type Update,
} from "./view";

type Props = {
	canDraftPayable: boolean;
	// The account that is signed in.
	me: string;
	detail: Detail;
	box: Box;
	people: Inbox["people"];
	update: Update;
	release: (heldId: string) => void;
	edit: (e: Editing) => void;
	// The draft in the editor, which shows it already.
	editing?: string;
	writing: boolean;
	hint: number;
	leave: () => void;
};
export function Conversation(props: Props) {
	const { me, detail, box, people, update, writing, hint, leave } = props;
	const { thread, drafting } = detail;
	const revision = { threadId: thread.id, version: thread.version };
	const deadline = thread.followUp;
	const change = (more: {
		assignedTo?: string | null;
		state?: typeof thread.state;
	}) => void update({ kind: "triage", threadIds: [thread.id], ...more });
	const able = people.some((p) => p.id === me && p.eligible);
	return (
		<div className="grid min-w-0 gap-3 [overflow-wrap:anywhere]">
			<header className="grid gap-1">
				<p className={minor}>{box.title}</p>
				<h2 className="text-lg font-semibold">{thread.subject}</h2>
			</header>
			{box.view && (
				<>
					<div className={panel}>
						<div className="flex flex-wrap items-end gap-3">
							<Assignee
								disabled={box.retired}
								value={thread.assignedTo}
								people={people}
								pick={(assignedTo) => change({ assignedTo })}
							/>
							{thread.assignedTo !== me && able && !box.retired && (
								<button
									type="button"
									className={secondary}
									onClick={() => change({ assignedTo: me })}
								>
									Assign to me
								</button>
							)}
							<label className="min-w-32" title={stateHint}>
								Status
								<select
									className={input}
									value={thread.state}
									disabled={box.retired}
									onChange={(e) =>
										change({ state: e.target.value as typeof thread.state })
									}
								>
									{Object.entries(states).map(([id, title]) => (
										<option key={id} value={id}>
											{title}
										</option>
									))}
								</select>
							</label>
						</div>
						{thread.assignedTo && !thread.taken && (
							<p role="alert">
								The person this is assigned to can no longer answer. It is
								listed as unassigned.
							</p>
						)}
						<div className={row}>
							<label title="You get a notice when a message arrives or a colleague answers.">
								<input
									type="checkbox"
									checked={thread.following}
									onChange={(e) =>
										update({
											kind: "follow",
											threadId: thread.id,
											following: e.target.checked,
										})
									}
								/>{" "}
								Follow
							</label>
							<button
								type="button"
								className={secondary}
								onClick={async () => {
									if (await update({ kind: "mark", ...revision, read: false }))
										leave();
								}}
							>
								Mark unread
							</button>
							{thread.priority && <strong>Priority</strong>}
							{thread.tags.map((tag) => (
								<span key={tag} className="rounded-full border px-2 text-xs">
									{tag}
								</span>
							))}
							{deadline && (
								<span className={minor}>Follow up {stamp(deadline)}</span>
							)}
						</div>
						{!box.retired && (
							<Details thread={thread} revision={revision} update={update} />
						)}
					</div>
					<Correspondence kind="thread" id={thread.id} />
					<Presence threadId={thread.id} writing={writing} hint={hint} />
					{drafting.length > 0 && (
						<p className={minor}>
							{new Intl.ListFormat("en-US").format(drafting)}{" "}
							{drafting.length === 1 ? "has" : "have"} an unsent answer.
						</p>
					)}
				</>
			)}
			{timeline(detail).map((entry) =>
				"event" in entry ? (
					<EventLine key={entry.event.id} event={entry.event} />
				) : "note" in entry ? (
					<NoteCard key={entry.note.id} note={entry.note} />
				) : entry.message.id === props.editing ? null : (
					<MessageCard key={entry.message.id} m={entry.message} {...props} />
				),
			)}
			{box.view && !box.retired && (
				<form
					className="grid min-w-0 gap-2 rounded-xl border border-dashed border-warning bg-warning/10 p-4"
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
						Internal note · never sent, only readers of this mailbox see it
						<textarea
							name="note"
							required
							rows={2}
							className={input}
							maxLength={20000}
						/>
					</label>
					<button className={`${secondary} justify-self-start`} type="submit">
						Add note
					</button>
				</form>
			)}
		</div>
	);
}

function Details({
	thread,
	revision,
	update,
}: {
	thread: Detail["thread"];
	revision: { threadId: string; version: number };
	update: Update;
}) {
	const deadline = thread.followUp;
	return (
		<details>
			<summary className="cursor-pointer">
				Tags, priority and follow-up date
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
						assignedTo: thread.assignedTo,
						state: thread.state,
						priority: d.has("priority"),
						tags: addresses(field(d, "tags")),
						followUp: date ? new Date(date).toISOString() : null,
					});
				}}
			>
				<div className={split}>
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
											deadline.getTime() - deadline.getTimezoneOffset() * 60000,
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
					<button type="submit" className={secondary}>
						Save
					</button>
				</div>
			</form>
		</details>
	);
}

function MessageCard({
	m,
	detail,
	box,
	canDraftPayable,
	update,
	release,
	edit,
}: Props & { m: Message }) {
	const { thread, attachments } = detail;
	const history = detail.history.filter((h) => h.messageId === m.id);
	const heldId = history.at(-1)?.heldId;
	const latest = { boxId: box.id, version: thread.messageVersion };
	const draft = m.status === "draft";
	const received = m.status === "received";
	const permission = m.replyToId ? box.view && box.reply : box.send;
	const stale = thread.messageVersion !== m.threadVersion;
	const limited = m.status === "restricted";
	const review =
		limited || ["held", "failed", "partial", "uncertain"].includes(m.status);
	return (
		<article
			className={`${panel} ${received ? "" : "border-l-4 border-l-primary"}`}
		>
			<div>
				<div className={row}>
					<strong>
						{m.bounce
							? "Returned mail"
							: received || !m.author
								? m.sender
								: who(m)}
					</strong>
					{!received && (
						<span className="rounded-full border px-2 text-xs">
							{draft ? "Your draft" : statusText(m.status)}
						</span>
					)}
					<span className={minor}>{stamp(m.receivedAt)}</span>
				</div>
				<p className={minor}>
					{received && !m.bounce ? "" : `From ${m.sender} · `}To{" "}
					{m.recipients.join(", ")}
					{m.cc.length > 0 && ` · Cc ${m.cc.join(", ")}`}
					{m.bcc.length > 0 &&
						` · Bcc ${m.bcc.join(", ")}, hidden from the others`}
				</p>
				{m.subject !== thread.subject && <p className={minor}>{m.subject}</p>}
			</div>
			{m.bounced.length > 0 && (
				<p role="alert">
					Not delivered to {m.bounced.join(", ")}. The mail was returned.
				</p>
			)}
			{limited && (
				<div role="alert" className="border-l-4 border-l-warning pl-3">
					<p>{heldText} Nobody has received this message.</p>
					{heldId ? (
						<button
							type="button"
							className={`${secondary} mt-2`}
							onClick={() => release(heldId)}
						>
							Release it
						</button>
					) : (
						<p className={minor}>
							An administrator can release it under Operations.
						</p>
					)}
				</div>
			)}
			<MessageText message={m} />
			{m.sentCopy === "failed" && (
				<p className={minor}>
					The mail provider did not accept a copy for its Sent folder. The
					message itself was sent.
				</p>
			)}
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
			{history.length > 0 && (
				<details>
					<summary className={`${minor} cursor-pointer`}>Delivery</summary>
					{history.map((h) => (
						<p className={minor} key={h.id}>
							{stamp(h.createdAt)} · {who(h)} · {statusText(h.outcome)} ·{" "}
							{h.accepted} accepted
						</p>
					))}
				</details>
			)}
			{box.view && (received || m.status === "sent") && (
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
							onClick={() => edit({ boxId: box.id, source: m, forward: true })}
						>
							Forward
						</button>
					)}
					{received && canDraftPayable && (
						<Link
							className={secondary}
							to="/app/vendors"
							search={{ message: m.id }}
						>
							Draft payable from message
						</Link>
					)}
				</div>
			)}
			{draft && permission && m.mine && (
				<>
					<HeldNotice addresses={[...m.recipients, ...m.cc, ...m.bcc]} />
					{stale && (
						<p role="alert" className="border-l-4 border-l-warning pl-3">
							Somebody answered or a new message arrived since you wrote this.
							Read the conversation above before you send it.
						</p>
					)}
					<div className={row}>
						<button
							type="button"
							className={button}
							disabled={box.syncState === "unconfigured"}
							onClick={() =>
								update({
									kind: "send",
									messageId: m.id,
									version: m.draftVersion,
									seen: stale ? thread.messageVersion : undefined,
									state: "waiting",
								})
							}
						>
							{stale ? "I have read it. Send" : "Send"}
						</button>
						<button
							type="button"
							className={secondary}
							onClick={() =>
								edit({
									boxId: box.id,
									version: m.threadVersion,
									source: m,
								})
							}
						>
							Edit draft
						</button>
						<button
							type="button"
							className={secondary}
							onClick={() =>
								update({
									kind: "discard",
									messageId: m.id,
									version: m.draftVersion,
								})
							}
						>
							Discard draft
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
							? "Nobody received this message. You can take it back."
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
										update({ kind: "review", messageId: m.id, disposition })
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
}
