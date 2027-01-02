import { DialogButton } from "#/components/dialog";
import { type Column, Listing } from "#/components/listing";
import { fileOf } from "#/features/references/names";
import { RecordLink } from "#/features/references/reference";
import { EvidenceField } from "../documents/evidence-field";
import { field } from "../site/published";
import { Save } from "./controls";
import type { readEvents } from "./events.functions";
import { states } from "./input";
import { TaskBoard } from "./task-board";
export type Workspace = Awaited<ReturnType<typeof readEvents>>;
export function Files({
	data,
	value,
}: {
	data: Workspace;
	value?: string | null;
}) {
	return (
		<label>
			Supporting file
			<select className={field} name="evidenceId" defaultValue={value ?? ""}>
				<option value="">None</option>
				{data.documents.map((d) => (
					<option key={d.id} value={d.id}>
						{d.name} · v{d.version}
					</option>
				))}
			</select>
		</label>
	);
}
export function Assignment({
	data,
	item,
}: {
	data: Workspace;
	item?: Workspace["items"][number];
}) {
	return (
		<>
			<label>
				Responsible office
				<select
					name="officeId"
					defaultValue={item?.officeId ?? ""}
					className={field}
				>
					<option value="">Unassigned</option>
					{data.offices.map((o) => (
						<option key={o.id} value={o.id}>
							{o.title}
							{!o.filled && " · Vacant"}
						</option>
					))}
				</select>
			</label>
			<label>
				Due date
				<input
					type="date"
					name="dueOn"
					defaultValue={item?.dueOn ?? ""}
					className={field}
				/>
			</label>
		</>
	);
}
type Item = Workspace["items"][number];
export type Line = Item & { about: string; office: string };
const lineId = (row: Line) => row.id;
const columns: Column<Line>[] = [
	{ title: "Task", value: (r) => r.title, opens: true },
	{ title: "For", value: (r) => r.about, wide: true },
	{
		title: "Status",
		value: (r) => states.indexOf(r.status as (typeof states)[number]),
		show: (r) => <span className="capitalize">{r.status}</span>,
	},
	{ title: "Office", value: (r) => r.office, wide: true },
	{ title: "Due", value: (r) => r.dueOn ?? "" },
];
/** The tasks of the offices this person acts for. */
export const ownTasks = (data: Workspace) => {
	const own = new Set(data.offices.filter((o) => o.mine).map((o) => o.id));
	return data.items.filter((row) => row.officeId && own.has(row.officeId));
};
export function Checklist({
	data,
	manage,
	items,
	board,
}: {
	data: Workspace;
	manage: boolean;
	items: Item[];
	// By status in columns, instead of the list.
	board?: boolean;
}) {
	const office = (id: string | null) => {
		const row = data.offices.find((o) => o.id === id);
		return row ? row.title + (row.filled ? "" : " · Vacant") : "Unassigned";
	};
	const all = data.items.map((row) => ({
		...row,
		about: String(
			row.year ??
				(row.matter && `Matter: ${row.matter}`) ??
				data.rows.find((r) => r.id === row.meetingId)?.title ??
				"Meeting",
		),
		office: office(row.officeId),
	}));
	const shown = new Set(items.map((row) => row.id));
	const rows = all.filter((row) => shown.has(row.id));
	if (board) return <TaskBoard rows={rows} />;
	return (
		<Listing
			label="Annual checklist and follow-ups"
			rows={rows}
			all={all}
			columns={columns}
			id={lineId}
			empty="No tasks here."
			detail={(row) => (
				<div key={`${row.id}-${row.revision}`} className="space-y-3 text-sm">
					<h4 className="font-semibold">
						{row.about} · {row.title}
					</h4>
					<p className="text-muted-foreground">
						{row.status} · {row.office} · {row.dueOn ?? "No due date"}
					</p>
					{row.matterId && (
						<RecordLink id={row.matterId} className="underline">
							Open the matter
						</RecordLink>
					)}
					<Save
						grid
						label="Record update"
						event={(v) => ({
							action: "progress",
							id: row.id,
							revision: row.revision,
							status: v.status as (typeof states)[number],
							assignment: manage
								? { officeId: v.officeId, dueOn: v.dueOn }
								: undefined,
							note: v.note,
							evidenceId: v.evidenceId,
						})}
					>
						{manage && <Assignment item={row} data={data} />}
						<label>
							Status
							<select className={field} defaultValue={row.status} name="status">
								{states.map((s) => (
									<option key={s}>{s}</option>
								))}
							</select>
						</label>
						<EvidenceField
							kind="task"
							label="Supporting file"
							name="evidenceId"
							empty="None"
							options={data.taskFiles}
							className={field}
						/>
						<label>
							Update
							<textarea name="note" required className={field} />
						</label>
					</Save>
					{data.history
						.filter((h) => h.taskId === row.id)
						.map((h) => (
							<p key={h.id} className="border-t pt-2">
								{h.updatedAt.toLocaleString()} · {office(h.officeId)} ·{" "}
								{h.status} · {h.dueOn ?? "No due date"} · {h.note}{" "}
								{h.fileName && (
									<a
										href={fileOf("documents", h.evidenceId)}
										className="underline"
									>
										{h.fileName}
									</a>
								)}
							</p>
						))}
				</div>
			)}
		/>
	);
}
/** Starts the recurring tasks of a year. */
export function StartCycle() {
	return (
		<DialogButton label="Start cycle">
			<Save
				label="Start cycle"
				event={(v) => ({ action: "cycle", year: Number(v.year) })}
			>
				<label>
					Year
					<input
						type="number"
						min={1900}
						max={9999}
						name="year"
						className={field}
						required
					/>
				</label>
			</Save>
		</DialogButton>
	);
}
