// How the address of the inbox names what it shows: words that people can read.
// The conversation is not in it. It is in the entry of the browser's history.
import { z } from "zod";
import { type Folder, folderKeys, folderNames } from "./folders";

declare module "@tanstack/react-router" {
	interface HistoryState {
		/** The conversation that is open in the inbox. */
		thread?: string;
		/** Whether a new message is being written. */
		compose?: boolean;
	}
}

const words = (max: number) =>
	z.string().trim().min(1).max(max).optional().catch(undefined);
export const inboxSearch = z.object({
	folder: z.enum(folderKeys).optional().catch(undefined),
	// The part before the @, or `all`.
	mailbox: words(254),
	tag: words(40),
	q: words(120),
	page: z.int().min(2).max(100000).optional().catch(undefined),
	view: z.literal("settings").optional().catch(undefined),
	// Older links and notices name a conversation like this.
	threadId: z.uuid().optional().catch(undefined),
});
export type InboxSearch = z.infer<typeof inboxSearch>;
type Name = { id: string; address: string };

/** What the address calls a mailbox. */
export function mailboxKey(box: Name, all: Name[]) {
	const [name] = box.address.split("@");
	const same = all.filter((other) => other.address.split("@")[0] === name);
	return same.length > 1 || name === "all" ? box.address : name;
}
/** What to show. Without any choice, what the person starts the inbox with. */
export function resolveInbox(
	search: InboxSearch,
	boxes: Name[],
	start: { mailboxId: string | null; folder: Folder },
) {
	const { folder, mailbox, tag, q, page = 1, threadId } = search;
	const chosen = folder || mailbox || tag || q || threadId;
	return {
		view: folder ?? (q || threadId ? "all" : chosen ? "open" : start.folder),
		mailboxId: boxes.find((box) =>
			chosen ? mailboxKey(box, boxes) === mailbox : box.id === start.mailboxId,
		)?.id,
		tag,
		q: q ?? "",
		page: page - 1,
	};
}
/** A link to one conversation, wherever it is filed. */
export const threadLink = (thread: string) =>
	({
		to: "/app/inbox",
		search: { folder: "all", mailbox: "all" },
		state: { thread },
	}) as const;
export const folderTitle = (folder: Folder) => folderNames[folder];
