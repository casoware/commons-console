import { IconArrowUpRight, IconX } from "@tabler/icons-react";
import { Link } from "@tanstack/react-router";
import { useEffect, useRef } from "react";
import { threadLink } from "./address";
import { Notice } from "./notice";
import { Thread } from "./thread";
import { useInbox } from "./use-inbox";

/** A conversation over the page one is on, with everything to do about it. */
export function ThreadSheet({
	threadId,
	scope,
	me,
	actions,
	open,
	close,
}: {
	threadId: string;
	scope: string;
	me: string;
	actions: readonly string[];
	open: (threadId: string) => void;
	close: () => void;
}) {
	const dialog = useRef<HTMLDialogElement>(null);
	useEffect(() => dialog.current?.showModal(), []);
	const desk = useInbox(scope, { q: "", view: "all", page: 0, threadId });
	const { query, detail } = desk;
	return (
		// biome-ignore lint/a11y/useKeyWithClickEvents: Escape closes it
		<dialog
			ref={dialog}
			aria-label="Conversation"
			className="@container mr-0 ml-auto h-dvh max-h-none w-[min(100vw,60rem)] max-w-none border-l bg-background text-foreground backdrop:bg-black/40"
			style={{ "--stick": "0px" } as React.CSSProperties}
			onClose={close}
			onClick={(event) => {
				if (event.target === dialog.current) dialog.current.close();
			}}
		>
			<div className="flex h-full flex-col">
				<div className="flex items-center justify-end gap-1 border-b bg-sidebar/50 px-2 text-sm">
					<Link
						{...threadLink(threadId)}
						className="mr-auto flex items-center gap-1 px-2 font-medium underline underline-offset-4"
					>
						Open in the inbox <IconArrowUpRight size={15} aria-hidden />
					</Link>
					<button
						type="button"
						className="icon-button"
						aria-label="Close"
						title="Close"
						onClick={() => dialog.current?.close()}
					>
						<IconX size={18} aria-hidden />
					</button>
				</div>
				<div className="min-h-0 flex-1 overflow-y-auto">
					<Notice desk={desk} />
					{detail ? (
						<Thread
							key={detail.thread.id}
							desk={desk}
							detail={detail}
							me={me}
							actions={actions}
							opened={open}
							leave={() => dialog.current?.close()}
						/>
					) : (
						<p role="status" className="p-6 text-sm">
							{query.isError || (query.data && !query.isPlaceholderData)
								? "Conversation unavailable."
								: "Loading conversation…"}
						</p>
					)}
				</div>
			</div>
		</dialog>
	);
}
