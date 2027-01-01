import { useQuery } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { z } from "zod";
import { button, input, secondary } from "#/features/account/security";
import { Compose, type Editing } from "#/features/mail/compose";
import { Conversation } from "#/features/mail/conversation";
import { type Lookup, operation } from "#/features/mail/input";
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
	split,
	stamp,
	syncStatus,
	type Update,
} from "#/features/mail/view";

export const Route = createFileRoute("/app/inbox")({
	validateSearch: z.object({ threadId: z.uuid().optional() }),
	component: InboxPage,
	gcTime: 0,
	preload: false,
});
const views: Record<Lookup["view"], string> = {
	open: "Open",
	waiting: "Waiting",
	resolved: "Resolved",
	mine: "Assigned to me",
	due: "Follow-up due",
	unread: "Unread",
	drafts: "Drafts",
	sent: "Sent",
	review: "Review delivery",
	all: "All conversations",
};
const initial: Lookup = { page: 0, q: "", view: "open" };

function InboxPage() {
	const { user, access } = Route.useRouteContext();
	const { threadId } = Route.useSearch();
	const [filter, setFilter] = useState({ ...initial, threadId } as Lookup);
	const [editor, setEditor] = useState<Editing>();
	const [notice, setNotice] = useState("");
	const [busy, setBusy] = useState(false);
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
		return () => source.close();
	}, [stream, refetch]);
	const update: Update = async (value) => {
		setNotice("");
		if (busy) return false;
		setBusy(true);
		try {
			await updateInbox({ data: operation.parse(value) });
			setNotice(
				value.kind === "send"
					? "Queued for delivery."
					: value.kind === "sync" || value.kind === "retryHeld"
						? "Sync requested."
						: "Saved.",
			);
			return true;
		} catch {
			setNotice("Could not save. Check your access and recent changes.");
			return false;
		} finally {
			await refetch();
			setBusy(false);
		}
	};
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
	const selected = available.find((b) => b.id === filter.mailboxId);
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
	const due = rows.filter(
		(t) =>
			t.state !== "resolved" &&
			t.followUp &&
			t.followUp.getTime() <= Date.now(),
	);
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
					<div className={split}>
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
						<label>
							Queue
							<select
								className={input}
								value={filter.view}
								onChange={(e) =>
									change({ view: e.target.value as Lookup["view"] })
								}
							>
								{Object.entries(views).map(([id, title]) => (
									<option key={id} value={id}>
										{title}
									</option>
								))}
							</select>
						</label>
					</div>
					<form
						className={row}
						onSubmit={(e) => {
							e.preventDefault();
							change({ q: field(new FormData(e.currentTarget), "query") });
						}}
					>
						<input
							name="query"
							type="search"
							aria-label="Search conversations"
							className={`${input} min-w-0 flex-1`}
							placeholder="Subject, text, address or tag"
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
					{due.length > 0 && filter.view !== "due" && (
						<button
							type="button"
							className={secondary}
							onClick={() => change({ view: "due" })}
						>
							Follow-up due on {due.length} shown
						</button>
					)}
					<div className="grid min-w-0 items-start gap-4 lg:grid-cols-[minmax(14rem,2fr)_minmax(0,3fr)]">
						<div
							className={`${panel} max-h-[55vh] overflow-y-auto lg:max-h-[80vh]`}
						>
							{rows.map((t) => (
								<button
									type="button"
									key={t.id}
									aria-pressed={filter.threadId === t.id}
									className="min-w-0 rounded-lg border-b p-2 text-left hover:bg-muted aria-pressed:bg-muted focus-visible:outline-2"
									onClick={() => open(t.id)}
								>
									<span className={minor}>
										{available.find((b) => b.id === t.mailboxId)?.title} ·{" "}
										{stamp(t.updatedAt)}
									</span>
									<span className={`block ${t.unread ? "font-semibold" : ""}`}>
										{t.unread ? "Unread · " : ""}
										{t.subject}
									</span>
									<span className={minor}>
										{t.priority ? "Priority · " : ""}
										{t.state} {t.tags.join(" ")}{" "}
										{t.followUp ? `· ${stamp(t.followUp)}` : ""}
									</span>
								</button>
							))}
							{!rows.length && <p>No conversations in this queue.</p>}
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
							{showEditor && composing && editor && (
								<Compose
									key={`${editor.source?.id ?? composing.id} ${editor.all ?? ""} ${editor.forward ?? ""}`}
									box={composing}
									edit={editor}
									version={editor.forward ? undefined : detail?.thread.version}
									files={detail?.attachments.filter(
										(f) => f.messageId === editor.source?.id,
									)}
									close={() => setEditor(undefined)}
									save={async (draft) => {
										const saved = await saveMail({ data: draft });
										open(saved.threadId);
										if (filter.threadId === saved.threadId) await refetch();
									}}
								/>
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
									userId={user.id}
									officeId={access.officeId}
									edit={setEditor}
									update={update}
								/>
							) : filter.threadId ? (
								<p>Conversation unavailable.</p>
							) : null}
						</div>
					</div>
				</>
			)}
		</section>
	);
}
