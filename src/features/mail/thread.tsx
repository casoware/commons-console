import { type ComponentProps, type ReactNode, useState } from "react";
import { changeHeld } from "#/features/outbound/outbound.functions";
import { Compose, type Editing } from "./compose";
import { Conversation } from "./conversation";
import type { Draft } from "./input";
import { saveMail, updateInbox } from "./mail.functions";
import type { Desk } from "./use-inbox";
import type { Detail } from "./view";

/** Saves what was written, and sends it when `send` says so. */
export async function keep(
	desk: Desk,
	draft: Draft,
	send: Parameters<ComponentProps<typeof Compose>["save"]>[1],
) {
	const saved = await saveMail({ data: draft });
	const done = send
		? desk.run(
				() =>
					updateInbox({
						data: {
							kind: "send",
							messageId: saved.id,
							version: saved.version,
							...send,
						},
					}),
				"Queued for delivery.",
			)
		: desk.refetch().then(() => desk.setNotice({ text: "Draft saved." }));
	return { threadId: saved.threadId, done };
}
const payable = [
	"vendors.view",
	"accounting.view",
	"payables.view",
	"payables.draft",
];

/** One conversation with everything to do about it, on any screen. */
export function Thread({
	desk,
	detail,
	me,
	actions,
	opened,
	...around
}: {
	desk: Desk;
	detail: Detail;
	me: string;
	actions: readonly string[];
	// A forwarded message starts a conversation of its own.
	opened: (threadId: string) => void;
} & Pick<
	ComponentProps<typeof Conversation>,
	"leave" | "back" | "next" | "previous"
>) {
	const { data, update, run, hint } = desk;
	const [editor, setEditor] = useState<Editing>();
	const box = data?.available.find((b) => b.id === detail.thread.mailboxId);
	if (!data || !box) return <p className="p-6">Conversation unavailable.</p>;
	const { source, forward } = editor ?? {};
	const allowed = forward
		? box.send
		: source?.status === "draft" && !source.replyToId
			? box.send
			: box.reply && box.view;
	let compose: ReactNode;
	if (editor && allowed)
		compose = (
			<Compose
				key={`${source?.id} ${editor.all ?? ""} ${forward ?? ""}`}
				docked
				box={box}
				edit={editor}
				version={forward ? undefined : detail.thread.messageVersion}
				signing={data.signing}
				files={detail.attachments.filter((f) => f.messageId === source?.id)}
				close={() => setEditor(undefined)}
				save={async (draft, send) => {
					const { threadId, done } = await keep(desk, draft, send);
					setEditor(undefined);
					if (threadId !== detail.thread.id) opened(threadId);
					await done;
				}}
			/>
		);
	return (
		<Conversation
			{...around}
			detail={detail}
			box={box}
			people={data.people}
			me={me}
			canDraftPayable={payable.every((right) => actions.includes(right))}
			update={update}
			release={(id) =>
				run(
					() => changeHeld({ data: { action: "release", ids: [id] } }),
					"Released for delivery.",
				)
			}
			edit={setEditor}
			stop={() => setEditor(undefined)}
			writing={
				forward
					? "Forward"
					: source?.status === "draft"
						? "Edit draft"
						: editor?.all
							? "Reply all"
							: "Reply"
			}
			editor={compose}
			editing={
				compose && !forward && source?.status === "draft"
					? source.id
					: undefined
			}
			hint={hint}
		/>
	);
}
