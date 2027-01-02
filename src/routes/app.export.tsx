import { useQuery } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { z } from "zod";
import { DialogButton, DialogForm, SaidContext } from "#/components/dialog";
import { type Column, Listing } from "#/components/listing";
import { PageHeader, Section } from "#/components/section";
import { DateSelector } from "#/components/ui/date-selector";
import { button, input, primary } from "#/features/accounting/style";
import {
	getCustody,
	updateCustody,
} from "#/features/custody/custody.functions";
import { change, labels, type Scope } from "#/features/custody/model";
import { fileOf } from "#/features/references/names";
import { pageIn, useOpenRecord } from "#/features/references/record";
import { periodChoices, type Range } from "#/features/reports/periods";

const views = ["packages", "retention"] as const;
export const Route = createFileRoute("/app/export")({
	staticData: { section: true },
	validateSearch: z.object({
		view: z.enum(views).optional().catch(undefined),
	}),
	component: Export,
	gcTime: 0,
	preload: false,
});
const scopes = Object.keys(labels) as Scope[];
const grid = "grid min-w-0 gap-3 sm:grid-cols-2 lg:grid-cols-3";
const text = (d: FormData, k: string) => String(d.get(k) ?? "").trim();
type Pack = Awaited<ReturnType<typeof getCustody>>["list"][number];
const packId = (p: Pack) => p.id;
const columns: Column<Pack>[] = [
	{
		title: "Prepared",
		value: (p) => p.createdAt.getTime(),
		show: (p) => p.createdAt.toLocaleDateString("en-US"),
	},
	{ title: "Records", value: (p) => labels[p.scope], opens: true },
	{ title: "From", value: (p) => p.from, wide: true },
	{ title: "Through", value: (p) => p.through, wide: true },
	{ title: "By", value: (p) => p.actor ?? "", wide: true },
	{ title: "Files", value: (p) => p.files, amount: true, wide: true },
	{ title: "State", value: (p) => (p.disposedAt ? "Disposed" : "Kept") },
];
function Export() {
	const view =
		pageIn(views, Route.useSearch().view, useOpenRecord()) ?? "packages";
	const { user, access } = Route.useRouteContext();
	const [busy, setBusy] = useState(false);
	const [notice, status] = useState("");
	const { data, refetch, isError } = useQuery({
		queryKey: ["custody", user.id, access.officeId],
		queryFn: () => getCustody(),
		gcTime: 0,
		retry: false,
	});
	async function submit(input: unknown) {
		const result = change.safeParse(input);
		if (!result.success) {
			status("Check the selected scope, dates and required fields.");
			return false;
		}
		status("");
		setBusy(true);
		try {
			const error = await updateCustody({ data: result.data });
			status(error ?? "Saved.");
			await refetch();
			return !error;
		} catch {
			status("Could not save. Check access and refresh.");
			return false;
		} finally {
			setBusy(false);
		}
	}
	// biome-ignore lint/correctness/useExhaustiveDependencies: the message is about the part that was open
	useEffect(() => status(""), [view]);
	return (
		<Section
			at={view}
			counts={{ packages: data?.list.length }}
			countLabel="packages"
		>
			{isError ? (
				<p role="alert">Records unavailable.</p>
			) : !data ? (
				<p role="status">Loading records…</p>
			) : (
				<SaidContext value={notice}>
					<fieldset disabled={busy} className="grid min-w-0 gap-4 text-sm">
						<PageHeader
							title={view === "packages" ? "Export" : undefined}
							hint={
								view === "retention"
									? "Rules cover private ZIP copies. Source records and audit history are retained. A hold covers every package in its scope and blocks disposal until released."
									: undefined
							}
						>
							{view === "packages" && data.options.length > 0 && (
								<DialogButton
									label="Prepare a package"
									className={primary}
									wide
								>
									<Prepare data={data} submit={submit} />
								</DialogButton>
							)}
						</PageHeader>
						{notice && (
							<p
								role="status"
								className="sticky top-(--below-bar) z-10 border-l-4 border-primary bg-background px-3 py-1.5"
							>
								{notice}
							</p>
						)}
						{view === "retention" && data.manager && (
							<div className="grid gap-3">
								<ul className="divide-y border-b">
									{scopes.map((scope) => {
										const rule = data.rules.find((r) => r.scope === scope);
										const held = data.holds.filter(
											(h) => !h.releasedAt && h.scope === scope,
										).length;
										return (
											<li
												key={scope}
												className="flex flex-wrap items-center gap-2 py-1.5"
											>
												<span className="min-w-0 flex-1 basis-64">
													<strong className="font-medium">
														{labels[scope]}
													</strong>{" "}
													·{" "}
													{rule?.days ? `${rule.days} days` : "No disposition"}{" "}
													· {held} active holds
												</span>
												<DialogButton
													label="Retention"
													title={`Retention: ${labels[scope]}`}
												>
													<DialogForm
														label="Record decision"
														save={(form) =>
															submit({
																kind: "adopt",
																scope,
																reason: text(form, "reason"),
																days:
																	text(form, "action") === "disable"
																		? null
																		: Number(text(form, "days")),
															})
														}
													>
														<Retain days={rule?.days} />
														<Why label="Authority or reason" />
													</DialogForm>
												</DialogButton>
												<DialogButton
													label="Place a hold"
													title={`Place a hold: ${labels[scope]}`}
												>
													<Reason
														label="Place hold"
														save={(reason) =>
															submit({ kind: "hold", scope, reason })
														}
													/>
												</DialogButton>
											</li>
										);
									})}
								</ul>
								{data.holds.map((h) => (
									<article key={h.id} className="grid gap-2 border-b pb-3">
										<p>
											{labels[h.scope]} · {h.reason} ·{" "}
											{h.createdAt.toLocaleDateString()} ·{" "}
											{h.actor ?? "A closed account"}
										</p>
										{h.releasedAt ? (
											<p>Released · {h.releaseReason}</p>
										) : (
											<DialogButton
												label="Release hold"
												className={`${button} justify-self-start`}
											>
												<Reason
													label="Release hold"
													save={(reason) =>
														submit({ kind: "release", id: h.id, reason })
													}
												/>
											</DialogButton>
										)}
									</article>
								))}
								<details>
									<summary>Policy history</summary>
									{data.rules.map((r) => (
										<p key={r.id}>
											{r.createdAt.toLocaleDateString()} · {labels[r.scope]} ·{" "}
											{r.days ? `${r.days} days` : "Disabled"} · {r.reason} ·{" "}
											{r.actor ?? "A closed account"}
										</p>
									))}
								</details>
							</div>
						)}
						{view === "packages" && (
							<Listing
								label="Packages"
								rows={data.list}
								columns={columns}
								id={packId}
								empty="No packages are prepared yet."
								detail={(p) => (
									<article key={p.id} className="grid min-w-0 gap-2">
										<h3 className="font-semibold">
											{labels[p.scope]} · {p.from} – {p.through}
										</h3>
										<p>
											{p.records} records · {p.files} files ·{" "}
											{p.bytes.toLocaleString()} bytes
										</p>
										<p>
											Prepared {p.createdAt.toLocaleDateString()} ·{" "}
											{p.actor ?? "A closed account"}
											{p.office && ` · ${p.office}`}
										</p>
										<p className="text-muted-foreground text-xs">
											SHA-256 · {p.digest}
										</p>
										<div className="flex flex-wrap items-center gap-3">
											{p.downloadable && (
												<a
													download
													href={fileOf("custody", p.id)}
													className={button}
												>
													Download ZIP
												</a>
											)}
											<button
												className={button}
												type="button"
												onClick={() =>
													void navigator.clipboard.writeText(p.digest)
												}
											>
												Copy checksum
											</button>
										</div>
										{p.disposedAt && <p>Disposed · {p.disposition}</p>}
										{p.eligible && (
											<DialogButton
												label="Dispose of package"
												className={`${button} justify-self-start border-destructive text-destructive`}
											>
												<Reason
													label={
														p.disposedAt
															? "Retry cleanup"
															: "Permanently delete ZIP"
													}
													save={(reason) =>
														submit({
															kind: "dispose",
															id: p.id,
															digest: p.digest,
															reason,
														})
													}
												/>
											</DialogButton>
										)}
									</article>
								)}
							/>
						)}
					</fieldset>
				</SaidContext>
			)}
		</Section>
	);
}
type Submit = (input: unknown) => Promise<boolean>;
function Prepare({
	data,
	submit,
}: {
	data: Awaited<ReturnType<typeof getCustody>>;
	submit: Submit;
}) {
	const [scope, choose] = useState("");
	const [picked, pick] = useState<Range>();
	const range = picked ?? periodChoices(data.today, data.fiscal)[0];
	return (
		<DialogForm
			label="Prepare package"
			save={(d) =>
				submit({
					kind: "prepare",
					scope,
					from: range?.from,
					through: range?.to,
					mailboxId: text(d, "box") || undefined,
				})
			}
		>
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
				<div>
					<span aria-hidden>Period</span>
					<DateSelector
						value={range}
						onChange={(range) => range && pick(range)}
						today={data.today}
						fiscal={data.fiscal}
						className="mt-1 w-full"
					/>
				</div>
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
				Days run from midnight to midnight where the association is. Times
				inside the files are in UTC.
			</p>
			<p>
				Packages include a checksum manifest. Anyone with the same current
				export and source permissions can retrieve the copy. Keep downloads
				private. Up to 64 MiB per package.
			</p>
		</DialogForm>
	);
}
function Retain({ days }: { days?: number | null }) {
	const [keeps, setKeeps] = useState(true);
	return (
		<>
			<label>
				Decision
				<select
					name="action"
					className={input}
					onChange={(event) => setKeeps(event.target.value === "adopt")}
				>
					<option value="adopt">Adopt retention period</option>
					<option value="disable">Disable disposition</option>
				</select>
			</label>
			{keeps && (
				<label>
					Days from creation
					<input
						name="days"
						type="number"
						min="1"
						max="36500"
						required
						defaultValue={days ?? undefined}
						className={input}
					/>
				</label>
			)}
		</>
	);
}
const Why = ({ label = "Reason" }: { label?: string }) => (
	<label>
		{label}
		<input name="reason" className={input} required maxLength={200} />
	</label>
);
function Reason({
	save,
	label,
}: {
	save: (reason: string) => Promise<boolean>;
	label: string;
}) {
	return (
		<DialogForm label={label} save={(form) => save(text(form, "reason"))}>
			<Why />
		</DialogForm>
	);
}
