import {
	keepPreviousData,
	useQuery,
	useQueryClient,
} from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { type Lookup, operation } from "./input";
import { readInbox, updateInbox } from "./mail.functions";
import type { Update } from "./view";

/** The mailboxes, a folder and the open conversation, kept up to date. */
export function useInbox(scope: string, filter: Lookup) {
	const cache = useQueryClient();
	const [notice, setNotice] = useState<{ text: string; failed?: boolean }>();
	const [busy, setBusy] = useState(false);
	const [hint, setHint] = useState(0);
	const query = useQuery({
		queryKey: ["inbox", scope, filter],
		queryFn: () => readInbox({ data: filter }),
		// The list stays while another conversation loads.
		placeholderData: keepPreviousData,
		gcTime: 0,
		retry: false,
		refetchInterval: 30000,
		refetchOnWindowFocus: true,
	});
	const { data, refetch } = query;
	const stream = data?.available.some((b) => b.view);
	useEffect(() => {
		if (!stream) return;
		const source = new EventSource("/api/mail-events");
		source.onmessage = () => void refetch();
		// Somebody came to, left or began to answer a conversation open here.
		source.addEventListener("presence", () => setHint((n) => n + 1));
		return () => source.close();
	}, [stream, refetch]);
	// Who opened a conversation has read it. Nobody has while the page is hidden.
	const detail =
		data?.detail && data.detail.thread.id === filter.threadId
			? data.detail
			: undefined;
	const freshId = detail?.thread.unread ? detail.thread.id : undefined;
	const version = detail?.thread.version;
	useEffect(() => {
		if (!freshId || !version) return;
		const mark = () => {
			if (document.visibilityState === "hidden") return;
			void updateInbox({
				data: { kind: "mark", threadId: freshId, version, read: true },
			}).then(
				() => refetch(),
				() => {},
			);
		};
		mark();
		document.addEventListener("visibilitychange", mark);
		return () => document.removeEventListener("visibilitychange", mark);
	}, [freshId, version, refetch]);
	// What went well is gone after a moment. A problem stays.
	useEffect(() => {
		if (!notice || notice.failed) return;
		const timer = setTimeout(() => setNotice(undefined), 5000);
		return () => clearTimeout(timer);
	}, [notice]);
	async function run(work: () => Promise<unknown>, done: string) {
		setNotice(undefined);
		if (busy) return false;
		setBusy(true);
		try {
			await work();
			if (done) setNotice({ text: done });
			return true;
		} catch (error) {
			// What a check of the fields says is no sentence.
			const reason =
				error instanceof Error && !error.message.startsWith("[")
					? error.message
					: "";
			setNotice({
				failed: true,
				text:
					reason && reason !== "Mail unavailable"
						? reason
						: "Could not save. Check your access and recent changes.",
			});
			return false;
		} finally {
			await refetch();
			void cache.invalidateQueries({ queryKey: ["menu"] });
			setBusy(false);
		}
	}
	const update: Update = (value) =>
		run(
			() => updateInbox({ data: operation.parse(value) }),
			value.kind === "send"
				? "Queued for delivery."
				: value.kind === "sync" || value.kind === "retryHeld"
					? "Sync requested."
					: value.kind === "mark" || value.kind === "follow"
						? ""
						: "Saved.",
		);
	return { query, data, detail, refetch, run, update, hint, notice, setNotice };
}
export type Desk = ReturnType<typeof useInbox>;
