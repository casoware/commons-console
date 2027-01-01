import { useQuery } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { z } from "zod";
import { button, input, secondary } from "#/features/account/security";
import { Compose, type Editing } from "#/features/mail/compose";
import { Conversation } from "#/features/mail/conversation";
import { folders, moreFolders as more } from "#/features/mail/folders";
import { type Lookup, operation } from "#/features/mail/input";
import { ConversationList } from "#/features/mail/list";
import {
	readInbox,
	saveMail,
	updateInbox,
} from "#/features/mail/mail.functions";
import { Manage } from "#/features/mail/manage";
import {
	field,
	minor,
	panel,
	row,
	syncStatus,
	type Update,
} from "#/features/mail/view";
import { changeHeld } from "#/features/outbound/outbound.functions";
import { readInboxStart } from "#/features/personal/personal.functions";

export const Route = createFileRoute("/app/inbox")({
	validateSearch: z.object({ threadId: z.uuid().optional() }),
	component: InboxPage,
	loader: () => readInboxStart(),
	gcTime: 0,
	preload: false,
});
const initial: Lookup = { page: 0, q: "", view: "open" };

function InboxPage() {
	const { user, access } = Route.useRouteContext();
	const { threadId } = Route.useSearch();
	const start = Route.useLoaderData();
	const [filter, setFilter] = useState<Lookup>({
		...initial,
		...(threadId
			? { view: "all" as const, threadId }
			: { view: start.folder, mailboxId: start.mailboxId ?? undefined }),
	});
	const [editor, setEditor] = useState<Editing>();
	const [notice, setNotice] = useState("");
	const [busy, setBusy] = useState(false);
	const [hint, setHint] = useState(0);
	// A notice leads here while the page is open already.
	const [linked, setLinked] = useState(threadId);
	if (threadId !== linked) {
		setLinked(threadId);
		if (threadId) setFilter({ ...initial, view: "all", threadId });
	}
	const query = useQuery({
		queryKey: ["inbox", user.id, access.officeId, filter],
		queryFn: () => readInbox({ data: filter }),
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
	const fresh = data?.detail?.thread.unread ? data.detail.thread : undefined;
	const freshId = fresh?.id;
	const version = fresh?.version;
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
	async function run(work: () => Promise<unknown>, done: string) {
		setNotice("");
		if (busy) return false;
		setBusy(true);
		try {
			await work();
			setNotice(done);
			return true;
		} catch (error) {
			const reason = error instanceof Error ? error.message : "";
			setNotice(
				reason && reason !== "Mail unavailable"
					? reason
					: "Could not save. Check your access and recent changes.",
			);
			return false;
		} finally {
			await refetch();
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
	const change = (next: Partial<Lookup>) => {
		setNotice("");
		setEditor(undefined);
		setFilter({ ...filter, page: 0, threadId: undefined, ...next });
	};
	const open = (threadId: string) => {
		change({ threadId, page: filter.page });
	};
	if (query.isError)
		return (
			<p role="alert">
				Inbox unavailable.{" "}
				<button type="button" className={secondary} onClick={() => refetch()}>
					Refresh
				</button>
			</p>
		);
	if (!data) return <p>Loading inbox…</p>;
	const { available, rows, detail } = data;
	// The mailbox to start with can belong to an office they do not act for now.
	if (filter.mailboxId && !available.some((b) => b.id === filter.mailboxId))
		setFilter({ ...filter, mailboxId: undefined });
	const selected =
		available.find((b) => b.id === filter.mailboxId) ??
		(available.length === 1 ? available[0] : undefined);
	const active = available.find((b) => b.id === detail?.thread.mailboxId);
	const composing = available.find((b) => b.id === editor?.boxId);
	const showEditor =
		editor &&
		composing &&
		(editor.source?.status === "draft"
			? editor.source.replyToId
				? composing.reply && composing.view
				: composing.send
			: editor.source && !editor.forward
				? composing.reply && composing.view
				: composing.send);
	return (
		<section className="grid min-w-0 gap-4 text-sm">
			<header className={row}>
				<h1 className="mr-auto text-2xl font-semibold">Inbox</h1>
				<button type="button" className={secondary} onClick={() => refetch()}>
					Refresh
				</button>
				{selected?.send && (
					<button
						type="button"
						className={button}
						onClick={() => {
							change({});
							setEditor({ boxId: selected.id });
						}}
					>
						Compose
					</button>
				)}
			</header>
			{!available.length ? (
				<p>No mailbox access in this role.</p>
			) : (
				<>
					{available.length > 1 && (
						<label>
							Mailbox
							<select
								className={input}
								value={filter.mailboxId ?? ""}
								onChange={(e) =>
									change({ mailboxId: e.target.value || undefined })
								}
							>
								<option value="">All mailboxes</option>
								{available.map((b) => (
									<option key={b.id} value={b.id}>
										{b.title} · {b.address}
									</option>
								))}
							</select>
						</label>
					)}
					<nav
						aria-label="Folders"
						className="flex flex-wrap items-center gap-1"
					>
						{Object.entries(folders).map(([id, title]) => (
							<button
								key={id}
								type="button"
								aria-pressed={filter.view === id}
								className="rounded-full border px-3 py-1 hover:bg-muted focus-visible:outline-2 aria-pressed:bg-primary aria-pressed:text-primary-foreground"
								onClick={() => change({ view: id as Lookup["view"] })}
							>
								{title}
								{id !== "resolved" &&
									` ${data.counts[id as Exclude<keyof typeof folders, "resolved">]}`}
							</button>
						))}
						<select
							aria-label="More folders"
							className="rounded-full border bg-background px-3 py-1"
							value={filter.view in more ? filter.view : ""}
							onChange={(e) =>
								change({ view: e.target.value as Lookup["view"] })
							}
						>
							<option value="" disabled>
								More folders
							</option>
							{Object.entries(more).map(([id, title]) => (
								<option key={id} value={id}>
									{title}
									{id in data.counts
										? ` ${data.counts[id as keyof typeof data.counts]}`
										: ""}
								</option>
							))}
						</select>
					</nav>
					<form
						className={row}
						onSubmit={(e) => {
							e.preventDefault();
							const q = field(new FormData(e.currentTarget), "query");
							change({ q, ...(q ? { view: "all" as const } : {}) });
						}}
					>
						<input
							name="query"
							type="search"
							aria-label="Search conversations"
							className={`${input} min-w-0 flex-1`}
							placeholder="Sender, subject, text or tag"
							maxLength={120}
							defaultValue={filter.q}
						/>
						<button className={button} type="submit">
							Search
						</button>
					</form>
					{!selected && available.some((b) => b.send) && (
						<p className={minor}>Select a mailbox to compose.</p>
					)}
					<ul className="grid gap-1">
						{available
							.filter((b) => !selected || b.id === selected.id)
							.map((b) => {
								const sync = syncStatus(b);
								return (
									<li
										key={b.id}
										role={sync.warning ? "alert" : undefined}
										className={
											sync.warning ? "border-l-4 border-destructive p-2" : minor
										}
									>
										{sync.warning ? (
											<strong className="text-destructive">{b.title}</strong>
										) : (
											b.title
										)}{" "}
										· {sync.text}
										{b.held > 0 && (
											<>
												{" "}
												<button
													type="button"
													className={secondary}
													onClick={() => change({ mailboxId: b.id })}
												>
													{b.held} {b.held === 1 ? "message" : "messages"} set
													aside
												</button>
											</>
										)}
									</li>
								);
							})}
					</ul>
					{selected?.manage && (
						<Manage
							key={selected.id}
							box={selected}
							data={data}
							update={update}
							refresh={refetch}
						/>
					)}
					{notice && <p role="status">{notice}</p>}
					{data.counts.due > 0 && filter.view !== "due" && (
						<button
							type="button"
							className={secondary}
							onClick={() => change({ view: "due" })}
						>
							{data.counts.due} due for a follow-up
						</button>
					)}
					<div className="grid min-w-0 items-start gap-4 lg:grid-cols-[minmax(14rem,2fr)_minmax(0,3fr)]">
						<div
							// A phone shows either the list or the conversation.
							className={`${panel} overflow-y-auto lg:max-h-[80vh] ${filter.threadId ? "max-lg:hidden" : ""}`}
						>
							<ConversationList
								key={`${filter.view} ${filter.q} ${filter.page} ${filter.mailboxId}`}
								data={data}
								me={user.id}
								current={filter.threadId}
								open={open}
								update={update}
							/>
							{!rows.length && <p>No conversations here.</p>}
							{(filter.page > 0 || data.more) && (
								<div className={row}>
									<button
										disabled={!filter.page}
										type="button"
										className={secondary}
										onClick={() => change({ page: filter.page - 1 })}
									>
										Previous
									</button>
									<button
										disabled={!data.more}
										type="button"
										className={secondary}
										onClick={() => change({ page: filter.page + 1 })}
									>
										Next
									</button>
								</div>
							)}
							{data.drafts.length > 0 && (
								<details>
									<summary className="cursor-pointer">
										My outgoing drafts
									</summary>
									{data.drafts.map((d) => (
										<button
											type="button"
											className={`${secondary} block`}
											key={d.id}
											onClick={() => open(d.threadId)}
										>
											{d.subject}
										</button>
									))}
								</details>
							)}
						</div>
						<div className="grid min-w-0 gap-3">
							{filter.threadId && (
								<button
									type="button"
									className={`${secondary} justify-self-start lg:hidden`}
									onClick={() => change({ page: filter.page })}
								>
									Back to the list
								</button>
							)}
							{detail && active ? (
								<Conversation
									canDraftPayable={[
										"vendors.view",
										"accounting.view",
										"payables.view",
										"payables.draft",
									].every((k) => access.actions.includes(k))}
									key={detail.thread.id}
									detail={detail}
									people={data.people}
									box={active}
									edit={setEditor}
									update={update}
									me={user.id}
									release={(id) =>
										run(
											() =>
												changeHeld({ data: { action: "release", ids: [id] } }),
											"Released for delivery.",
										)
									}
									editing={
										showEditor &&
										!editor?.forward &&
										editor?.source?.status === "draft"
											? editor.source.id
											: undefined
									}
									writing={!!showEditor && !editor?.forward}
									hint={hint}
									leave={() => change({ page: filter.page })}
								/>
							) : filter.threadId ? (
								<p>Conversation unavailable.</p>
							) : null}
							{showEditor && composing && editor && (
								<Compose
									key={`${editor.source?.id ?? composing.id} ${editor.all ?? ""} ${editor.forward ?? ""}`}
									box={composing}
									edit={editor}
									version={
										editor.forward ? undefined : detail?.thread.messageVersion
									}
									signing={data.signing}
									files={detail?.attachments.filter(
										(f) => f.messageId === editor.source?.id,
									)}
									close={() => setEditor(undefined)}
									save={async (draft, send) => {
										const saved = await saveMail({ data: draft });
										open(saved.threadId);
										if (!send) {
											setNotice("Draft saved.");
											await refetch();
											return;
										}
										await run(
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
										);
									}}
								/>
							)}
						</div>
					</div>
				</>
			)}
		</section>
	);
}
