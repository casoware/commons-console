import { useState } from "react";
import { fileOf } from "#/features/references/names";
import { button, input } from "../accounting/style";
import { finder, shortAddress } from "../properties/address";
import type { Ownership } from "./homes";
import { confirmMonths, displayDay, instrumentKinds } from "./model";
import {
	alertTag,
	card,
	dollars,
	grid,
	Save,
	small,
	split,
	value,
} from "./view";

type Instrument = Ownership["instruments"][number];
type Choices = Pick<Ownership, "homes" | "land" | "documents" | "instruments">;
export const reference = (i: {
	instrument: string | null;
	book: string | null;
}) => [i.instrument, i.book && `Book ${i.book}`].filter(Boolean).join(" · ");

export function InstrumentRow({ item: i }: { item: Instrument }) {
	return (
		<>
			<p>
				<span className="font-medium">{i.title}</span>{" "}
				{i.title !== instrumentKinds[i.kind] && (
					<span className={small}>{instrumentKinds[i.kind]}</span>
				)}
			</p>
			<p className={small}>
				{[
					`Recorded ${displayDay(i.recordedOn)}`,
					reference(i),
					i.street && shortAddress(i.street),
					i.parcel && `Parcel ${i.parcel}`,
				]
					.filter(Boolean)
					.join(" · ")}
			</p>
			{(i.grantors.length > 0 || i.grantees.length > 0) && (
				<p>
					{[
						i.grantors.length && `From ${i.grantors.join(", ")}`,
						i.grantees.length && `To ${i.grantees.join(", ")}`,
					]
						.filter(Boolean)
						.join(" · ")}
				</p>
			)}
			{(
				[
					["Refers to", i.refersTo],
					["Referred to by", i.referredBy],
				] as const
			).map(
				([label, list]) =>
					list.length > 0 && (
						<p key={label}>
							{label}{" "}
							{list
								.map((r) => `${r.title}, ${displayDay(r.recordedOn)}`)
								.join("; ")}
						</p>
					),
			)}
			{i.versionId ? (
				<a
					className="justify-self-start underline"
					href={fileOf("documents", i.versionId)}
				>
					Open the document
				</a>
			) : (
				i.documentId && (
					<p className={small}>Its document opens for other readers.</p>
				)
			)}
		</>
	);
}
export function Instruments({ data }: { data: Ownership }) {
	const [term, setTerm] = useState("");
	const [kind, setKind] = useState("");
	const found = finder(term);
	const shown = data.instruments.filter(
		(i) =>
			(!kind || i.kind === kind) &&
			found(
				i.title,
				i.instrument,
				i.book,
				i.street,
				i.parcel,
				...i.grantors,
				...i.grantees,
			),
	);
	return (
		<div className="grid min-w-0 gap-4">
			{data.rights.edit && (
				<details className={card}>
					<summary className="cursor-pointer font-semibold">
						Add a recorded document
					</summary>
					<div className="mt-3">
						<Edit choices={data} />
					</div>
				</details>
			)}
			<div className={grid}>
				<label>
					Search by name, number or address
					<input
						type="search"
						className={input}
						value={term}
						maxLength={120}
						onChange={(e) => setTerm(e.target.value)}
					/>
				</label>
				<label>
					Type
					<select
						className={input}
						value={kind}
						onChange={(e) => setKind(e.target.value)}
					>
						<option value="">All types</option>
						{Object.entries(instrumentKinds).map(([id, label]) => (
							<option key={id} value={id}>
								{label}
							</option>
						))}
					</select>
				</label>
			</div>
			<ul className="divide-y border-y [overflow-wrap:anywhere]">
				{shown.map((i) => (
					<li key={`${i.id}-${i.revision}`} className="grid gap-1 py-3">
						<InstrumentRow item={i} />
						{data.rights.edit && (
							<details>
								<summary className="cursor-pointer">Edit</summary>
								<div className="mt-2">
									<Edit choices={data} item={i} />
								</div>
							</details>
						)}
					</li>
				))}
				{!shown.length && <li className="py-3">No recorded document.</li>}
			</ul>
		</div>
	);
}
function Edit({ choices, item }: { choices: Choices; item?: Instrument }) {
	const [refersTo, setRefersTo] = useState(
		() => item?.refersTo.map((r) => r.id) ?? [],
	);
	const others = choices.instruments.filter((i) => i.id !== item?.id);
	return (
		<Save
			label={item ? "Save changes" : "Add document"}
			build={(d) => ({
				action: "instrument",
				...(item ? { existing: { id: item.id, revision: item.revision } } : {}),
				kind: value(d, "kind") as Instrument["kind"],
				title: value(d, "title"),
				recordedOn: value(d, "recordedOn"),
				instrument: value(d, "instrument"),
				book: value(d, "book"),
				grantors: split(value(d, "grantors")),
				grantees: split(value(d, "grantees")),
				propertyId: value(d, "propertyId"),
				parcelId: value(d, "parcelId"),
				refersTo,
				documentId: value(d, "documentId"),
			})}
		>
			<div className={grid}>
				<label>
					Title
					<input
						name="title"
						required
						maxLength={200}
						defaultValue={item?.title}
						className={input}
					/>
				</label>
				<label>
					Type
					<select
						name="kind"
						required
						defaultValue={item?.kind ?? ""}
						className={input}
					>
						<option value="">Choose</option>
						{Object.entries(instrumentKinds).map(([id, label]) => (
							<option key={id} value={id}>
								{label}
							</option>
						))}
					</select>
				</label>
				<label>
					Recording date
					<input
						type="date"
						name="recordedOn"
						required
						defaultValue={item?.recordedOn}
						className={input}
					/>
				</label>
				<label>
					Instrument number
					<input
						name="instrument"
						maxLength={80}
						defaultValue={item?.instrument ?? ""}
						className={input}
					/>
				</label>
				<label>
					Book and page
					<input
						name="book"
						maxLength={80}
						defaultValue={item?.book ?? ""}
						className={input}
					/>
				</label>
				<label>
					Library document
					<select
						name="documentId"
						defaultValue={item?.documentId ?? ""}
						className={input}
						title="Its own readers decide who can open it"
					>
						<option value="">None</option>
						{item?.documentId && !item.versionId && (
							<option value={item.documentId}>The linked document</option>
						)}
						{choices.documents.map((d) => (
							<option key={d.id} value={d.id}>
								{d.name}
							</option>
						))}
					</select>
				</label>
				<label>
					From, one name on each line
					<textarea
						name="grantors"
						defaultValue={item?.grantors.join("\n")}
						className={input}
					/>
				</label>
				<label>
					To, one name on each line
					<textarea
						name="grantees"
						defaultValue={item?.grantees.join("\n")}
						className={input}
					/>
				</label>
				<label>
					Home
					<select
						name="propertyId"
						defaultValue={item?.propertyId ?? ""}
						className={input}
					>
						<option value="">No single home</option>
						{choices.homes.map((h) => (
							<option key={h.id} value={h.id}>
								{h.street}
							</option>
						))}
					</select>
				</label>
				<label>
					Association land
					<select
						name="parcelId"
						defaultValue={item?.parcelId ?? ""}
						className={input}
					>
						<option value="">None</option>
						{choices.land.map((p) => (
							<option key={p.id} value={p.id}>
								{[p.label, p.number].filter(Boolean).join(" · ")}
							</option>
						))}
					</select>
				</label>
				<div className="grid content-start gap-2">
					<label>
						Refers to
						<select
							className={input}
							value=""
							title="For example the declaration an amendment changes. Choose as many as you need"
							onChange={(e) => setRefersTo([...refersTo, e.target.value])}
						>
							<option value="">
								{refersTo.length ? "Add another document" : "None"}
							</option>
							{others
								.filter((i) => !refersTo.includes(i.id))
								.map((i) => (
									<option key={i.id} value={i.id}>
										{i.title} · {displayDay(i.recordedOn)}
									</option>
								))}
						</select>
					</label>
					{refersTo.length > 0 && (
						<ul className="grid gap-1">
							{others
								.filter((i) => refersTo.includes(i.id))
								.map((i) => (
									<li
										key={i.id}
										className="flex flex-wrap items-center justify-between gap-2"
									>
										<span>
											{i.title} · {displayDay(i.recordedOn)}
										</span>
										<button
											type="button"
											className={button}
											aria-label={`Remove ${i.title}`}
											onClick={() =>
												setRefersTo(refersTo.filter((id) => id !== i.id))
											}
										>
											Remove
										</button>
									</li>
								))}
						</ul>
					)}
				</div>
			</div>
		</Save>
	);
}

export type Parcel = Ownership["land"][number];
export function Years({ parcel }: { parcel: Parcel }) {
	if (!parcel.years.length)
		return <p className={small}>No assessment on file.</p>;
	return (
		<div className="overflow-x-auto">
			<table className="w-full tabular-nums [overflow-wrap:normal]">
				<thead>
					<tr className="border-b text-left">
						<th className="py-1 pr-3">Year</th>
						<th className="py-1 pr-3 text-right">Assessed</th>
						<th className="py-1 pr-3">Owner on the roll</th>
						<th className="py-1">Class</th>
					</tr>
				</thead>
				<tbody>
					{[...parcel.years].reverse().map((y) => (
						<tr key={y.year} className="border-b last:border-0 align-top">
							<td className="py-1 pr-3">{y.year}</td>
							<td className="py-1 pr-3 text-right">{dollars(y.cents)}</td>
							<td className="py-1 pr-3" title={y.mailing ?? undefined}>
								{y.owners.join(", ")}
							</td>
							<td className="py-1">{y.class}</td>
						</tr>
					))}
				</tbody>
			</table>
		</div>
	);
}
export function Land({ data }: { data: Ownership }) {
	return (
		<div className="grid min-w-0 gap-4">
			{!data.land.length && (
				<p>
					No parcel is marked as association land. An assessment roll can add
					them.
				</p>
			)}
			{data.land.map((p) => (
				<section key={p.id} className={card}>
					<h2 className="font-semibold">{p.label || `Parcel ${p.number}`}</h2>
					<p className={small}>
						{[`Parcel ${p.number}`, p.lot && `Lot ${p.lot}`]
							.filter(Boolean)
							.join(" · ")}
					</p>
					<Years parcel={p} />
					{data.instruments
						.filter((i) => i.parcelId === p.id)
						.map((i) => (
							<div key={i.id} className="grid gap-1 border-t pt-2">
								<InstrumentRow item={i} />
							</div>
						))}
					{data.rights.edit && (
						<details>
							<summary className="cursor-pointer">Edit</summary>
							<div className="mt-2">
								<ParcelForm parcel={p} />
							</div>
						</details>
					)}
				</section>
			))}
			{data.rights.edit && (
				<details className={card}>
					<summary className="cursor-pointer font-semibold">
						Add association land
					</summary>
					<div className="mt-3">
						<ParcelForm />
					</div>
				</details>
			)}
		</div>
	);
}
export function ParcelForm({
	parcel,
	home,
}: {
	parcel?: Parcel;
	home?: string;
}) {
	return (
		<Save
			label={parcel ? "Save changes" : "Add parcel"}
			build={(d) => ({
				action: "parcel",
				...(parcel ? { id: parcel.id } : {}),
				number: value(d, "number"),
				propertyId: home ?? "",
				lot: value(d, "lot"),
				label: value(d, "label"),
			})}
		>
			<div className={grid}>
				<label>
					Parcel number
					<input
						name="number"
						required
						maxLength={80}
						defaultValue={parcel?.number}
						className={input}
					/>
				</label>
				<label>
					Lot on the recorded map
					<input
						name="lot"
						maxLength={80}
						defaultValue={parcel?.lot ?? ""}
						className={input}
					/>
				</label>
				{!home && (
					<label>
						What people call it
						<input
							name="label"
							maxLength={200}
							defaultValue={parcel?.label ?? ""}
							className={input}
						/>
					</label>
				)}
			</div>
		</Save>
	);
}

export function Entity({ data }: { data: Ownership }) {
	const { entity: e, rights } = data;
	const [open, setOpen] = useState(!e);
	return (
		<div className="grid min-w-0 gap-4">
			<section className={card}>
				<h2 className="font-semibold">What the state has on file</h2>
				{e && !open && (
					<>
						<dl className={grid}>
							{[
								["Legal name", e.legalName],
								["Filing number", e.filingNumber],
								["Formed on", displayDay(e.formedOn)],
								["Address for legal papers", e.serviceAddress],
							].map(
								([label, text]) =>
									text && (
										<div key={label}>
											<dt className={small}>{label}</dt>
											<dd className="whitespace-pre-line">{text}</dd>
										</div>
									),
							)}
						</dl>
						{data.legalName && data.legalName !== e.legalName && (
							<p className={small}>
								Settings give another legal name: {data.legalName}
							</p>
						)}
						{e.serviceAddress && (
							<p>
								{data.overdue && (
									<span className={`${alertTag} mr-2`}>Check the address</span>
								)}
								{e.confirmedOn
									? `Last confirmed ${displayDay(e.confirmedOn)}${e.confirmer ? ` by ${e.confirmer}` : ""}. Check it again by ${displayDay(e.due)}.`
									: `Nobody has confirmed the address for legal papers yet. Check it with the state every ${confirmMonths} months.`}
							</p>
						)}
						{rights.edit && (
							<div className="flex flex-wrap gap-2">
								{e.serviceAddress && (
									<Save
										label="The address is still right"
										build={() => ({ action: "confirm", revision: e.revision })}
									/>
								)}
								<button
									type="button"
									className={`${button} self-start`}
									onClick={() => setOpen(true)}
								>
									Edit
								</button>
							</div>
						)}
					</>
				)}
				{open && !rights.edit && <p>Nothing is on file here yet.</p>}
				{open && rights.edit && (
					<Save
						label="Save record"
						done={() => setOpen(false)}
						build={(d) => ({
							action: "entity",
							revision: e?.revision ?? 0,
							legalName: value(d, "legalName"),
							filingNumber: value(d, "filingNumber"),
							formedOn: value(d, "formedOn"),
							serviceAddress: value(d, "serviceAddress").replace(
								/\s*\n\s*/g,
								", ",
							),
						})}
					>
						<div className={grid}>
							<label>
								Legal name
								<input
									name="legalName"
									required
									maxLength={200}
									defaultValue={e?.legalName ?? data.legalName ?? ""}
									className={input}
								/>
							</label>
							<label>
								Filing number
								<input
									name="filingNumber"
									maxLength={80}
									defaultValue={e?.filingNumber ?? ""}
									className={input}
								/>
							</label>
							<label>
								Formed on
								<input
									type="date"
									name="formedOn"
									defaultValue={e?.formedOn ?? ""}
									className={input}
								/>
							</label>
							<label>
								Address for legal papers
								<input
									name="serviceAddress"
									maxLength={500}
									defaultValue={e?.serviceAddress ?? ""}
									className={input}
									title="Where the state sends papers served on the association"
								/>
							</label>
						</div>
					</Save>
				)}
			</section>
			<Aliases data={data} />
			<section className={card}>
				<h2 className="font-semibold">Filings</h2>
				{!data.filings.length && <p>No filing on file.</p>}
				<ul className="divide-y">
					{data.filings.map((f) => (
						<li key={f.id} className="grid gap-1 py-2">
							<p>
								{displayDay(f.filedOn)} ·{" "}
								<span className="font-medium">{f.kind}</span>
								{f.number && ` · ${f.number}`}
							</p>
							{f.address && <p className={small}>{f.address}</p>}
							{f.memo && <p>{f.memo}</p>}
							{f.versionId && (
								<a
									className="justify-self-start underline"
									href={fileOf("documents", f.versionId)}
								>
									Open the document
								</a>
							)}
						</li>
					))}
				</ul>
				{rights.edit && (
					<details>
						<summary className="cursor-pointer">Add a filing</summary>
						<div className="mt-2">
							<Save
								label="Add filing"
								build={(d) => ({
									action: "filing",
									filedOn: value(d, "filedOn"),
									kind: value(d, "kind"),
									number: value(d, "number"),
									address: value(d, "address"),
									memo: value(d, "memo"),
									documentId: value(d, "documentId"),
								})}
							>
								<div className={grid}>
									<label>
										Filing date
										<input
											type="date"
											name="filedOn"
											required
											className={input}
										/>
									</label>
									<label>
										Type
										<input
											name="kind"
											required
											maxLength={200}
											className={input}
										/>
									</label>
									<label>
										Number
										<input name="number" maxLength={80} className={input} />
									</label>
									<label>
										Address for legal papers
										<input name="address" maxLength={500} className={input} />
									</label>
									<label>
										Notes
										<input name="memo" maxLength={1000} className={input} />
									</label>
									<label>
										Library document
										<select name="documentId" className={input}>
											<option value="">None</option>
											{data.documents.map((d) => (
												<option key={d.id} value={d.id}>
													{d.name}
												</option>
											))}
										</select>
									</label>
								</div>
							</Save>
						</div>
					</details>
				)}
			</section>
		</div>
	);
}

// Other names that public records use for the association, a builder or another
// organization. An import reads them as one.
function Aliases({ data }: { data: Ownership }) {
	const { aliases, rights } = data;
	return (
		<section className={card}>
			<h2 className="font-semibold">Other names of organizations</h2>
			{!aliases.length && <p>No other name is on file.</p>}
			{aliases.length > 0 && (
				<ul className="divide-y">
					{aliases.map((a) => (
						<li
							key={a.id}
							className="flex flex-wrap items-center justify-between gap-2 py-2"
						>
							<p>
								<span className="font-medium">{a.other}</span>{" "}
								<span className={small}>is {a.name}</span>
							</p>
							{rights.edit && (
								<Save
									label="Remove"
									build={() => ({ action: "forget", id: a.id })}
								/>
							)}
						</li>
					))}
				</ul>
			)}
			{rights.edit && (
				<details>
					<summary className="cursor-pointer">Add a name</summary>
					<div className="mt-2">
						<Save
							label="Add name"
							build={(d) => ({
								action: "name",
								propertyId: "",
								name: value(d, "name"),
								other: value(d, "other"),
								same: true,
							})}
						>
							<div className={grid}>
								<label>
									Organization
									<input
										name="name"
										required
										maxLength={200}
										defaultValue={data.legalName ?? ""}
										className={input}
									/>
								</label>
								<label>
									Name in the records
									<input
										name="other"
										required
										maxLength={200}
										className={input}
									/>
								</label>
							</div>
						</Save>
					</div>
				</details>
			)}
		</section>
	);
}
