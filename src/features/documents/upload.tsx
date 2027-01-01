import { IconCheck, IconX } from "@tabler/icons-react";
import { useRef, useState } from "react";
import { maxBytes } from "./names";
import { button, count, plain } from "./styles";

type Entry = {
	id: number;
	name: string;
	file?: File;
	folderId: string | null;
	// Another version of this document.
	documentId?: string;
	both?: boolean;
	state: "waiting" | "sending" | "done" | "failed" | "exists" | "skipped";
	progress: number;
	message?: string;
};
type Dropped = { name: string; file?: File; message?: string };
const refusals: Record<number, string> = {
	400: "This file name cannot be used. Give the file another name.",
	401: "Sign in again.",
	403: "You cannot add documents as you act now.",
	404: "The folder or document is gone, or you cannot change it.",
	413: "Larger than 16 MiB.",
	429: "Too many files in a short time. Wait a few minutes.",
};
// Not fetch, which does not tell how much of a file is sent.
function send(entry: Entry, file: File, progress: (share: number) => void) {
	return new Promise<{ status: number; documentId?: string }>((resolve) => {
		const request = new XMLHttpRequest();
		request.open("POST", "/api/documents");
		const headers: Record<string, string | undefined> = {
			"Content-Type": file.type || "application/octet-stream",
			"X-File-Name": encodeURIComponent(file.name),
			"X-Document-Id": entry.documentId,
			"X-Folder": entry.documentId ? undefined : (entry.folderId ?? undefined),
			"X-Keep-Both": entry.both ? "1" : undefined,
		};
		for (const [name, value] of Object.entries(headers))
			if (value) request.setRequestHeader(name, value);
		request.upload.onprogress = (event) =>
			progress(event.total ? event.loaded / event.total : 0);
		request.onloadend = () =>
			resolve({
				status: request.status,
				documentId: request.getResponseHeader("X-Document-Id") ?? undefined,
			});
		request.send(file);
	});
}

/** Files on their way into the library, one after another. */
export function useUploads(refresh: () => Promise<void>) {
	const [entries, setEntries] = useState<Entry[]>([]);
	const queue = useRef<Entry[]>([]);
	const running = useRef(false);
	const last = useRef(0);
	const set = (id: number, change: Partial<Entry>) =>
		setEntries((all) =>
			all.map((entry) => (entry.id === id ? { ...entry, ...change } : entry)),
		);
	async function run() {
		if (running.current) return;
		running.current = true;
		let saved = false;
		for (
			let entry = queue.current.shift();
			entry;
			entry = queue.current.shift()
		) {
			const { id, file } = entry;
			if (!file) continue;
			set(id, { state: "sending", progress: 0, message: undefined });
			const { status, documentId } = await send(entry, file, (progress) =>
				set(id, { progress }),
			);
			if (status === 201) {
				saved = true;
				set(id, { state: "done", progress: 1 });
			} else if (status === 409)
				set(id, {
					state: "exists",
					documentId,
					message: "There is a document of this name already.",
				});
			else
				set(id, {
					state: "failed",
					message:
						refusals[status] ?? "Not saved. Check the connection, then retry.",
				});
		}
		running.current = false;
		if (saved) await refresh();
	}
	function enqueue(added: Entry[]) {
		queue.current.push(...added.filter((entry) => entry.state === "waiting"));
		void run();
	}
	function add(files: Dropped[], folderId: string | null, documentId?: string) {
		const added = files.map(({ name, file, message }): Entry => {
			const wrong =
				message ??
				(!file?.size
					? "This file is empty."
					: file.size > maxBytes
						? refusals[413]
						: undefined);
			return {
				id: ++last.current,
				name,
				file,
				folderId,
				documentId,
				state: wrong ? "failed" : "waiting",
				message: wrong,
				progress: 0,
			};
		});
		setEntries((all) => [
			...all.filter((entry) => entry.state !== "done"),
			...added,
		]);
		enqueue(added);
	}
	function again(entry: Entry, change: Partial<Entry>) {
		const next: Entry = {
			...entry,
			...change,
			state: "waiting",
			message: undefined,
		};
		set(entry.id, next);
		enqueue([next]);
	}
	return {
		entries,
		add: (files: FileList, folderId: string | null, documentId?: string) =>
			add(
				[...files].map((file) => ({ name: file.name, file })),
				folderId,
				documentId,
			),
		drop(data: DataTransfer, folderId: string | null) {
			const items = [...data.items].filter((item) => item.kind === "file");
			add(
				items.flatMap((item): Dropped[] => {
					const entry = item.webkitGetAsEntry();
					if (entry?.isDirectory)
						return [
							{
								name: entry.name,
								message:
									"A folder. Make it here with New folder, then drop its files on it.",
							},
						];
					const file = item.getAsFile();
					return file ? [{ name: file.name, file }] : [];
				}),
				folderId,
			);
		},
		again,
		skip: (entry: Entry) => set(entry.id, { state: "skipped" }),
		clear: () =>
			setEntries((all) =>
				all.filter((entry) => ["waiting", "sending"].includes(entry.state)),
			),
	};
}
type Uploads = ReturnType<typeof useUploads>;

/** How the files are doing, in the corner where no message covers it. */
export function UploadPanel({
	uploads: { entries, again, skip, clear },
	name,
}: {
	uploads: Uploads;
	name: (folderId: string | null) => string;
}) {
	const shown = entries.filter((entry) => entry.state !== "skipped");
	if (!shown.length) return null;
	const open = shown.filter((entry) =>
		["waiting", "sending"].includes(entry.state),
	).length;
	const wrong = shown.filter((entry) =>
		["failed", "exists"].includes(entry.state),
	).length;
	const title = open
		? `Adding ${count(open, "file")}…`
		: wrong
			? `${count(wrong, "file")} not added`
			: `${count(shown.length, "file")} added`;
	return (
		<section
			aria-label="Uploads"
			className="absolute bottom-0 left-3 w-[min(24rem,calc(100vw-1.5rem))] rounded-xl border bg-card text-sm shadow-lg"
		>
			<header className="flex items-center gap-2 border-b py-1 pr-1 pl-3">
				<p className="mr-auto font-medium" role="status">
					{title}
				</p>
				{!open && (
					<button
						type="button"
						className="icon-button"
						aria-label="Close the list of uploads"
						title="Close"
						onClick={clear}
					>
						<IconX size={16} aria-hidden />
					</button>
				)}
			</header>
			<ul className="max-h-72 divide-y overflow-y-auto">
				{shown.map((entry) => (
					<li key={entry.id} className="space-y-1 px-3 py-2">
						<div className="flex items-start gap-2">
							<span className="min-w-0 flex-1 break-words">{entry.name}</span>
							{entry.state === "done" ? (
								<IconCheck
									size={16}
									className="mt-0.5 shrink-0 text-success"
									aria-label="Added"
								/>
							) : entry.state === "sending" ? (
								<progress
									className="mt-1.5 h-1.5 w-24 accent-primary"
									value={entry.progress}
									aria-label={`Progress of ${entry.name}`}
								/>
							) : (
								entry.state === "waiting" && (
									<span className="text-muted-foreground">Waiting</span>
								)
							)}
						</div>
						{entry.state === "done" && !entry.documentId && (
							<p className="text-muted-foreground">
								In {name(entry.folderId)}. Only the board can open it.
							</p>
						)}
						{entry.message && <p>{entry.message}</p>}
						{entry.state === "exists" && (
							<div className="flex flex-wrap gap-2">
								{entry.documentId && (
									<button
										type="button"
										className={button}
										onClick={() => again(entry, {})}
									>
										Add as new version
									</button>
								)}
								<button
									type="button"
									className={button}
									onClick={() =>
										again(entry, { documentId: undefined, both: true })
									}
								>
									Keep both
								</button>
								<button
									type="button"
									className={plain}
									onClick={() => skip(entry)}
								>
									Skip
								</button>
							</div>
						)}
						{entry.state === "failed" &&
							entry.file &&
							entry.message !== refusals[413] &&
							!!entry.file.size && (
								<button
									type="button"
									className={plain}
									onClick={() => again(entry, {})}
								>
									Try again
								</button>
							)}
					</li>
				))}
			</ul>
		</section>
	);
}
