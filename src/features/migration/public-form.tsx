import { Link, useRouteContext } from "@tanstack/react-router";
import { type FormEvent, useState } from "react";
import { button, input, primary } from "../accounting/style";
import {
	type Basis,
	bases,
	type TransferKind,
	transferKinds,
} from "../ownership/model";
import { choices } from "./cells";
import {
	type Data,
	DateFormat,
	FieldPicker,
	grid,
	SheetPicker,
	small,
	text,
	useTrial,
} from "./fields";
import {
	type Options,
	type Outcome,
	options as optionsSchema,
	type Result,
} from "./history-model";
import type { DateOrder } from "./input";
import { keepPreset } from "./migration.functions";
import {
	matchHeadings,
	type PublicColumn,
	type PublicMapping,
	type PublicUse,
	publicColumns,
	publicLabel,
	type RowChoice,
	required,
} from "./public-model";
import { type Act, Agreement, Rehearsal } from "./rehearsal";

const hints: Partial<Record<PublicColumn, string>> = {
	parcel: "Finds the home first. The address is next, then the lot.",
	transferKind:
		"Helps to suggest the kind. You can change each row in the rehearsal.",
	ordinary: "Many lists mark sales between relatives or at a low price.",
	related:
		"For example the lien that a satisfaction releases. Separate several with a semicolon.",
	deedDate: "The day on the deed. It is not the recording date.",
	file: "Links the library document with this file name.",
	book: "Often the same number as the instrument, written another way.",
};
const dated = ["recorded", "deedDate", "closed", "contract", "filed"];

export function PublicForm({
	id,
	use,
	data,
	act,
	refresh,
}: {
	id: string;
	use: PublicUse;
	data: Data;
	act: Act;
	refresh: () => Promise<unknown>;
}) {
	const { access } = useRouteContext({ from: "/app" });
	const { sheets, homes } = data;
	const presets = data.presets.filter((p) => p.use === use);
	const start = (sheet: number, header?: number) => {
		const found = sheets[sheet].suggested[use];
		const same = header === undefined || header === found.header;
		const mapping = (same ? found.mapping : {}) as PublicMapping;
		return {
			sheet,
			header: header ?? found.header,
			mapping,
			// Fields that start without a column wait below the others.
			main: (Object.keys(publicColumns[use]) as PublicColumn[]).filter(
				(field) =>
					mapping[field] !== undefined || required[use].includes(field),
			),
			rows: [] as RowChoice[],
		};
	};
	const [table, setTable] = useState(() => start(0));
	const [dates, setDates] = useState<DateOrder>("iso");
	const [basis, setBasis] = useState<Basis | "">("");
	const [surnameFirst, setSurnameFirst] = useState(false);
	const [strangers, setStrangers] = useState(false);
	const [agreement, setAgreement] = useState("");
	const [notice, setNotice] = useState("");
	const [lost, setLost] = useState<PublicColumn[]>([]);
	const [round, setRound] = useState(0);
	const [done, setDone] = useState<Result>();
	const [preview, setPreview] = useState<{
		options: Options;
		result: Result;
	}>();
	const { sheet, header, mapping, main } = table;
	const trial = useTrial(id, { source: id, sheet, header, dates, mapping });
	const fields = Object.keys(publicColumns[use]) as PublicColumn[];
	const used = (Object.keys(mapping) as PublicColumn[]).some((f) =>
		dated.includes(f),
	);
	const edit = () => {
		setPreview(undefined);
		setDone(undefined);
	};
	async function rehearse(rows = table.rows) {
		const parsed = optionsSchema.safeParse({
			sourceId: id,
			agreement,
			plan: {
				type: use,
				sheet,
				header,
				mapping,
				...(used ? { dates } : {}),
				...(use === "transfers" && basis ? { basis } : {}),
				...(surnameFirst ? { surnameFirst } : {}),
				...(strangers ? { strangers: "skip" } : {}),
				...(rows.length ? { rows } : {}),
			},
		});
		if (!parsed.success) {
			const missing = required[use].filter((f) => mapping[f] === undefined);
			return setNotice(
				missing.length
					? `Choose where these come from: ${missing.map((f) => publicLabel(use, f)).join(", ")}.`
					: "Check the fields and the approval.",
			);
		}
		setNotice("");
		const result = await act({ kind: "rehearse", options: parsed.data });
		setPreview(result ? { options: parsed.data, result } : undefined);
	}
	const load = (preset: (typeof presets)[number]) => {
		edit();
		const { mapping, lost } = matchHeadings(
			preset.preset,
			sheets[sheet].sample[header],
		);
		setTable({
			...table,
			mapping,
			main: fields.filter(
				(f) =>
					mapping[f] !== undefined ||
					lost.includes(f) ||
					required[use].includes(f),
			),
			rows: [],
		});
		setLost(lost);
		setDates(preset.preset.dates ?? "iso");
		setBasis(preset.preset.basis ?? "");
		setSurnameFirst(!!preset.preset.surnameFirst);
		setRound(round + 1);
	};
	const picker = (field: PublicColumn) => (
		<FieldPicker
			key={field}
			label={publicLabel(use, field)}
			sheet={sheets[sheet]}
			header={header}
			value={mapping[field]}
			required={required[use].includes(field)}
			type={dated.includes(field) ? "date" : undefined}
			options={choices[field]}
			words={field in choices}
			hint={hints[field]}
			check={trial?.result?.fields[field]}
			change={(value) => {
				edit();
				const { [field]: _old, ...rest } = mapping;
				setLost(lost.filter((f) => f !== field));
				setTable({
					...table,
					mapping: value === undefined ? rest : { ...rest, [field]: value },
				});
			}}
		/>
	);
	const rest = fields.filter((f) => !main.includes(f));
	return (
		<div className="grid min-w-0 gap-3">
			{presets.length > 0 && (
				<Presets presets={presets} load={load} refresh={refresh} />
			)}
			{lost.length > 0 && (
				<p role="alert" className="border-l-4 border-l-warning pl-3">
					This file has no column for{" "}
					{lost.map((f) => publicLabel(use, f)).join(", ")}. Choose it again.
				</p>
			)}
			<form
				className="grid min-w-0 gap-3"
				onSubmit={(event) => {
					event.preventDefault();
					void rehearse();
				}}
			>
				<SheetPicker
					sheets={sheets}
					index={sheet}
					header={header}
					choose={(index, row) => {
						edit();
						setLost([]);
						setTable(start(index, row));
					}}
				/>
				<div className={grid}>
					{use === "transfers" && (
						<label>
							What kind of list this is *
							<select
								className={input}
								required
								value={basis}
								onChange={(e) => {
									edit();
									setBasis(e.target.value as Basis | "");
								}}
							>
								<option value="">Choose</option>
								{Object.entries(bases).map(([value, label]) => (
									<option key={value} value={value}>
										{label}
									</option>
								))}
							</select>
							<span className={small}>
								An index of deeds decides the recording date and the names. A
								list of sales decides the closing date and the price.
							</span>
						</label>
					)}
					{used && (
						<DateFormat
							value={dates}
							change={(value) => {
								edit();
								setDates(value);
							}}
						/>
					)}
				</div>
				{use !== "filings" && (
					<div className="grid gap-1">
						<label>
							<input
								type="checkbox"
								checked={surnameFirst}
								onChange={(e) => {
									edit();
									setSurnameFirst(e.target.checked);
								}}
							/>{" "}
							Names start with the last name, without a comma
						</label>
						{use !== "instruments" && (
							<label>
								<input
									type="checkbox"
									checked={strangers}
									onChange={(e) => {
										edit();
										setStrangers(e.target.checked);
									}}
								/>{" "}
								Leave out every row that matches no home
							</label>
						)}
					</div>
				)}
				{trial?.error && <p role="alert">{trial.error}</p>}
				<div key={`${sheet}-${header}-${round}`} className="grid min-w-0 gap-3">
					<div className={grid}>{main.map(picker)}</div>
					{rest.length > 0 && (
						<details>
							<summary className="cursor-pointer font-medium">
								More fields · {rest.length}
							</summary>
							<div className={`${grid} mt-2`}>{rest.map(picker)}</div>
						</details>
					)}
				</div>
				<div
					onChange={(e) => {
						setPreview(undefined);
						setAgreement((e.target as HTMLInputElement).value.trim());
					}}
				>
					<Agreement />
				</div>
				{notice && <p role="alert">{notice}</p>}
				<button type="submit" className={`${primary} justify-self-start`}>
					Rehearse batch
				</button>
			</form>
			<SavePreset
				use={use}
				refresh={refresh}
				preset={{
					headings: sheets[sheet].sample[header] ?? [],
					mapping,
					...(used ? { dates } : {}),
					...(basis ? { basis } : {}),
					...(surnameFirst ? { surnameFirst: true as const } : {}),
				}}
			/>
			{done && (done.totals.counts.pending ?? 0) > 0 && (
				<p role="status" className="border-l-4 border-l-warning pl-3">
					The roster differs from the record of title at{" "}
					{done.totals.counts.pending}{" "}
					{done.totals.counts.pending === 1 ? "home" : "homes"}.{" "}
					{access.actions.includes("properties.transfer") ? (
						<Link
							to="/app/ownership"
							search={{ tab: "changes" }}
							className="underline"
						>
							Review the roster changes
						</Link>
					) : (
						"Nothing changed there. An office that transfers homes reviews it under Ownership."
					)}
				</p>
			)}
			{preview && (
				<Rehearsal
					key={preview.result.snapshot}
					{...preview}
					act={async (action) => {
						const result = await act(action);
						if (action.kind === "apply" && result)
							setDone({ ...result, totals: preview.result.totals });
						return result;
					}}
					done={() => setPreview(undefined)}
					decide={(row) => (
						<Decide
							key={row.row}
							row={row}
							use={use}
							homes={homes}
							choice={table.rows.find((r) => r.row === row.row)}
							others={preview.result.rows}
							change={(choices) => {
								const changed = new Set([
									row.row,
									...choices.map((c) => c.row),
								]);
								const rows = [
									...table.rows.filter((r) => !changed.has(r.row)),
									...choices,
								].sort((a, b) => a.row - b.row);
								setTable({ ...table, rows });
								void rehearse(rows);
							}}
						/>
					)}
				/>
			)}
		</div>
	);
}

// What a person decides about one row: whose home it is, what the deed did, and
// whether it is a transfer already known.
function Decide({
	row,
	use,
	homes,
	choice,
	others,
	change,
}: {
	row: Outcome;
	others: readonly Outcome[];
	use: PublicUse;
	homes: Data["homes"];
	choice?: RowChoice;
	change: (choices: RowChoice[]) => void;
}) {
	const { ask } = row;
	const [place, setPlace] = useState(
		ask?.common ? "common" : (ask?.home ?? ""),
	);
	// The other rows one answer can hold for.
	const alike = (ask?.like ?? []).flatMap(({ what, key }) => {
		const rows = others.filter((o) =>
			o.ask?.like.some((l) => l.what === what && l.key === key),
		);
		return rows.length > 1 ? [{ what, rows: rows.map((r) => r.row) }] : [];
	});
	const [skip, setSkip] = useState(!ask);
	const [notice, setNotice] = useState("");
	if (choice)
		return (
			<button
				type="button"
				className={`${button} justify-self-start`}
				onClick={() => change([])}
			>
				Undo my choice for this row
			</button>
		);
	function submit(event: FormEvent<HTMLFormElement>) {
		event.preventDefault();
		const d = new FormData(event.currentTarget);
		const shared = alike.find((a) => a.what === text(d, "scope"));
		const rows = shared?.rows ?? [row.row];
		if (skip)
			return change(rows.map((r) => ({ row: r, skip: text(d, "reason") })));
		const home = text(d, "home");
		const kind = text(d, "kind") as TransferKind | "";
		const same = text(d, "same");
		const next = {
			row: row.row,
			...(home === "common"
				? { common: true as const }
				: home && home !== ask?.home
					? { home }
					: {}),
			...(d.has("alias") ? { alias: true as const } : {}),
			// Leaving out a mortgage is a decision, although it is suggested.
			...(kind && (kind !== ask?.kind || (kind === "none" && !row.outcome))
				? { kind }
				: {}),
			...(same ? { same: /^\d+$/.test(same) ? Number(same) : same } : {}),
		};
		if (Object.keys(next).length < 2)
			return setNotice("Change something, or leave the row out.");
		// The home holds for every row of a parcel. What a deed did holds for the
		// rows of that deed, and which transfer a row means only for the row.
		const { same: _same, kind: did, ...where } = next;
		const both = {
			...where,
			...(did && shared?.what === "deed" ? { kind: did } : {}),
		};
		change(
			rows.flatMap((r) =>
				r === row.row
					? [next]
					: Object.keys(both).length > 1
						? [{ ...both, row: r }]
						: [],
			),
		);
	}
	return (
		<details open={row.issues.length > 0}>
			<summary className="cursor-pointer">Change</summary>
			<form className="mt-2 grid min-w-0 gap-2" onSubmit={submit}>
				{ask && (
					<label>
						<input
							type="checkbox"
							checked={skip}
							onChange={(e) => setSkip(e.target.checked)}
						/>{" "}
						Leave this row out
					</label>
				)}
				{skip || !ask ? (
					<label>
						Reason
						<input className={input} name="reason" required maxLength={200} />
					</label>
				) : (
					<div className={grid}>
						<label>
							Home
							<select
								className={input}
								name="home"
								value={place}
								onChange={(e) => setPlace(e.target.value)}
							>
								<option value="">
									{use === "instruments" ? "No single home" : "Choose"}
								</option>
								{use !== "transfers" && (
									<option value="common">Association land</option>
								)}
								{homes.map((h) => (
									<option key={h.id} value={h.id}>
										{h.name}
									</option>
								))}
							</select>
						</label>
						{ask.kind && (
							<label>
								What the deed did
								<select className={input} name="kind" defaultValue={ask.kind}>
									{Object.entries(transferKinds).map(([value, label]) => (
										<option key={value} value={value}>
											{label}
										</option>
									))}
								</select>
							</label>
						)}
						{ask.same.length > 0 && (
							<label>
								Same transfer as
								<select className={input} name="same" defaultValue="">
									<option value="">Decide from the file</option>
									<option value="new">None. This is another transfer</option>
									{ask.same.map((s) => (
										<option key={s.value} value={s.value}>
											{s.label}
										</option>
									))}
								</select>
							</label>
						)}
					</div>
				)}
				{!skip && use === "parcels" && place === "common" && ask?.owner && (
					<label>
						<input type="checkbox" name="alias" /> {ask.owner} is another name
						of the association. Remember it for later files
					</label>
				)}
				{alike.length > 0 && (
					<label>
						Apply to
						<select className={input} name="scope" defaultValue="">
							<option value="">Only this row</option>
							{alike.map(({ what, rows }) => (
								<option key={what} value={what}>
									All {rows.length} rows for this {what}
								</option>
							))}
						</select>
					</label>
				)}
				{notice && <p role="alert">{notice}</p>}
				<button type="submit" className={`${button} justify-self-start`}>
					Save and rehearse again
				</button>
			</form>
		</details>
	);
}

type Saved = Data["presets"][number];
function Presets({
	presets,
	load,
	refresh,
}: {
	presets: Saved[];
	load: (preset: Saved) => void;
	refresh: () => Promise<unknown>;
}) {
	const [picked, pick] = useState("");
	const [notice, setNotice] = useState("");
	const preset = presets.find((p) => p.id === picked);
	return (
		<div className="flex min-w-0 flex-wrap items-end gap-2">
			<label className="min-w-0 grow">
				Saved mapping
				<select
					className={input}
					value={picked}
					onChange={(e) => {
						pick(e.target.value);
						const next = presets.find((p) => p.id === e.target.value);
						if (next) load(next);
					}}
				>
					<option value="">Suggested from the headings</option>
					{presets.map((p) => (
						<option key={p.id} value={p.id}>
							{p.name}
						</option>
					))}
				</select>
			</label>
			{preset && (
				<button
					type="button"
					className={button}
					onClick={async () => {
						const { error } = await keepPreset({
							data: { action: "remove", id: preset.id },
						});
						setNotice(error ?? "");
						if (error) return;
						pick("");
						await refresh();
					}}
				>
					Delete this mapping
				</button>
			)}
			{notice && <p role="alert">{notice}</p>}
		</div>
	);
}
function SavePreset({
	use,
	preset,
	refresh,
}: {
	use: PublicUse;
	preset: Saved["preset"];
	refresh: () => Promise<unknown>;
}) {
	const [notice, setNotice] = useState("");
	return (
		<details>
			<summary className="cursor-pointer">
				Save this mapping for the next file
			</summary>
			<form
				className="mt-2 flex min-w-0 flex-wrap items-end gap-2"
				onSubmit={async (event) => {
					event.preventDefault();
					const name = text(new FormData(event.currentTarget), "name");
					const { error } = await keepPreset({
						data: { action: "save", use, name, preset },
					});
					setNotice(error ?? "Mapping saved.");
					if (!error) await refresh();
				}}
			>
				<label className="min-w-0 grow">
					Name
					<input
						className={input}
						name="name"
						required
						maxLength={80}
						title="A name you already use replaces that mapping"
					/>
				</label>
				<button type="submit" className={button}>
					Save mapping
				</button>
				{notice && <p role="status">{notice}</p>}
			</form>
		</details>
	);
}
