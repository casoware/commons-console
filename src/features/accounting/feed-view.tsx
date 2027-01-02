import { useQuery } from "@tanstack/react-query";
import { type FormEvent, useState } from "react";
import { Hint } from "#/components/hint";
import type { Finance } from "./finance";
import {
	books,
	dollars,
	Failed,
	Figures,
	FormDialog,
	loading,
	Said,
	text,
	useChange,
	useDialogSave,
} from "./parts";
import { Rows } from "./rows";
import {
	digitsDiffer,
	type FeedAction,
	feedLimits,
	feedState,
	feedStates,
	suggestMapping,
} from "./simplefin";
import { changeFeed, getFeed } from "./simplefin.functions";
import { button, input, primary } from "./style";
import type { PageProps } from "./workspace";

type Feed = NonNullable<Awaited<ReturnType<typeof getFeed>>>;
/** When something happened, by the clock of the association. */
export const moment = (at: Date | string | null, timeZone: string) =>
	at
		? new Date(at).toLocaleString("en-US", {
				dateStyle: "medium",
				timeStyle: "short",
				timeZone,
			})
		: "Never";
const send = (data: FeedAction) => changeFeed({ data });

/** The read-only connection to the bank. Everything about it is here. */
export function FeedSetup({
	figures,
	scope,
	data,
}: PageProps & { data: Finance }) {
	const query = useQuery({
		queryKey: [books, "feed", scope],
		queryFn: () => getFeed(),
		gcTime: 0,
		retry: false,
	});
	const change = useChange();
	const save = useDialogSave();
	const [asking, setAsking] = useState<"connect" | "disconnect" | "early">();
	if (query.isError) return <Failed error={query.error} />;
	if (query.isPending) return loading;
	const feed = query.data;
	const state = feed && feedState(feed.failure, feed.notices);
	const used = feed ? Object.keys(feed.mapped).length : 0;
	const act = (input: FeedAction, done: string) =>
		change.run(
			() => send(input),
			(answer) => answer.note ?? done,
		);
	return (
		<section className="space-y-3 border-t pt-4 text-sm">
			<div className="flex flex-wrap items-center gap-3">
				<h2 className="mr-auto text-base font-semibold">
					Bank feed
					<Hint>
						SimpleFIN reads the accounts at the bank. It cannot move money. What
						is clear is matched, and the rest waits under Bank.
					</Hint>
				</h2>
				{(!feed || state === "reconnect") && (
					<button
						type="button"
						className={primary}
						onClick={() => setAsking("connect")}
					>
						{feed ? "Reconnect" : "Connect the feed"}
					</button>
				)}
			</div>
			<Said change={change} />
			{!feed || !state ? (
				<p className="text-muted-foreground">
					Not connected. Lines are imported from files or entered by hand.
				</p>
			) : (
				<fieldset disabled={change.busy} className="min-w-0 space-y-4">
					<Figures
						items={[
							{
								label: "State",
								value: used
									? state === "working" && feed.stale
										? "Behind"
										: feedStates[state]
									: "Accounts not chosen",
								alert: state !== "working" || !used,
							},
							{
								label: "Last refresh",
								value: moment(feed.syncedAt, figures.zone),
							},
							{
								label: "Last automatic refresh",
								value: feed.daily
									? moment(feed.use.automatic, figures.zone)
									: "Off",
								hint: "Runs every morning",
							},
							{
								label: "Asked in the last 24 hours",
								value: `${feed.use.used} of ${feedLimits.provider}`,
								hint: "The provider limits how often it may be asked, and shuts a connection off that asks too often.",
							},
							{ label: "First day", value: feed.startedOn },
						]}
					/>
					{feed.notices.length > 0 && (
						<div
							role={state === "attention" ? "status" : "alert"}
							className="space-y-1 border-l-4 border-destructive px-3 py-1 [overflow-wrap:anywhere]"
						>
							{feed.notices.map((notice) => (
								<p key={`${notice.key}/${notice.text}`}>{notice.text}</p>
							))}
						</div>
					)}
					{feed.choices.length > 0 && (
						<Mapping
							key={feed.id}
							feed={feed}
							figures={figures}
							save={async (mapped, daily) => {
								const first = !used;
								const answer = await act(
									{
										operation: "map",
										connectionId: feed.id,
										mapped,
										daily,
									},
									"Saved.",
								);
								if (!answer || !first) return;
								const { data: now } = await query.refetch();
								// A month at a time. What is left over comes by itself.
								for (let left = now ? 4 : 0; now && left > 0; left--) {
									const read = await act(
										{ operation: "sync", connectionId: now.id },
										"Connected. The first lines are under Bank.",
									);
									if (!read || !("behind" in read) || !read.behind) break;
								}
							}}
						/>
					)}
					<div className="flex flex-wrap items-center gap-2 border-t pt-3">
						{used > 0 && state !== "reconnect" && (
							<button
								type="button"
								className={button}
								disabled={!!feed.use.next}
								title={`By hand at most ${feedLimits.manual} times a day, and once an hour when the feed is up to date. It refreshes by itself every morning.`}
								onClick={() =>
									act(
										{ operation: "sync", connectionId: feed.id },
										"Refreshed. New lines are under Bank.",
									)
								}
							>
								Refresh now
							</button>
						)}
						{feed.use.next && (
							<span className="text-muted-foreground">
								Again after{" "}
								{feed.use.next.toLocaleTimeString("en-US", {
									hour: "numeric",
									minute: "2-digit",
									timeZone: figures.zone,
								})}
							</span>
						)}
						{!(state === "reconnect" && !feed.choices.length) && (
							<button
								type="button"
								className={button}
								disabled={!!feed.use.next}
								title="After an account was added or removed at the bank or in the provider’s settings"
								onClick={() =>
									act(
										{ operation: "read", connectionId: feed.id },
										"Accounts read.",
									)
								}
							>
								Read the list of accounts
							</button>
						)}
						{data.early.length > 0 && (
							<button
								type="button"
								className={button}
								onClick={() => setAsking("early")}
							>
								Lines from before {feed.startedOn} · {data.early.length}
							</button>
						)}
						{feed.manage && (
							<button
								type="button"
								className="ml-auto min-h-9 px-2 text-destructive underline"
								onClick={() => setAsking("disconnect")}
							>
								Disconnect…
							</button>
						)}
					</div>
				</fieldset>
			)}
			{asking === "connect" && (
				<FormDialog
					title={feed ? "Reconnect the bank feed" : "Connect the bank feed"}
					submit="Connect"
					close={() => setAsking(undefined)}
					save={(fields) =>
						save(async () => {
							const answer = await send({
								operation: "connect",
								connectionId: feed?.id ?? null,
								setup: text(fields, "setup"),
								startedOn: text(fields, "start"),
							});
							return answer;
						})
					}
				>
					<label className="block">
						Setup token
						<Hint>
							Create it in your SimpleFIN account. It works once. Passwords of
							the bank never come here.
						</Hint>
						<input
							name="setup"
							className={input}
							type="password"
							maxLength={4096}
							autoComplete="off"
							required
						/>
					</label>
					<label className="block">
						Read lines from
						<input
							type="date"
							name="start"
							className={input}
							defaultValue={
								feed?.startedOn ?? `${figures.today.slice(0, 7)}-01`
							}
							max={figures.today}
							required
						/>
					</label>
					{feed && (
						<p className="text-muted-foreground">
							The accounts are chosen again afterwards. Lines that are here
							stay.
						</p>
					)}
				</FormDialog>
			)}
			{asking === "disconnect" && feed && (
				<FormDialog
					title="Disconnect the bank feed"
					submit="Disconnect"
					danger
					close={() => setAsking(undefined)}
					save={(fields) =>
						save(() =>
							send({
								operation: "disconnect",
								connectionId: feed.id,
								confirmation: text(fields, "confirmation"),
							}),
						)
					}
				>
					<p>
						No new lines arrive afterwards. Lines and matches that are here
						stay. Connecting again needs a new setup token.
					</p>
					<label className="block">
						Type <strong className="select-none">{feed.confirm}</strong> to
						confirm
						<input
							name="confirmation"
							className={input}
							autoComplete="off"
							required
						/>
					</label>
				</FormDialog>
			)}
			{asking === "early" && feed && (
				<Early
					rows={data.early}
					figures={figures}
					startedOn={feed.startedOn}
					close={() => setAsking(undefined)}
					aside={(transactionIds) =>
						save(() =>
							send({
								operation: "trim",
								connectionId: feed.id,
								transactionIds,
							}),
						)
					}
				/>
			)}
		</section>
	);
}

function Mapping({
	feed,
	figures: { banks, zone },
	save,
}: {
	feed: Feed;
	figures: PageProps["figures"];
	save: (mapped: Record<string, string>, daily: boolean) => void;
}) {
	const suggested = suggestMapping(feed.choices, banks);
	const fresh = !Object.keys(feed.mapped).length;
	// A first choice starts from the suggestions. Later ones start from what a
	// person chose.
	const [mapped, setMapped] = useState<Record<string, string>>(() =>
		fresh
			? Object.fromEntries(
					[...suggested].map(([key, { bankId }]) => [key, bankId]),
				)
			: feed.mapped,
	);
	const [daily, setDaily] = useState(fresh || feed.daily);
	const changed =
		fresh ||
		daily !== feed.daily ||
		feed.choices.some(
			({ key }) => (mapped[key] ?? "") !== (feed.mapped[key] ?? ""),
		);
	const submit = (event: FormEvent) => {
		event.preventDefault();
		save(mapped, daily);
	};
	return (
		<form className="space-y-3" onSubmit={submit}>
			<Rows
				label="Accounts of the feed"
				rows={feed.choices}
				id={(row) => row.key}
				empty=""
				columns={[
					{
						title: "At the bank",
						value: (row) => row.name,
						grows: true,
						show: (row) => (
							<div className="py-1 [overflow-wrap:anywhere]">
								{row.name}
								<div className="text-xs text-muted-foreground">
									{row.institution}
								</div>
							</div>
						),
					},
					{
						title: "Balance there",
						value: (row) => row.cents ?? 0,
						show: (row) =>
							row.cents === undefined ? (
								"–"
							) : (
								<span title={`Reported on ${row.reportedOn}`}>
									{dollars(row.cents)}
								</span>
							),
						amount: true,
						wide: true,
					},
					{
						title: "Read through",
						value: (row) => row.through?.toISOString() ?? "",
						show: (row) =>
							row.through
								? // An end at midnight is the end of the day before.
									new Date(row.through.getTime() - 1).toLocaleDateString(
										"en-US",
										{ dateStyle: "medium", timeZone: zone },
									)
								: "–",
						wide: true,
					},
					{
						title: "Bank account here",
						value: (row) => mapped[row.key] ?? "",
						show: (row) => {
							const hint = suggested.get(row.key);
							const chosen = banks.find((one) => one.id === mapped[row.key]);
							return (
								<div className="py-1">
									<select
										aria-label={`Bank account for ${row.name}`}
										className="field min-h-9 max-w-52"
										value={mapped[row.key] ?? ""}
										onChange={(event) => {
											const { [row.key]: _old, ...others } = mapped;
											setMapped(
												event.target.value
													? { ...others, [row.key]: event.target.value }
													: others,
											);
										}}
									>
										<option value="">Leave out</option>
										{banks.map((one) => (
											<option key={one.id} value={one.id}>
												{one.code} · {one.name}
											</option>
										))}
									</select>
									{chosen && digitsDiffer(row, chosen) ? (
										<div role="alert" className="text-xs text-destructive">
											This account ends in {chosen.lastDigits}.
										</div>
									) : (
										hint &&
										hint.bankId === mapped[row.key] &&
										fresh && (
											<div className="text-xs text-muted-foreground">
												{hint.why}
											</div>
										)
									)}
								</div>
							);
						},
					},
				]}
			/>
			<div className="flex flex-wrap items-center gap-3">
				<label className="flex items-center gap-2">
					<input
						type="checkbox"
						checked={daily}
						onChange={(event) => setDaily(event.target.checked)}
					/>
					Refresh by itself every morning
					<Hint>
						Runs with your access. When you leave the office, somebody else has
						to save the accounts again.
					</Hint>
				</label>
				{changed && (
					<button type="submit" className={primary}>
						{fresh ? "Start reading" : "Save accounts"}
					</button>
				)}
			</div>
		</form>
	);
}

/** Lines the feed brought from before its first day. Nobody has used them. */
function Early({
	rows,
	figures,
	startedOn,
	aside,
	close,
}: {
	rows: Finance["early"];
	figures: PageProps["figures"];
	startedOn: string;
	aside: (ids: string[]) => Promise<string | null>;
	close: () => void;
}) {
	const [ids, setIds] = useState<string[]>(rows.map((row) => row.id));
	return (
		<FormDialog
			wide
			title={`Lines from before ${startedOn}`}
			submit={`Set aside · ${ids.length}`}
			disabled={!ids.length}
			close={close}
			save={() => aside(ids)}
		>
			<Rows
				label="Lines from before the first day"
				rows={rows}
				id={(row) => row.id}
				size={100}
				empty="None."
				chosen={{
					ids,
					change: setIds,
					can: () => true,
					name: (row) => `${row.occurredOn} ${row.description}`,
				}}
				columns={[
					{ title: "Date", value: (row) => row.occurredOn },
					{
						title: "Description",
						value: (row) => row.description,
						grows: true,
					},
					{
						title: "Account",
						value: (row) =>
							figures.banks.find((bank) => bank.id === row.bankId)?.name ?? "",
						wide: true,
					},
					{
						title: "Amount",
						value: (row) => row.cents,
						show: (row) => dollars(row.cents),
						amount: true,
					},
				]}
			/>
		</FormDialog>
	);
}
