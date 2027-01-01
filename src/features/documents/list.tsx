import {
	IconFile,
	IconFileSpreadsheet,
	IconFileText,
	IconFileTypePdf,
	IconFolder,
	IconHome,
	IconPhoto,
} from "@tabler/icons-react";
import { Link } from "@tanstack/react-router";
import { type DragEvent, type ReactNode, useRef, useState } from "react";
import { at, type LibrarySearch } from "./address";
import { type Audience, audienceWords } from "./audience";
import { AudienceMark } from "./audience-mark";
import type { LibraryItem } from "./browse.server";
import { type Load, type Place, useDesk, useDrop } from "./desk";
import { kindOf, sizeOf } from "./names";
import { button, count, date, day, plain } from "./styles";

const marks: Record<string, typeof IconFile> = {
	PDF: IconFileTypePdf,
	CSV: IconFileSpreadsheet,
	XLS: IconFileSpreadsheet,
	XLSX: IconFileSpreadsheet,
	ODS: IconFileSpreadsheet,
	DOC: IconFileText,
	DOCX: IconFileText,
	ODT: IconFileText,
	TXT: IconFileText,
	MD: IconFileText,
	PNG: IconPhoto,
	JPG: IconPhoto,
	JPEG: IconPhoto,
};
export function FileMark({ name, size = 16 }: { name: string; size?: number }) {
	const Mark = marks[kindOf(name)] ?? IconFile;
	return <Mark size={size} className="shrink-0" aria-hidden />;
}

/** Who a shared document was shared with, for that person. */
export const you = (row: LibraryItem) =>
	row.history.some((release) => release.audience === "household")
		? "your home"
		: "you";
const columns = {
	name: { label: "Name", hide: "" },
	kind: { label: "Kind", hide: "@max-xl:hidden" },
	size: { label: "Size", hide: "@max-xl:hidden" },
	version: { label: "Version", hide: "@max-2xl:hidden" },
	changed: { label: "Changed", hide: "@max-md:hidden" },
	audience: { label: "Who can see it", hide: "" },
} as const;
type Column = keyof typeof columns;
const value: Record<Column, (row: LibraryItem) => string | number> = {
	name: (row) => row.name,
	kind: (row) => kindOf(row.name),
	size: (row) => row.byteCount,
	version: (row) => row.version,
	changed: (row) => row.createdAt,
	audience: (row) => audienceWords[row.audience].name,
};
const compare = (a: string | number, b: string | number) =>
	typeof a === "number" && typeof b === "number"
		? a - b
		: String(a).localeCompare(String(b), "en", { numeric: true });

/** Folders and documents in rows, to choose, drag and open. */
export function Contents({
	folders,
	rows,
	around,
	keep = {},
	places,
	note,
	openId,
}: {
	folders: Place[];
	rows: LibraryItem[];
	// The audience of the folder that is shown.
	around?: Audience;
	// What the address keeps when a document opens, such as a search.
	keep?: LibrarySearch;
	// The rows come from many folders, so each names its own.
	places?: boolean;
	// Something to add below a name.
	note?: (row: LibraryItem) => ReactNode;
	openId?: string;
}) {
	const desk = useDesk();
	const { data, open, drag, name, trail } = desk;
	const { rights } = data;
	const [sort, setSort] = useState<{ by: Column; down: boolean }>();
	const ordered = sort
		? [...rows].sort(
				(a, b) =>
					compare(value[sort.by](a), value[sort.by](b)) *
						(sort.down ? -1 : 1) || compare(a.name, b.name),
			)
		: rows;
	const [chosen, setChosen] = useState<ReadonlySet<string>>(new Set());
	const last = useRef<string>(undefined);
	const movable = [
		...(rights.folders ? folders.map((folder) => folder.id) : []),
		...ordered.filter((row) => row.canAppend).map((row) => row.documentId),
	];
	// Only what is still on the screen.
	const picked = movable.filter((id) => chosen.has(id));
	const load = (ids: string[]): Load => ({
		folders: folders.filter((folder) => ids.includes(folder.id)),
		documents: rows.filter((row) => ids.includes(row.documentId)),
	});
	function pick(id: string, range: boolean) {
		const next = new Set(picked);
		const on = !next.has(id);
		const from = range && last.current ? movable.indexOf(last.current) : -1;
		const to = movable.indexOf(id);
		for (const one of from < 0
			? [id]
			: movable.slice(Math.min(from, to), Math.max(from, to) + 1))
			if (on) next.add(one);
			else next.delete(one);
		last.current = id;
		setChosen(next);
	}
	const start = (id: string) => ({
		draggable: movable.includes(id),
		onDragStart(event: DragEvent) {
			const ids = picked.includes(id) ? picked : [id];
			const all = load(ids);
			event.dataTransfer.effectAllowed = "move";
			event.dataTransfer.setData(
				"text/plain",
				[...all.folders, ...all.documents].map((row) => row.name).join("\n"),
			);
			drag(all);
		},
		onDragEnd: () => drag(undefined),
	});
	const box = (id: string, label: string) =>
		movable.length > 0 && (
			<td className="w-8 pr-0!">
				{movable.includes(id) && (
					<input
						type="checkbox"
						aria-label={`Select ${label}`}
						className="block size-4"
						checked={picked.includes(id)}
						onChange={() => {}}
						onClick={(event) => pick(id, event.shiftKey)}
					/>
				)}
			</td>
		);
	const selected = load(picked);
	const releasable = selected.documents.filter((row) => row.canPublish);
	return (
		<div className="@container">
			{picked.length > 0 && (
				<div className="sticky top-0 z-10 flex flex-wrap items-center gap-2 border-b bg-sidebar px-4 py-1.5 text-sm">
					<strong className="mr-1">{picked.length} selected</strong>
					<button
						type="button"
						className={button}
						onClick={() => open({ kind: "move", load: selected })}
					>
						Move to…
					</button>
					{releasable.length > 0 && !selected.folders.length && (
						<label className="flex items-center gap-1.5">
							Who can see them
							<select
								className="field"
								value=""
								onChange={(event) =>
									open({
										kind: "audience",
										to: event.target.value as Audience,
										what: {
											documentIds: releasable.map((row) => row.documentId),
										},
									})
								}
							>
								<option value="" disabled>
									Change…
								</option>
								{(["board", "member", "public"] as const).map((audience) => (
									<option key={audience} value={audience}>
										{audienceWords[audience].name}
									</option>
								))}
							</select>
						</label>
					)}
					<button
						type="button"
						className={plain}
						onClick={() => setChosen(new Set())}
					>
						Clear
					</button>
				</div>
			)}
			<div className="listing text-sm">
				<table>
					<thead>
						<tr>
							{movable.length > 0 && (
								<th className="w-8 pr-0!">
									<input
										type="checkbox"
										aria-label="Select all"
										className="block size-4"
										checked={picked.length === movable.length}
										ref={(input) => {
											if (input)
												input.indeterminate =
													picked.length > 0 && picked.length < movable.length;
										}}
										onChange={() =>
											setChosen(
												new Set(
													picked.length === movable.length ? [] : movable,
												),
											)
										}
									/>
								</th>
							)}
							{Object.entries(columns).map(([key, { label, hide }]) => {
								const by = key as Column;
								return (
									<th
										key={key}
										className={hide}
										aria-sort={
											sort?.by === by
												? sort.down
													? "descending"
													: "ascending"
												: undefined
										}
									>
										{/* A list on several pages has one order. */}
										{data.total > data.rows.length ? (
											label
										) : (
											<button
												type="button"
												onClick={() =>
													setSort(
														sort?.by === by && sort.down
															? undefined
															: { by, down: sort?.by === by },
													)
												}
											>
												{label}
											</button>
										)}
									</th>
								);
							})}
						</tr>
					</thead>
					<tbody>
						{folders.map((folder) => (
							<FolderRow
								key={folder.id}
								folder={folder}
								around={around}
								box={box(folder.id, folder.name)}
								start={start(folder.id)}
							/>
						))}
						{ordered.map((row) => {
							const folder = data.tree.find((one) => one.id === row.folderId);
							return (
								<tr
									key={row.documentId}
									className={`hover:bg-muted/50 ${openId === row.documentId ? "bg-sidebar-accent" : ""}`}
									{...start(row.documentId)}
								>
									{box(row.documentId, row.name)}
									<td className="w-full whitespace-normal!">
										<Link
											{...at(row.path, row.shared ? { view: "shared" } : keep)}
											draggable={false}
											className="flex items-start gap-2 font-medium [overflow-wrap:anywhere] hover:underline"
											aria-current={
												openId === row.documentId ? "true" : undefined
											}
											onKeyDown={(event) => {
												if (event.key !== "F2" || !row.canAppend) return;
												event.preventDefault();
												open({
													kind: "rename",
													id: row.documentId,
													name: row.name,
													folder: false,
												});
											}}
										>
											<span className="mt-0.5 text-muted-foreground">
												<FileMark name={row.name} />
											</span>
											{row.name}
										</Link>
										{places && (
											<span className="block pl-6 text-xs text-muted-foreground">
												{row.shared
													? `Shared with ${you(row)}`
													: trail(row.folderId) || name(null)}
											</span>
										)}
										{note?.(row)}
									</td>
									<td className={columns.kind.hide}>{kindOf(row.name)}</td>
									<td className={`tabular-nums ${columns.size.hide}`}>
										{sizeOf(row.byteCount)}
									</td>
									<td className={`tabular-nums ${columns.version.hide}`}>
										{row.version}
									</td>
									<td className={columns.changed.hide}>{day(row.createdAt)}</td>
									<td>
										<span className="flex items-center gap-1.5">
											{row.shared ? (
												<HomeMark word>
													{you(row) === "you" ? "You" : "Your home"}
												</HomeMark>
											) : (
												<AudienceMark
													audience={row.audience}
													parent={folder?.audience}
													word
												/>
											)}
											{row.homes > 0 && (
												<HomeMark>
													Shared with {count(row.homes, "home")}
												</HomeMark>
											)}
										</span>
									</td>
								</tr>
							);
						})}
					</tbody>
				</table>
			</div>
		</div>
	);
}
function HomeMark({ word, children }: { word?: boolean; children: ReactNode }) {
	const text = Array.isArray(children) ? children.join("") : String(children);
	return (
		<span className="inline-flex items-center gap-1.5" title={text}>
			<IconHome size={15} aria-hidden className="text-chart-5" />
			<span className={word ? "" : "sr-only"}>{text}</span>
		</span>
	);
}
function FolderRow({
	folder,
	around,
	box,
	start,
}: {
	folder: Place;
	around?: Audience;
	box: ReactNode;
	start: object;
}) {
	const { data, open } = useDesk();
	const { over, props } = useDrop(folder.id);
	const all = Object.values(folder.holds).reduce((a, b) => a + b, 0);
	return (
		<tr
			className={`hover:bg-muted/50 ${over ? "bg-primary/15 outline-2 outline-primary -outline-offset-2" : ""}`}
			{...start}
			{...props}
		>
			{box}
			<td className="w-full whitespace-normal!">
				<Link
					{...at(folder.path)}
					draggable={false}
					className="flex items-start gap-2 font-medium [overflow-wrap:anywhere] hover:underline"
					onKeyDown={(event) => {
						if (event.key !== "F2" || !data.rights.folders) return;
						event.preventDefault();
						open({
							kind: "rename",
							id: folder.id,
							name: folder.name,
							folder: true,
						});
					}}
				>
					<IconFolder size={16} className="mt-0.5 shrink-0" aria-hidden />
					{folder.name}
				</Link>
			</td>
			<td className={columns.kind.hide}>Folder</td>
			<td
				className={`text-muted-foreground ${columns.size.hide}`}
				title={`${count(all, "document")} in it and below`}
			>
				{count(all, "file")}
			</td>
			<td className={columns.version.hide} />
			<td className={columns.changed.hide} />
			<td>
				<AudienceMark audience={folder.audience} parent={around} word />
			</td>
		</tr>
	);
}
/** The dates of a version, where they matter. */
export const datesOf = (row: LibraryItem) =>
	[
		row.effectiveOn && `From ${date(row.effectiveOn)}`,
		row.expiresOn && `Ends ${date(row.expiresOn)}`,
		row.remindOn &&
			`${row.reminderDue ? "Reminder due since" : "Reminder on"} ${date(row.remindOn)}`,
	]
		.filter(Boolean)
		.join(" · ");
