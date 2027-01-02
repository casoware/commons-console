import {
	IconArrowLeft,
	IconBell,
	IconBellFilled,
	IconChevronDown,
	IconChevronUp,
	IconFlagFilled,
	IconLayoutSidebarRight,
	IconMailOpened,
	IconTag,
	IconUserPlus,
	IconX,
} from "@tabler/icons-react";
import { Link } from "@tanstack/react-router";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { Toolbar } from "#/components/section";
import { useKeys } from "#/components/split-view";
import { button, input, secondary } from "#/features/account/security";
import { Correspondence } from "#/features/correspondence/panel";
import { HeldNotice } from "#/features/outbound/limited";
import { heldText, statusText } from "#/features/outbound/model";
import { fileOf } from "#/features/references/names";
import { Reference } from "#/features/references/reference";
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
	// The editor of an answer, while there is one, what it does, and its end.
	editor?: ReactNode;
	writing?: string;
	stop: () => void;
	hint: number;
	// Mark unread closes it. Otherwise it would be read again at once.
	leave: () => void;
	// Back to the list, where the list gave way to the conversation.
	back?: () => void;
	next?: () => void;
	previous?: () => void;
};
const memory = "inbox-details";
export function Conversation(props: Props) {
	const { me, detail, box, people, update, editor, hint, leave } = props;
	const { thread, drafting } = detail;
	const revision = { threadId: thread.id, version: thread.version };
	const deadline = thread.followUp;
	const change = (more: {
		assignedTo?: string | null;
		state?: typeof thread.state;
	}) => void update({ kind: "triage", threadIds: [thread.id], ...more });
	const able = people.some((p) => p.id === me && p.eligible);
	const [beside, setBeside] = useState(
		() => localStorage.getItem(memory) === "yes",
	);
	const showBeside = (on: boolean) => {
		setBeside(on);
		localStorage.setItem(memory, on ? "yes" : "no");
	};
	const [answer, setAnswer] = useState<"reply" | "note">();
	const entries = timeline(detail);
	const messages = entries.flatMap((entry) =>
		"message" in entry ? [entry.message] : [],
	);
	// An answer goes to what was said last.
	const last = newestOf(
		messages,
		(m) => m.status === "received" || m.status === "sent",
	);
	const draft = newestOf(messages, (m) => m.status === "draft" && m.mine);
	const reply = (all?: boolean) => {
		setAnswer("reply");
		if (editor) return;
		const latest = { boxId: box.id, version: thread.messageVersion };
		if (draft?.replyToId)
			props.edit({ ...latest, version: draft.threadVersion, source: draft });
		else if (last) props.edit({ ...latest, source: last, all });
	};
	const canReply =
		box.view && box.reply && !box.retired && !!(draft?.replyToId || last);
	const canNote = box.view && !box.retired;
	// The editor opens from a message as well.
	const showing = editor && answer !== "note" ? "reply" : answer;
	useKeys({
		...(canReply ? { r: () => reply() } : {}),
		...(canNote ? { n: () => setAnswer("note") } : {}),
	});
	// Start at the newest message. What came before is above it.
	const newest = useRef<HTMLDivElement>(null);
	const body = useRef<HTMLDivElement>(null);
	const id = thread.id;
	useEffect(() => {
		const at = newest.current;
		if (!id || !at?.previousElementSibling || !body.current) return;
		// Beside the list the messages scroll by themselves, and the page does not.
		if (getComputedStyle(body.current).overflowY === "auto")
			body.current.scrollTop = at.offsetTop - body.current.offsetTop;
		else at.scrollIntoView({ block: "start" });
	}, [id]);
	const shown = entries.filter(
		(entry) =>
			!("event" in entry) &&
			!("message" in entry && entry.message.id === props.editing),
	);
	const events = entries.flatMap((entry) =>
		"event" in entry ? [entry.event] : [],
	);
	return (
		<article
			aria-label={thread.subject}
			className="flex min-w-0 flex-col text-sm [overflow-wrap:anywhere] @3xl:h-full"
		>
			<header className="sticky top-(--stick,var(--bar)) z-10 border-b bg-background px-4 py-2 @3xl:static @3xl:px-6">
				<div className="flex items-start gap-2">
					{props.back && (
						<button
							type="button"
							className="icon-button -ml-2 @3xl:hidden"
							aria-label="Back to the list"
							title="Back to the list"
							onClick={props.back}
						>
							<IconArrowLeft size={18} aria-hidden />
						</button>
					)}
					<div className="mr-auto min-w-0 py-1">
						<h2 className="text-lg leading-snug font-semibold">
							{thread.priority && (
								<IconFlagFilled
									size={15}
									role="img"
									aria-label="Priority"
									className="mr-1.5 inline text-destructive"
								/>
							)}
							{thread.subject}
						</h2>
						<p className={minor}>
							{[
								box.title,
								thread.tags.join(", "),
								deadline && `Follow up ${stamp(deadline)}`,
							]
								.filter(Boolean)
								.join(" · ")}
						</p>
						<Reference id={thread.id} />
					</div>
					{(props.previous || props.next) && (
						<div className="flex max-@3xl:hidden">
							<button
								type="button"
								className="icon-button disabled:opacity-40"
								aria-label="Previous conversation"
								title="Previous conversation (k)"
								disabled={!props.previous}
								onClick={props.previous}
							>
								<IconChevronUp size={18} aria-hidden />
							</button>
							<button
								type="button"
								className="icon-button disabled:opacity-40"
								aria-label="Next conversation"
								title="Next conversation (j)"
								disabled={!props.next}
								onClick={props.next}
							>
								<IconChevronDown size={18} aria-hidden />
							</button>
						</div>
					)}
					{box.view && (
						<button
							type="button"
							className="icon-button"
							aria-label="Linked records and history"
							title="Linked records and history"
							aria-expanded={beside}
							onClick={() => showBeside(!beside)}
						>
							<IconLayoutSidebarRight size={18} aria-hidden />
						</button>
					)}
				</div>
				{box.view && (
					<Toolbar
						label="This conversation"
						className="border-b-0 bg-transparent pt-1 @max-5xl:flex-nowrap"
					>
						<Assignee
							slim
							disabled={box.retired}
							value={thread.assignedTo}
							people={people}
							pick={(assignedTo) => change({ assignedTo })}
						/>
						{thread.assignedTo !== me && able && !box.retired && (
							<button
								type="button"
								className={`${secondary} shrink-0 @max-5xl:px-2`}
								title="Assign to me"
								onClick={() => change({ assignedTo: me })}
							>
								{/* One line holds all of it, on a phone too. */}
								<IconUserPlus size={17} aria-hidden className="@5xl:hidden" />
								<span className="@max-5xl:sr-only">Assign to me</span>
							</button>
						)}
						<select
							aria-label="Status"
							title={`Status. ${stateHint}`}
							className="field min-w-0"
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
						<button
							type="button"
							className="icon-button"
							aria-label="Follow"
							title="Follow: you get a notice when a message arrives or a colleague answers"
							aria-pressed={thread.following}
							onClick={() =>
								update({
									kind: "follow",
									threadId: thread.id,
									following: !thread.following,
								})
							}
						>
							{thread.following ? (
								<IconBellFilled size={17} aria-hidden />
							) : (
								<IconBell size={17} aria-hidden />
							)}
						</button>
						<button
							type="button"
							className="icon-button"
							aria-label="Mark unread"
							title="Mark unread"
							onClick={async () => {
								if (await update({ kind: "mark", ...revision, read: false }))
									leave();
							}}
						>
							<IconMailOpened size={17} aria-hidden />
						</button>
						{!box.retired && (
							<Details thread={thread} revision={revision} update={update} />
						)}
					</Toolbar>
				)}
				{thread.assignedTo && !thread.taken && box.view && (
					<p role="alert">
						The person this is assigned to can no longer answer. It is listed as
						unassigned.
					</p>
				)}
			</header>
			<div className="flex min-w-0 flex-1 flex-col-reverse justify-end @3xl:min-h-0 @3xl:flex-row @3xl:justify-start">
				<div className="flex min-w-0 flex-1 flex-col @3xl:min-h-0">
					<div
						ref={body}
						className="min-w-0 flex-1 px-4 @3xl:min-h-0 @3xl:overflow-y-auto @3xl:px-6"
					>
						{box.view && (
							<Presence threadId={thread.id} writing={!!editor} hint={hint} />
						)}
						<div className="max-w-3xl divide-y">
							{shown.map((entry, index) => (
								<div
									key={"note" in entry ? entry.note.id : keyOf(entry)}
									ref={index === shown.length - 1 ? newest : undefined}
									className="scroll-mt-32 py-4 @3xl:scroll-mt-0"
								>
									{"note" in entry ? (
										<NoteCard note={entry.note} />
									) : "message" in entry ? (
										<MessageCard
											answered={
												canReply && !draft?.replyToId && entry.message === last
											}
											m={entry.message}
											{...props}
										/>
									) : null}
								</div>
							))}
						</div>
						{drafting.length > 0 && (
							<p className={`${minor} pb-3`}>
								{new Intl.ListFormat("en-US").format(drafting)}{" "}
								{drafting.length === 1 ? "has" : "have"} an unsent answer.
							</p>
						)}
					</div>
					{(canReply || canNote || editor) && (
						<section
							aria-label="Answer"
							className="border-t bg-background px-4 py-2 max-@3xl:sticky max-@3xl:bottom-0 max-@3xl:max-h-[75dvh] max-@3xl:overflow-y-auto @3xl:max-h-[70%] @3xl:shrink-0 @3xl:overflow-y-auto @3xl:px-6"
						>
							<div className="flex flex-wrap items-center gap-1">
								{(canReply || editor) && (
									<button
										type="button"
										className={tab}
										aria-pressed={showing === "reply"}
										title="Reply (r)"
										onClick={() => reply()}
									>
										{editor
											? props.writing
											: draft?.replyToId
												? "Continue your draft"
												: "Reply"}
									</button>
								)}
								{canReply && !editor && !draft?.replyToId && (
									<button
										type="button"
										className={tab}
										onClick={() => reply(true)}
									>
										Reply all
									</button>
								)}
								{canNote && (
									<button
										type="button"
										className={tab}
										aria-pressed={showing === "note"}
										title="Internal note (n): never sent, only readers of this mailbox see it"
										onClick={() =>
											setAnswer(showing === "note" ? undefined : "note")
										}
									>
										Internal note
									</button>
								)}
								{editor && showing === "reply" && (
									<button
										type="button"
										className="icon-button ml-auto"
										aria-label="Close without saving"
										title="Close without saving"
										onClick={() => {
											setAnswer(undefined);
											props.stop();
										}}
									>
										<IconX size={17} aria-hidden />
									</button>
								)}
							</div>
							{/* Switching keeps what was written. */}
							{editor && (
								<div className={showing === "reply" ? "pt-2" : "hidden"}>
									{editor}
								</div>
							)}
							{canNote && (
								<form
									className={
										showing === "note"
											? "my-2 grid min-w-0 gap-2 border-l-4 border-l-warning bg-warning/10 p-3"
											: "hidden"
									}
									onSubmit={async (e) => {
										e.preventDefault();
										const form = e.currentTarget;
										if (
											await update({
												kind: "note",
												...revision,
												body: field(new FormData(form), "note"),
											})
										) {
											form.reset();
											setAnswer(undefined);
										}
									}}
								>
									<label>
										Internal note · never sent, only readers of this mailbox see
										it
										<textarea
											key={showing}
											// biome-ignore lint/a11y/noAutofocus: opened to write in it
											autoFocus={showing === "note"}
											name="note"
											required
											rows={3}
											className={input}
											maxLength={20000}
										/>
									</label>
									<button
										className={`${button} justify-self-start`}
										type="submit"
									>
										Add note
									</button>
								</form>
							)}
						</section>
					)}
				</div>
				{box.view && beside && (
					<aside
						aria-label="Linked records and history"
						className="min-w-0 space-y-4 border-b px-4 py-3 @3xl:w-60 @3xl:shrink-0 @3xl:overflow-y-auto @3xl:border-b-0 @3xl:border-l"
					>
						<div className="flex items-center justify-between">
							<h3 className="font-semibold">Linked records</h3>
							<button
								type="button"
								className="icon-button size-7"
								aria-label="Close linked records and history"
								onClick={() => showBeside(false)}
							>
								<IconX size={15} aria-hidden />
							</button>
						</div>
						<Correspondence kind="thread" id={thread.id} bare />
						<div>
							<h3 className="font-semibold">History</h3>
							{events.length ? (
								events.map((event) => (
									<EventLine key={event.id} event={event} />
								))
							) : (
								<p className={minor}>Nothing was changed yet.</p>
							)}
						</div>
					</aside>
				)}
			</div>
		</article>
	);
}
const newestOf = (list: Message[], fits: (m: Message) => boolean) =>
	[...list].reverse().find(fits);
const keyOf = (entry: ReturnType<typeof timeline>[number]) =>
	"message" in entry ? entry.message.id : "";
const tab =
	"min-h-9 rounded-lg px-3 font-medium hover:bg-muted aria-pressed:bg-muted aria-pressed:underline aria-pressed:underline-offset-4";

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
		<details className="relative">
			<summary
				className="icon-button cursor-pointer list-none [&::-webkit-details-marker]:hidden"
				title="Tags, priority and follow-up date"
			>
				<IconTag size={17} aria-hidden />
				<span className="sr-only">Tags, priority and follow-up date</span>
			</summary>
			<form
				className="absolute right-0 z-20 mt-1 grid w-[min(85vw,26rem)] min-w-0 gap-3 rounded-lg border bg-popover p-4 shadow-md"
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
	answered,
}: Props & {
	m: Message;
	// The bar below answers this one.
	answered: boolean;
}) {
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
		<section
			className={`grid min-w-0 gap-3 ${received ? "" : "border-l-3 border-l-primary pl-3"}`}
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
							A superuser can release it under Operations.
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
								href={fileOf("mail-attachment", f.id)}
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
					{box.reply && !answered && (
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
							state={{ from: m.id }}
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
		</section>
	);
}
