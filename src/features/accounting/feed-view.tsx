import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import type { FinanceProps } from "./finance-view";
import type { FeedAction } from "./simplefin";
import { changeFeed, getFeed } from "./simplefin.functions";
import { button, input, primary } from "./style";

export function FeedControls({ setup, data, refresh }: FinanceProps) {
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
					input.operation === "sync"
						? "Refresh complete."
						: "Feed settings saved.",
				);
			await Promise.all([query.refetch(), refresh()]);
		} catch {
			setError("Refresh to review feed status before trying again.");
		} finally {
			setBusy(false);
		}
	}
	return (
		<fieldset
			disabled={busy}
			className="min-w-0 space-y-3 rounded-xl border bg-card p-3"
		>
			<legend className="px-2 font-semibold">SimpleFIN · Read only</legend>
			{feed ? (
				<>
					<p>
						Last successful refresh ·{" "}
						{feed.syncedAt?.toLocaleString("en-US") ?? "Never"} ·{" "}
						{feed.daily ? "Daily" : "Manual"}
					</p>
					{feed.through && (
						<p>Read through {feed.through.toLocaleString("en-US")}</p>
					)}
					{feed.failure === "reconnect" ? (
						<p role="alert">Reconnect and verify your account mapping.</p>
					) : feed.failure ? (
						<p role="alert">Feed unavailable. Try again later.</p>
					) : (
						feed.stale && (
							<p>
								Feed is out of date. Refresh to retrieve the next month of
								activity.
							</p>
						)
					)}
					{feed.choices.length > 0 && (
						<form
							key={feed.id}
							className="space-y-3"
							onSubmit={(event) => {
								event.preventDefault();
								const fields = new FormData(event.currentTarget);
								const mapped = Object.fromEntries(
									feed.choices.flatMap((choice) => {
										const value = fields.get(choice.key);
										return value ? [[choice.key, String(value)]] : [];
									}),
								);
								void act({
									operation: "map",
									connectionId: feed.id,
									daily: fields.has("daily"),
									mapped,
								});
							}}
						>
							{feed.choices.map((choice) => (
								<label
									key={choice.key}
									className="block max-w-md [overflow-wrap:anywhere]"
								>
									{choice.name}
									<select
										className={input}
										name={choice.key}
										defaultValue={feed.mapped[choice.key] ?? ""}
									>
										<option value="">Ignore</option>
										{data.banks.map((bank) => {
											const account = setup.accounts.find(
												(a) => a.id === bank.accountId,
											);
											return (
												<option key={bank.id} value={bank.id}>
													{account?.code} · {account?.name}
												</option>
											);
										})}
									</select>
								</label>
							))}
							<label className="flex items-center gap-2">
								<input
									name="daily"
									type="checkbox"
									defaultChecked={feed.daily}
								/>{" "}
								Refresh mapped accounts daily under my current access
							</label>
							<button type="submit" className={button}>
								Save mapping
							</button>
						</form>
					)}
					<div className="flex flex-wrap gap-2">
						{Object.keys(feed.mapped).length > 0 && (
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
				</>
			) : (
				<p>Off. Confirm institution coverage before connecting.</p>
			)}
			<details>
				<summary className="cursor-pointer underline">
					{feed ? "Reconnect" : "Connect"} SimpleFIN
				</summary>
				<p className="my-2">
					Use a new SimpleFIN Bridge setup token. Reconnecting clears mappings
					and turns daily refresh off.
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
						<input type="date" name="start" className={input} required />
					</label>
					<button type="submit" className={button}>
						Connect read-only feed
					</button>
				</form>
			</details>
			{error && <p role="alert">{error}</p>}
			<p role="status">{busy ? "Working…" : message}</p>
		</fieldset>
	);
}
