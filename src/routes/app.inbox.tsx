import { IconRefresh, IconSearch } from "@tabler/icons-react";
import {
	createFileRoute,
	type HistoryState,
	useLocation,
	useNavigate,
} from "@tanstack/react-router";
import { SaidContext } from "#/components/dialog";
import { Section } from "#/components/section";
import { SplitView } from "#/components/split-view";
import { secondary } from "#/features/account/security";
import {
	folderTitle,
	type InboxSearch,
	inboxSearch,
	mailboxKey,
	resolveInbox,
} from "#/features/mail/address";
import { Compose } from "#/features/mail/compose";
import { ConversationList } from "#/features/mail/list";
import { listMailboxes } from "#/features/mail/mail.functions";
import { Manage } from "#/features/mail/manage";
import { Notice } from "#/features/mail/notice";
import { InboxNav } from "#/features/mail/sidebar";
import { keep, Thread } from "#/features/mail/thread";
import { useInbox } from "#/features/mail/use-inbox";
import { type Box, field, minor, row, syncStatus } from "#/features/mail/view";
import { readInboxStart } from "#/features/personal/personal.functions";
import { addressOf } from "#/features/references/kinds";
import { nameOf } from "#/features/references/names";
import { openFromMail, useOpenRecord } from "#/features/references/record";
export const Route = createFileRoute("/app/inbox")({
	staticData: { section: true },
	validateSearch: inboxSearch,
	beforeLoad: async ({ search }) => {
		if (search.threadId) await openFromMail("/app/inbox", search.threadId);
	},
	component: InboxPage,
	loader: async () => {
		const [start, boxes] = await Promise.all([
			readInboxStart(),
			listMailboxes(),
		]);
		return { start, boxes };
	},
	gcTime: 0,
	preload: false,
});

function InboxPage() {
	const { user, access } = Route.useRouteContext();
	const { start, boxes } = Route.useLoaderData();
	const search = Route.useSearch();
	const at = useLocation({ select: (place) => place.state });
	const navigate = useNavigate();
	const record = useOpenRecord();
	const thread = record?.id;
	const filter = {
		...resolveInbox(search, boxes, start, !!record),
		threadId: thread,
	};
	const desk = useInbox(`${user.id} ${access.officeId}`, filter);
	const { query, data, detail, refetch, update, notice } = desk;
	if (query.isError)
		return (
			<Section>
				<p role="alert">
					Inbox unavailable.{" "}
					<button type="button" className={secondary} onClick={() => refetch()}>
						Refresh
					</button>
				</p>
			</Section>
		);
	if (!data)
		return (
			<Section>
				<p>Loading inbox…</p>
			</Section>
		);
	const { available, rows } = data;
	if (!available.length)
		return (
			<Section>
				<p>No mailbox access in this role.</p>
			</Section>
		);
	const box = available.find((b) => b.id === filter.mailboxId);
	const settings = search.view === "settings" && box?.manage ? box : undefined;
	// What is shown, in the words of the address.
	const words = (next: InboxSearch = {}): InboxSearch => ({
		folder: filter.view,
		mailbox: box ? mailboxKey(box, available) : "all",
		...(filter.q ? { q: filter.q } : {}),
		...(filter.tag ? { tag: filter.tag } : {}),
		...next,
	});
	const go = (next?: InboxSearch, state: HistoryState = {}) =>
		void navigate({
			to: "/app/inbox",
			// The list stays as it is when a conversation closes.
			search: next || !Object.keys(search).length ? words(next) : search,
			state,
		});
	const open = (id?: string) => {
		const address = addressOf(nameOf(id) ?? "");
		if (address) void navigate({ ...address, search });
		else go();
	};
	const senders = available.filter((b) => b.send);
	const from = senders.find((b) => b === box) ?? senders[0];
	const write = (b: Box) =>
		go({ mailbox: mailboxKey(b, available) }, { compose: true });
	const index = rows.findIndex((t) => t.id === thread);
	const step = (by: number) => {
		const next = index < 0 ? undefined : rows[index + by];
		return next && (() => open(next.id));
	};
	const alerts = available.filter(
		(b) => (!box || b === box) && syncStatus(b).warning,
	);
	const page = filter.page + 1;
	const nav = (
		<InboxNav
			data={data}
			filter={filter}
			settings={!!settings}
			update={update}
			compose={from && (() => write(from))}
		/>
	);
	const here = [
		box?.title,
		settings
			? "Mailbox settings"
			: filter.q || filter.tag || folderTitle(filter.view),
	]
		.filter(Boolean)
		.join(" · ");
	const list = (
		<>
			<h1 className="sr-only">Inbox</h1>
			<form
				className="sticky top-(--bar) z-10 flex items-center gap-1 border-b bg-background px-3 py-2 @3xl:top-0"
				onSubmit={(e) => {
					e.preventDefault();
					const q = field(new FormData(e.currentTarget), "query");
					go(
						q
							? { q, folder: "all", tag: undefined }
							: { q: undefined, folder: "open" },
					);
				}}
			>
				<input
					key={filter.q}
					name="query"
					type="search"
					aria-label="Search conversations"
					className="field min-h-9 w-full min-w-0 flex-1"
					placeholder="Sender, subject, text or tag"
					maxLength={120}
					defaultValue={filter.q}
				/>
				<button
					className="icon-button"
					type="submit"
					aria-label="Search"
					title="Search"
				>
					<IconSearch size={17} aria-hidden />
				</button>
				<button
					type="button"
					className="icon-button"
					aria-label="Refresh"
					title="Refresh"
					onClick={() => refetch()}
				>
					<IconRefresh size={17} aria-hidden />
				</button>
			</form>
			{alerts.map((b) => (
				<p
					key={b.id}
					role="alert"
					className="border-b border-l-4 border-l-destructive px-3 py-2 text-sm"
				>
					<strong className="text-destructive">{b.title}</strong> ·{" "}
					{syncStatus(b).text}
				</p>
			))}
			{data.counts.due > 0 && filter.view !== "due" && (
				<button
					type="button"
					className={`${secondary} block px-3 pt-2`}
					onClick={() => go({ folder: "due", q: undefined, tag: undefined })}
				>
					{data.counts.due} due for a follow-up
				</button>
			)}
			<ConversationList
				key={`${filter.view} ${filter.q} ${filter.tag} ${filter.page} ${filter.mailboxId}`}
				data={data}
				me={user.id}
				current={thread}
				open={open}
				update={update}
			/>
			{!rows.length && (
				<p className="px-3 py-4 text-sm text-muted-foreground">
					No conversations here.
				</p>
			)}
			<div className="grid gap-2 px-3 py-3 text-sm">
				{(filter.page > 0 || data.more) && (
					<div className={row}>
						<button
							disabled={!filter.page}
							type="button"
							className={secondary}
							onClick={() => go({ page: page > 2 ? page - 1 : undefined })}
						>
							Previous
						</button>
						<button
							disabled={!data.more}
							type="button"
							className={secondary}
							onClick={() => go({ page: page + 1 })}
						>
							Next
						</button>
					</div>
				)}
				{data.drafts.length > 0 && (
					<details>
						<summary className="cursor-pointer">My outgoing drafts</summary>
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
				{box && !alerts.length && (
					<p className={minor}>{syncStatus(box).text}</p>
				)}
			</div>
		</>
	);
	if (settings)
		return (
			<Section nav={nav} here={here}>
				<Notice desk={desk} />
				<SaidContext value={(notice?.failed && notice.text) || ""}>
					<Manage
						key={settings.id}
						box={settings}
						data={data}
						update={update}
						refresh={refetch}
					/>
				</SaidContext>
			</Section>
		);
	return (
		<Section nav={nav} here={here} flush>
			<Notice desk={desk} />
			<SplitView list={list} open={!!record || (!!at.compose && !!from)}>
				{at.compose && from ? (
					<div className="max-w-3xl px-4 py-4 @3xl:px-6">
						<Compose
							key="new"
							box={from}
							edit={{ boxId: from.id }}
							boxes={senders}
							choose={write}
							signing={data.signing}
							close={() => go()}
							save={async (draft, send) => {
								const { threadId, done } = await keep(desk, draft, send);
								open(threadId);
								await done;
							}}
						/>
					</div>
				) : detail ? (
					<Thread
						key={detail.thread.id}
						desk={desk}
						detail={detail}
						me={user.id}
						actions={access.actions}
						opened={open}
						leave={() => open()}
						back={() => open()}
						next={step(1)}
						previous={step(-1)}
					/>
				) : (
					<p className="p-6 text-sm text-muted-foreground">
						{!record
							? "Choose a conversation."
							: query.isPlaceholderData
								? "Loading…"
								: "Conversation unavailable."}
					</p>
				)}
			</SplitView>
		</Section>
	);
}
