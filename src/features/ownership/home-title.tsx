import { useQuery } from "@tanstack/react-query";
import { Link, useRouteContext } from "@tanstack/react-router";
import { fileOf } from "#/features/references/names";
import { input } from "../accounting/style";
import { MergeOffer } from "../properties/merge-view";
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
import { DeedOrder, NameQuestion } from "./settle";
import { TypedTransfer } from "./typed";
import { Dated, dollars, Save, small, tag, value } from "./view";

type Deed = Awaited<ReturnType<typeof readHomeTitle>>["transfers"][number];
const witnesses: Record<Deed["kindBy"], string> = {
	person: "Set here",
	import: "chosen in the import",
	file: "stated in the file",
	guess: "suggested from the names and the price",
};
// Which file each part of the record comes from.
const supplied = (t: Deed) =>
	[
		[
			"Kind",
			t.from.kind
				? `${t.from.kind}, ${witnesses[t.kindBy]}`
				: witnesses[t.kindBy],
		],
		["Closing date", t.closed?.file],
		["Deed date", t.deeded?.file],
		["Recording date", t.recorded?.file],
		["Contract date", t.contract?.file],
		["Price", t.price?.file],
		["Instrument number", t.from.instrument],
		["Book and page", t.from.book],
		["Sellers", t.from.grantors],
		["Buyers", t.from.grantees],
		["Mailing address", t.from.mailing],
		["Notes", t.from.memo],
	].flatMap(([label, file]) => (label && file ? [[label, file]] : []));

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
	const deeds = transfers.map((t) => ({
		...t,
		reference: reference(t) || null,
	}));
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
			{title.ties
				.filter((tie) => tie.unclear)
				.map((tie) => (
					<DeedOrder
						key={tie.ids.join()}
						home={id}
						tie={tie}
						transfers={deeds}
						may={rights.edit}
					/>
				))}
			{title.questions.map((q) => (
				<NameQuestion
					key={`${q.name}-${q.other}`}
					home={id}
					{...q}
					may={rights.edit}
				/>
			))}
			{data.elsewhere.map((e) => (
				<p key={`${e.transfer}-${e.name}`}>
					One deed also covers {e.street}. {e.name} owns that home and is not
					counted as an owner here.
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
							{t.grantors.length > 0 && (
								<p title={t.from.grantors && `From ${t.from.grantors}`}>
									From {t.grantors.join(", ")}
								</p>
							)}
							<p className="flex flex-wrap gap-x-3">
								<Dated label="Closed" fact={t.closed} />
								<Dated label="Deed dated" fact={t.deeded} />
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
								<dl className="mt-1 grid gap-x-3 sm:grid-cols-[auto_1fr]">
									{supplied(t).map(([label, file]) => (
										<div key={label} className="contents">
											<dt className={small}>{label}</dt>
											<dd>{file}</dd>
										</div>
									))}
								</dl>
								<ul className="mt-1">
									{t.sources.map((s) => (
										<li key={`${s.sourceId}-${s.row}`}>
											<a
												className="underline"
												href={fileOf("migration-source", s.sourceId)}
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
			{rights.edit &&
				title.ties
					.filter((tie) => !tie.unclear)
					.map((tie) => (
						<details key={tie.ids.join()}>
							<summary className="cursor-pointer">
								Order of the deeds of {displayDay(tie.day)}
							</summary>
							<div className="mt-2">
								<DeedOrder home={id} tie={tie} transfers={deeds} may />
							</div>
						</details>
					))}
			{data.names.length > 0 && (
				<details>
					<summary className="cursor-pointer">
						Answers about names · {data.names.length}
					</summary>
					<ul className="mt-2 divide-y">
						{data.names.map((n) => (
							<li
								key={n.id}
								className="flex flex-wrap items-center justify-between gap-2 py-2"
							>
								<div>
									<p>
										{n.name} and {n.other} are{" "}
										{n.same ? "the same" : "not the same"}.
									</p>
									{n.same && rights.edit && (
										<MergeOffer home={id} names={[n.name, n.other]} />
									)}
								</div>
								{rights.edit && (
									<Save
										label="Ask again"
										build={() => ({ action: "forget", id: n.id })}
									/>
								)}
							</li>
						))}
					</ul>
				</details>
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
