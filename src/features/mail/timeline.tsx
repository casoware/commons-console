import { type ReactNode, useEffect, useState } from "react";
import { Body } from "#/features/site/published";
import { visitThread } from "./mail.functions";
import { splitForward, splitQuote } from "./signature";
import { type Detail, type Message, minor, stamp } from "./view";

// One conversation in the order in which it happened.
type Note = Detail["internal"][number];
type Event = Detail["log"][number];
export type Entry =
	| { at: Date; message: Message }
	| { at: Date; note: Note }
	| { at: Date; event: Event };
export function timeline({ contents, internal, log }: Detail): Entry[] {
	const draft = (entry: Entry) =>
		"message" in entry && entry.message.status === "draft" ? 1 : 0;
	return [
		...contents.map((message) => ({ at: message.receivedAt, message })),
		...internal.map((note) => ({ at: note.createdAt, note })),
		...log.map((event) => ({ at: event.createdAt, event })),
	].sort((a, b) => draft(a) - draft(b) || a.at.getTime() - b.at.getTime());
}
export const who = (x: {
	name?: string | null;
	author?: string | null;
	office: string | null;
}) => [x.name ?? x.author ?? "Somebody", x.office].filter(Boolean).join(", ");

const stateText = {
	open: "opened this conversation",
	waiting: "set this to pending",
	resolved: "closed this conversation",
};
export function EventLine({ event }: { event: Event }) {
	const text =
		event.reason === "message"
			? "Open again, because a message arrived."
			: event.reason === "unsent"
				? "Open again, because the answer did not go out."
				: `${who(event)} ${
						event.kind === "assign"
							? event.person === null
								? "removed the assignment"
								: event.person === event.name
									? "took this conversation"
									: `assigned this to ${event.person}`
							: event.kind === "state" && event.state
								? stateText[event.state]
								: "changed the tags, priority or follow-up date"
					}.`;
	return (
		<p className={`${minor} px-4`}>
			{text} <time>{stamp(event.createdAt)}</time>
		</p>
	);
}
export function NoteCard({ note }: { note: Note }) {
	return (
		<article className="grid min-w-0 gap-2 rounded-xl border border-dashed border-warning bg-warning/10 p-4">
			<p className={minor}>
				<strong className="text-foreground">Internal note</strong> · {who(note)}{" "}
				· {stamp(note.createdAt)}
			</p>
			<p className="whitespace-pre-wrap">{note.body}</p>
		</article>
	);
}

function Folded({ title, children }: { title: string; children: ReactNode }) {
	return (
		<details>
			<summary className={`${minor} cursor-pointer`}>{title}</summary>
			<div className="mt-2 max-h-96 overflow-auto border-l-2 pl-3 whitespace-pre-wrap">
				{children}
			</div>
		</details>
	);
}
/** Exactly the text and the signature of the message. Older text is folded. */
export function MessageText({
	message: { body, formatted, signature },
}: {
	message: Pick<Message, "body" | "formatted" | "signature">;
}) {
	const { own, forwarded } = splitForward(body);
	const { text, quoted } = formatted
		? { text: own, quoted: "" }
		: splitQuote(own);
	return (
		<div className="grid min-w-0 gap-3">
			{formatted ? (
				<Body text={text} />
			) : (
				<div className="max-h-[36rem] overflow-auto whitespace-pre-wrap">
					{text}
				</div>
			)}
			{quoted && <Folded title="Show quoted text">{quoted}</Folded>}
			{signature && (
				<div className="text-muted-foreground">
					<Body text={signature} />
				</div>
			)}
			{forwarded && (
				<Folded title="Show the forwarded message">{forwarded}</Folded>
			)}
		</div>
	);
}

let shown: string | undefined;
// Names whoever else has the conversation open. `hint` changes when one of them
// came, left or began to write.
export function Presence({
	threadId,
	writing,
	hint,
}: {
	threadId: string;
	writing: boolean;
	hint: number;
}) {
	const [others, setOthers] = useState<{ name: string; writing: boolean }[]>(
		[],
	);
	// biome-ignore lint/correctness/useExhaustiveDependencies: a hint asks again
	useEffect(() => {
		let here = true;
		const report = () => {
			if (document.visibilityState === "hidden") return;
			visitThread({
				data: { threadId, doing: writing ? "writing" : "reading" },
			}).then(
				(found) => here && setOthers(found),
				() => here && setOthers([]),
			);
		};
		report();
		const timer = setInterval(report, 20000);
		document.addEventListener("visibilitychange", report);
		return () => {
			here = false;
			clearInterval(timer);
			document.removeEventListener("visibilitychange", report);
		};
	}, [threadId, writing, hint]);
	useEffect(() => {
		shown = threadId;
		return () => {
			shown = undefined;
			// Opened again at once is not gone, and the two reports could swap.
			setTimeout(() => {
				if (shown !== threadId)
					visitThread({ data: { threadId, doing: "gone" } }).catch(() => {});
			}, 500);
		};
	}, [threadId]);
	const names = (list: typeof others) =>
		new Intl.ListFormat("en-US").format(list.map((x) => x.name));
	const busy = others.filter((x) => x.writing);
	const idle = others.filter((x) => !x.writing);
	return (
		<div aria-live="polite">
			{busy.length > 0 && (
				<p className="rounded-lg border border-l-4 border-l-warning bg-warning/10 p-2 font-medium">
					{names(busy)} {busy.length === 1 ? "is" : "are"} writing an answer.
				</p>
			)}
			{idle.length > 0 && (
				<p className={minor}>
					{names(idle)} {idle.length === 1 ? "has" : "have"} this open too.
				</p>
			)}
		</div>
	);
}
