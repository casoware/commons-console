import { useQuery } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { useState } from "react";
import { button, input, primary } from "#/features/accounting/style";
import {
	getCustody,
	updateCustody,
} from "#/features/custody/custody.functions";
import { change, labels, type Scope } from "#/features/custody/model";

export const Route = createFileRoute("/app/custody")({
	component: Custody,
	gcTime: 0,
	preload: false,
});
const scopes = Object.keys(labels) as Scope[];
const card = "surface grid min-w-0 gap-3 [overflow-wrap:anywhere]";
const grid = "grid min-w-0 gap-3 sm:grid-cols-2 lg:grid-cols-3";
const text = (d: FormData, k: string) => String(d.get(k) ?? "").trim();
function Custody() {
	const { user, access } = Route.useRouteContext();
	const [busy, setBusy] = useState(false);
	const [notice, status] = useState("");
	const [scope, choose] = useState("");
	const { data, refetch, isError } = useQuery({
		queryKey: ["custody", user.id, access.officeId],
		queryFn: () => getCustody(),
		gcTime: 0,
		retry: false,
	});
	async function submit(input: unknown) {
		const result = change.safeParse(input);
		if (!result.success)
			return status("Check the selected scope, dates and required fields.");
		setBusy(true);
		try {
			const error = await updateCustody({ data: result.data });
			status(error ?? "Saved.");
			await refetch();
		} catch {
			status("Could not save. Check access and refresh.");
		} finally {
			setBusy(false);
		}
	}
	if (isError) return <p role="alert">Records unavailable.</p>;
	if (!data) return <p>Loading records…</p>;
	return (
		<fieldset disabled={busy} className="grid min-w-0 gap-4 text-sm">
			<h1 className="font-semibold text-2xl">Records custody</h1>
			{notice && (
				<p
					role="status"
					className="sticky top-(--below-bar) rounded-lg border bg-card p-2"
				>
					{notice}
				</p>
			)}
			{data.options.length > 0 && (
				<form
					className={card}
					onSubmit={(e) => {
						e.preventDefault();
						const d = new FormData(e.currentTarget);
						void submit({
							kind: "prepare",
							scope,
							from: text(d, "from"),
							through: text(d, "through"),
							mailboxId: text(d, "box") || undefined,
						});
					}}
				>
					<h2 className="font-semibold">Prepare a private ZIP</h2>
					<div className={grid}>
						<label>
							Records
							<select
								className={input}
								value={scope}
								onChange={(e) => choose(e.target.value)}
								required
							>
								<option value="">Choose a scope</option>
								{data.options.map((k) => (
									<option value={k} key={k}>
										{labels[k]}
									</option>
								))}
							</select>
						</label>
						{scope === "mail" && (
							<label>
								Mailbox
								<select name="box" className={input} required>
									{data.boxes.map((b) => (
										<option value={b.id} key={b.id}>
											{b.title}
										</option>
									))}
								</select>
							</label>
						)}
						<label>
							From
							<input required type="date" name="from" className={input} />
						</label>
						<label>
							Through
							<input required type="date" name="through" className={input} />
						</label>
					</div>
					<p>
						Inclusive dates ·{" "}
						{scope === "finance"
							? "Posting, issue, receipt, bank, import and budget end dates. Includes current chart and funds."
							: scope === "offices"
								? "Term starts and access audit events, plus the office list."
								: scope === "history"
									? "Import dates, including original worksheets and linked evidence."
									: scope === "mail"
										? "Message dates for delivered and received correspondence."
										: scope === "ownership"
											? "Days of transfers, recorded documents and state filings, and roll years. Includes every parcel and the association record."
											: scope === "matters"
												? "Matters opened or logged in the period, each with its whole log and the files you can open."
												: scope === "voting"
													? "Votes drafted in the period, with their registers, participation, results, and signed certificates. No choices."
													: "Document version creation dates."}{" "}
						Timestamps use UTC.
					</p>
					<p>
						Packages include a checksum manifest. Anyone with the same current
						export and source permissions can retrieve the copy. Keep downloads
						private. Up to 64 MiB per package.
					</p>
					<button type="submit" className={primary}>
						Prepare package
					</button>
				</form>
			)}
			{data.manager && (
				<details className={card}>
					<summary className="cursor-pointer font-semibold">
						Retention and holds
					</summary>
					<div className="grid gap-3 mt-3">
						<p>
							Rules cover private ZIP copies. Source records and audit history
							are retained. A hold covers every package in its scope and blocks
							disposal until released.
						</p>
						{scopes.map((k) => {
							const rule = data.rules.find((r) => r.scope === k);
							return (
								<p key={k}>
									{labels[k]} ·{" "}
									{rule?.days ? `${rule.days} days` : "No disposition"} ·{" "}
									{
										data.holds.filter((h) => !h.releasedAt && h.scope === k)
											.length
									}{" "}
									active holds
								</p>
							);
						})}
						<form
							className={grid}
							onSubmit={(e) => {
								e.preventDefault();
								const d = new FormData(e.currentTarget);
								const reason = text(d, "reason"),
									scope = text(d, "category"),
									kind = text(d, "action");
								void submit(
									kind === "hold"
										? { kind, scope, reason }
										: {
												kind: "adopt",
												scope,
												reason,
												days:
													kind === "disable" ? null : Number(text(d, "days")),
											},
								);
							}}
						>
							<label>
								Scope
								<select
									name="category"
									className={input}
									required
									defaultValue=""
								>
									<option value="">Choose</option>
									{scopes.map((k) => (
										<option value={k} key={k}>
											{labels[k]}
										</option>
									))}
								</select>
							</label>
							<label>
								Action
								<select
									name="action"
									className={input}
									required
									defaultValue=""
								>
									<option value="">Choose</option>
									<option value="hold">Place hold</option>
									<option value="adopt">Adopt retention period</option>
									<option value="disable">Disable disposition</option>
								</select>
							</label>
							<label>
								Days from creation, for adoption
								<input
									name="days"
									type="number"
									min="1"
									max="36500"
									className={input}
								/>
							</label>
							<label>
								Authority or reason
								<input
									name="reason"
									maxLength={200}
									required
									className={input}
								/>
							</label>
							<button className={button} type="submit">
								Record decision
							</button>
						</form>
						{data.holds.map((h) => (
							<article key={h.id} className={card}>
								<p>
									{labels[h.scope]} · {h.reason} ·{" "}
									{h.createdAt.toLocaleDateString()} · {h.actorId}
								</p>
								{h.releasedAt ? (
									<p>Released · {h.releaseReason}</p>
								) : (
									<Reason
										label="Release hold"
										save={(reason) =>
											void submit({ kind: "release", id: h.id, reason })
										}
									/>
								)}
							</article>
						))}
						<details>
							<summary>Policy history</summary>
							{data.rules.map((r) => (
								<p key={r.id}>
									{r.createdAt.toLocaleDateString()} · {labels[r.scope]} ·{" "}
									{r.days ? `${r.days} days` : "Disabled"} · {r.reason} ·{" "}
									{r.actorId}
								</p>
							))}
						</details>
					</div>
				</details>
			)}
			<h2 className="font-semibold">Packages · {data.list.length}</h2>
			{data.list.map((p) => (
				<article key={p.id} className={card}>
					<h3 className="font-semibold">
						{labels[p.scope]} · {p.from} – {p.through}
					</h3>
					<p>
						{p.records} records · {p.files} files · {p.bytes.toLocaleString()}{" "}
						bytes
					</p>
					<p>
						Prepared {p.createdAt.toLocaleDateString()} · Account {p.actorId}{" "}
						{p.officeId && `· Office ${p.officeId}`}
					</p>
					<p className="text-muted-foreground text-xs">SHA-256 · {p.digest}</p>
					<div className="flex flex-wrap items-center gap-3">
						{p.downloadable && (
							<a download href={`/api/custody?id=${p.id}`} className={button}>
								Download ZIP
							</a>
						)}
						<button
							className={button}
							type="button"
							onClick={() => void navigator.clipboard.writeText(p.digest)}
						>
							Copy checksum
						</button>
					</div>
					{p.disposedAt && <p>Disposed · {p.disposition}</p>}
					{p.eligible && (
						<details>
							<summary>Dispose of package</summary>
							<Reason
								label={
									p.disposedAt ? "Retry cleanup" : "Permanently delete ZIP"
								}
								save={(reason) =>
									void submit({
										kind: "dispose",
										id: p.id,
										digest: p.digest,
										reason,
									})
								}
							/>
						</details>
					)}
				</article>
			))}
		</fieldset>
	);
}
function Reason({
	save,
	label,
}: {
	save: (reason: string) => void;
	label: string;
}) {
	return (
		<form
			className="grid gap-2"
			onSubmit={(e) => {
				e.preventDefault();
				save(text(new FormData(e.currentTarget), "reason"));
			}}
		>
			<label>
				Reason
				<input name="reason" className={input} required maxLength={200} />
			</label>
			<button className={button} type="submit">
				{label}
			</button>
		</form>
	);
}
