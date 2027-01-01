import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { type Column, Listing } from "#/components/listing";
import type { Finance, Setup } from "./finance";
import type { FinanceProps } from "./finance-view";
import { formatAmount } from "./journal";
import {
	digitsDiffer,
	type FeedAction,
	feedState,
	feedStates,
	suggestMapping,
} from "./simplefin";
import { changeFeed, getFeed } from "./simplefin.functions";
import { button, input, primary } from "./style";

type Feed = NonNullable<Awaited<ReturnType<typeof getFeed>>>;
const when = (at: Date | null) => at?.toLocaleString("en-US") ?? "Never";

export function FeedControls({
	setup,
	data,
	refresh,
	bank,
}: FinanceProps & { bank: Finance["banks"][number] }) {
	const query = useQuery({
		queryKey: ["bank-feed"],
		queryFn: () => getFeed(),
		gcTime: 0,
		retry: false,
	});
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState("");
	const [message, setMessage] = useState("");
	if (query.isError)
		return (
			<p role="alert">
				Feed status unavailable. Manual entry and file imports remain available.
			</p>
		);
	if (query.isPending) return <p role="status">Reading feed status…</p>;
	const feed = query.data;
	async function act(input: FeedAction) {
		setError("");
		setMessage("");
		setBusy(true);
		try {
			const result = await changeFeed({ data: input });
			if (result.error) setError(result.error);
			else
				setMessage(
					result.note ??
						{
							connect: "Connected. Choose a register for each account.",
							read: "Accounts read.",
							map: "Accounts saved.",
							sync: "Refresh complete.",
							trim: "Set aside. They are under Set aside and can be counted again.",
							disconnect: "Disconnected.",
						}[input.operation],
				);
			await Promise.all([query.refetch(), refresh()]);
		} catch {
			setError("Refresh to review feed status before trying again.");
		} finally {
			setBusy(false);
		}
	}
	const state = feed && feedState(feed.failure, feed.notices);
	const early = data.early.filter((row) => row.bankId === bank.id);
	return (
		<fieldset
			disabled={busy}
			className="min-w-0 space-y-3 rounded-xl border bg-card p-3"
		>
			<legend className="px-2 font-semibold">SimpleFIN · Read only</legend>
			{feed && state ? (
				<>
					<p>
						<strong>
							{state === "working" && !Object.keys(feed.mapped).length
								? "Connected"
								: feedStates[state]}
						</strong>{" "}
						· Last refresh {when(feed.syncedAt)} ·{" "}
						{feed.daily ? "Refreshed daily" : "Refreshed by hand"}
					</p>
					{feed.notices.length > 0 && (
						<div
							role={state === "attention" ? "status" : "alert"}
							className="space-y-1 rounded-lg border border-foreground/40 p-3 [overflow-wrap:anywhere]"
						>
							{feed.notices.map((notice) => (
								<p key={`${notice.key}/${notice.text}`}>{notice.text}</p>
							))}
							{(state === "atBank" || state === "attention") && (
								<p className="text-muted-foreground">
									Everything that did arrive is kept.
								</p>
							)}
						</div>
					)}
					{!feed.failure &&
						feed.stale &&
						Object.keys(feed.mapped).length > 0 && (
							<p>
								{feed.through
									? `Read through ${when(feed.through)}. Refresh to read the next month.`
									: "Not every account has been read yet. Refresh to read the first month."}
							</p>
						)}
					{feed.choices.length > 0 ? (
						<Mapping
							key={feed.id}
							feed={feed}
							setup={setup}
							data={data}
							act={act}
						/>
					) : (
						state !== "reconnect" && (
							<p>
								The access is saved. Its accounts have not been read yet. This
								needs no new setup token.
							</p>
						)
					)}
					<div className="flex flex-wrap items-start gap-2">
						{Object.keys(feed.mapped).length > 0 && state !== "reconnect" && (
							<button
								type="button"
								className={primary}
								onClick={() =>
									act({ operation: "sync", connectionId: feed.id })
								}
							>
								Refresh now
							</button>
						)}
						{!(state === "reconnect" && !feed.choices.length) && (
							<button
								type="button"
								className={feed.choices.length ? button : primary}
								onClick={() =>
									act({ operation: "read", connectionId: feed.id })
								}
							>
								Read accounts
							</button>
						)}
						<details>
							<summary className="cursor-pointer py-2">Disconnect</summary>
							<button
								type="button"
								className={button}
								onClick={() =>
									act({ operation: "disconnect", connectionId: feed.id })
								}
							>
								Remove connection and keep imports
							</button>
						</details>
					</div>
					{early.length > 0 && (
						<Early
							key={`${feed.id}/${bank.id}`}
							rows={early}
							startedOn={feed.startedOn}
							aside={(transactionIds) =>
								act({
									operation: "trim",
									connectionId: feed.id,
									transactionIds,
								})
							}
						/>
					)}
				</>
			) : (
				<p>Off. Confirm that SimpleFIN covers your bank before connecting.</p>
			)}
			<details open={state === "reconnect"}>
				<summary className="cursor-pointer underline">
					{feed ? "Reconnect" : "Connect"} SimpleFIN
				</summary>
				<p className="my-2">
					Use a new SimpleFIN Bridge setup token. It works once.{" "}
					{feed &&
						"Reconnecting clears the choice of registers and turns daily refresh off. Imported lines stay."}
				</p>
				<form
					className="flex flex-wrap items-end gap-2"
					autoComplete="off"
					onSubmit={(event) => {
						event.preventDefault();
						const fields = new FormData(event.currentTarget);
						event.currentTarget.reset();
						void act({
							operation: "connect",
							connectionId: feed?.id ?? null,
							setup: String(fields.get("setup")),
							startedOn: String(fields.get("start")),
						});
					}}
				>
					<label className="min-w-0">
						Setup token
						<input
							name="setup"
							className={input}
							type="password"
							maxLength={4096}
							autoComplete="off"
							required
						/>
					</label>
					<label>
						Import from
						<input
							type="date"
							name="start"
							className={input}
							defaultValue={feed?.startedOn}
							required
						/>
					</label>
					<button type="submit" className={button}>
						Connect read-only feed
					</button>
				</form>
			</details>
			{error && <p role="alert">{error}</p>}
			<p role="status" className="empty:hidden">
				{busy ? "Working…" : message}
			</p>
		</fieldset>
	);
}

function Mapping({
	feed,
	setup,
	data,
	act,
}: {
	feed: Feed;
	setup: Setup;
	data: Finance;
	act: (input: FeedAction) => void;
}) {
	const banks = data.banks.map((bank) => {
		const account = setup.accounts.find((row) => row.id === bank.accountId);
		return { ...bank, name: `${account?.code} · ${account?.name}` };
	});
	const suggested = suggestMapping(feed.choices, banks);
	const fresh = !Object.keys(feed.mapped).length;
	// A first mapping starts from the suggestions. Later ones start from what a
	// person chose.
	const [mapped, setMapped] = useState<Record<string, string>>(() =>
		fresh
			? Object.fromEntries(
					[...suggested].map(([key, { bankId }]) => [key, bankId]),
				)
			: feed.mapped,
	);
	return (
		<details open={fresh}>
			<summary className="cursor-pointer font-medium">
				Accounts and registers · {Object.keys(feed.mapped).length} of{" "}
				{feed.choices.length} in use
			</summary>
			<form
				className="mt-3 space-y-3"
				onSubmit={(event) => {
					event.preventDefault();
					act({
						operation: "map",
						connectionId: feed.id,
						daily: new FormData(event.currentTarget).has("daily"),
						mapped,
					});
				}}
			>
				{feed.choices.map((choice) => {
					const hint = suggested.get(choice.key);
					const chosen = banks.find((bank) => bank.id === mapped[choice.key]);
					return (
						<div key={choice.key} className="max-w-md space-y-1">
							<label className="block [overflow-wrap:anywhere]">
								{choice.name}
								{choice.institution && ` · ${choice.institution}`}
								<select
									className={input}
									value={mapped[choice.key] ?? ""}
									onChange={(event) => {
										const { [choice.key]: _old, ...others } = mapped;
										setMapped(
											event.target.value
												? { ...others, [choice.key]: event.target.value }
												: others,
										);
									}}
								>
									<option value="">Ignore</option>
									{banks.map((bank) => (
										<option key={bank.id} value={bank.id}>
											{bank.name}
											{bank.lastDigits && ` · ${bank.lastDigits}`}
										</option>
									))}
								</select>
							</label>
							{choice.cents !== undefined && (
								<p className="text-muted-foreground tabular-nums">
									{formatAmount(choice.cents)} on {choice.reportedOn}
									{choice.through && ` · Read through ${when(choice.through)}`}
								</p>
							)}
							{hint && hint.bankId !== feed.mapped[choice.key] && (
								<p>
									Suggested:{" "}
									{banks.find((bank) => bank.id === hint.bankId)?.name} (
									{hint.why}). Check it before you save.
								</p>
							)}
							{chosen && digitsDiffer(choice, chosen) && (
								<p role="alert">
									This register ends in {chosen.lastDigits}, and the account of
									the feed does not.
								</p>
							)}
						</div>
					);
				})}
				<label className="flex items-center gap-2">
					<input name="daily" type="checkbox" defaultChecked={feed.daily} />{" "}
					Refresh these accounts daily under my current access
				</label>
				<button type="submit" className={fresh ? primary : button}>
					{fresh ? "Confirm accounts" : "Save accounts"}
				</button>
			</form>
		</details>
	);
}

type EarlyLine = Finance["early"][number];
const earlyId = (row: EarlyLine) => row.id;
const earlyColumns: Column<EarlyLine>[] = [
	{ title: "Date", value: (row) => row.occurredOn },
	{ title: "Description", value: (row) => row.description },
	{
		title: "Amount",
		value: (row) => row.cents,
		show: (row) => formatAmount(row.cents),
		amount: true,
	},
];

/** Lines the feed brought from before its first day. Nobody has used them. */
function Early({
	rows,
	startedOn,
	aside,
}: {
	rows: EarlyLine[];
	startedOn: string;
	aside: (ids: string[]) => Promise<void>;
}) {
	const [picked, setPicked] = useState<string[]>([]);
	const ids = rows.map(earlyId).filter((id) => picked.includes(id));
	return (
		<details>
			<summary className="cursor-pointer underline">
				Lines from before {startedOn}, the first day of the feed · {rows.length}
			</summary>
			<div className="mt-2 space-y-2">
				<p>
					Nothing has been matched to these, and no file lists them. Setting
					them aside posts nothing, and each can be counted again.
				</p>
				<div className="flex flex-wrap gap-2">
					<button
						type="button"
						className={button}
						onClick={() => aside(rows.map(earlyId))}
					>
						Set aside {rows.length === 1 ? "the line" : `all ${rows.length}`}{" "}
						before {startedOn}
					</button>
					<button
						type="button"
						className={button}
						disabled={!ids.length}
						onClick={() => aside(ids)}
					>
						Set aside selected · {ids.length}
					</button>
				</div>
				<Listing
					label="Lines from before the first day of the feed"
					rows={rows}
					columns={earlyColumns}
					id={earlyId}
					detail={() => null}
					pick={{
						ids,
						change: setPicked,
						can: () => true,
						name: (row) => `${row.occurredOn} ${row.description}`,
					}}
				/>
			</div>
		</details>
	);
}
