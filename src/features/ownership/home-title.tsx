import { useQuery } from "@tanstack/react-query";
import { Link, useRouteContext } from "@tanstack/react-router";
import { input } from "../accounting/style";
import { State } from "./homes";
import { displayDay, type TransferKind, transferKinds } from "./model";
import { readHomeTitle } from "./ownership.functions";
import {
	InstrumentRow,
	type Parcel,
	ParcelForm,
	reference,
	Years,
} from "./records";
import { TypedTransfer } from "./typed";
import { Dated, dollars, Save, small, tag, value } from "./view";

// What public records say about one home, on the page of that home.
export function HomeTitle({
	id,
	panel,
	heading,
}: {
	id: string;
	panel: string;
	heading: string;
}) {
	const { user, access } = useRouteContext({ from: "/app" });
	const { data, isError } = useQuery({
		queryKey: ["ownership", user.id + access.officeId, id],
		queryFn: () => readHomeTitle({ data: id }),
		retry: false,
		gcTime: 0,
	});
	if (isError) return null;
	if (!data)
		return (
			<p role="status" className={small}>
				Loading the record of title…
			</p>
		);
	const { summary, title, transfers, parcels, rights } = data;
	return (
		<section className={`${panel} grid min-w-0 gap-3 text-sm`}>
			<div className="flex flex-wrap items-center justify-between gap-2">
				<h2 className={heading}>Ownership and public records</h2>
				<State home={summary} />
			</div>
			{!transfers.length && !parcels.length && (
				<p className="text-muted-foreground">
					No public record of this home is imported.
				</p>
			)}
			{summary.owners.length > 0 && (
				<p>
					Owner of record: {summary.owners.join(", ")}
					{title.since && `, since ${displayDay(title.since)}`}.
					{title.householdSince &&
						title.householdSince !== title.since &&
						` The household came ${displayDay(title.householdSince)}.`}
				</p>
			)}
			{summary.state === "pending" && (
				<p>
					The roster says {summary.roster.join(", ") || "no owner"}.{" "}
					<Link
						to="/app/ownership"
						search={{ tab: "changes" }}
						className="underline"
					>
						Review the change
					</Link>
				</p>
			)}
			{summary.state === "differs" && (
				<p>
					The roster says {summary.roster.join(", ") || "no owner"}.
					{summary.kept && ` It was kept: ${summary.kept}`}
				</p>
			)}
			{summary.state === "ahead" && (
				<p>
					{summary.roster.join(", ")}{" "}
					{summary.roster.length === 1 ? "is" : "are"} on the roster since a
					later day than the newest deed on file.
				</p>
			)}
			{data.older && summary.state !== "pending" && (
				<p>
					Older deeds name former owners or another first day.{" "}
					<Link
						to="/app/ownership"
						search={{ tab: "changes" }}
						className="underline"
					>
						Review them
					</Link>
				</p>
			)}
			{title.spelled.map((s) => (
				<p key={s.title}>
					Spelled {s.roster} on the roster and {s.title} on the deed.
				</p>
			))}
			{data.rollDiffers && (
				<p>
					The {parcels.flatMap((p) => p.years).at(-1)?.year} assessment roll
					names{" "}
					{parcels.flatMap((p) => p.years.at(-1)?.owners ?? []).join(", ")}.
				</p>
			)}
			{transfers.length > 0 && (
				<ol className="grid gap-0 border-l-2 pl-4">
					{[...transfers].reverse().map((t) => (
						<li key={`${t.id}-${t.revision}`} className="grid gap-1 pb-4">
							<p className="font-medium">
								{t.grantees.join(", ") || "Unknown buyer"}{" "}
								<span className={tag}>{transferKinds[t.kind]}</span>{" "}
								{t.newHome && <span className={tag}>New construction</span>}
							</p>
							{t.grantors.length > 0 && <p>From {t.grantors.join(", ")}</p>}
							<p className="flex flex-wrap gap-x-3">
								<Dated label="Closed" fact={t.closed} />
								<Dated label="Recorded" fact={t.recorded} />
								<Dated label="Contract" fact={t.contract} />
								{t.price && (
									<span className="tabular-nums" title={`From ${t.price.file}`}>
										{dollars(t.price.value)}
									</span>
								)}
							</p>
							<p className={small}>
								{[reference(t), t.memo].filter(Boolean).join(" · ")}
							</p>
							<details>
								<summary className="cursor-pointer">Sources</summary>
								<ul className="mt-1">
									{t.sources.map((s) => (
										<li key={`${s.sourceId}-${s.row}`}>
											<a
												className="underline"
												href={`/api/migration-source?id=${s.sourceId}`}
												title="Opens for people who may migrate records"
												download
											>
												{s.file}
											</a>
											, row {s.row}
										</li>
									))}
								</ul>
								{rights.edit && (
									<div className="mt-2">
										<Save
											label="Save kind"
											build={(d) => ({
												action: "kind",
												id: t.id,
												revision: t.revision,
												kind: value(d, "kind") as TransferKind,
											})}
										>
											<label>
												What this deed did
												<select
													name="kind"
													defaultValue={t.kind}
													className={input}
												>
													{Object.entries(transferKinds).map(([k, label]) => (
														<option key={k} value={k}>
															{label}
														</option>
													))}
												</select>
											</label>
										</Save>
									</div>
								)}
							</details>
							{data.history
								.filter((h) => h.transferId === t.id)
								.map((h) => (
									<p key={h.id} className={small}>
										{h.action === "kept"
											? `Roster kept: ${h.reason}`
											: h.action === "history"
												? "Former owners or first days added to the roster"
												: "Roster changed"}{" "}
										· {h.by} ·{" "}
										{h.at.toLocaleDateString("en-US", { dateStyle: "medium" })}
									</p>
								))}
						</li>
					))}
				</ol>
			)}
			{rights.type && (
				<details>
					<summary className="cursor-pointer">Type in a transfer</summary>
					<div className="mt-2">
						<TypedTransfer id={id} street={summary.street} />
					</div>
				</details>
			)}
			{data.instruments.length > 0 && (
				<div>
					<h3 className="font-semibold">Recorded documents</h3>
					<ul className="divide-y">
						{data.instruments.map((i) => (
							<li key={i.id} className="grid gap-1 py-2">
								<InstrumentRow item={i} />
							</li>
						))}
					</ul>
				</div>
			)}
			{parcels.map((p: Parcel) => (
				<div key={p.id} className="grid gap-1">
					<h3 className="font-semibold">Parcel {p.number}</h3>
					{p.lot && <p className={small}>Lot {p.lot} on the recorded map</p>}
					<Years parcel={p} />
					{rights.edit && (
						<details>
							<summary className="cursor-pointer">Edit parcel</summary>
							<div className="mt-2">
								<ParcelForm parcel={p} home={id} />
							</div>
						</details>
					)}
				</div>
			))}
			{rights.edit && (
				<details>
					<summary className="cursor-pointer">Add a parcel number</summary>
					<div className="mt-2">
						<ParcelForm home={id} />
					</div>
				</details>
			)}
		</section>
	);
}
