import { Link } from "@tanstack/react-router";
import { EvidenceField } from "../documents/evidence-field";
import { field, heading, panel } from "../site/published";
import { Save } from "./controls";
import type { readEvents } from "./events.functions";
import { states } from "./input";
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
export function Checklist({
	data,
	manage,
}: {
	data: Workspace;
	manage: boolean;
}) {
	const office = (id: string | null) => {
		const row = data.offices.find((o) => o.id === id);
		return row ? row.title + (row.filled ? "" : " · Vacant") : "Unassigned";
	};
	return (
		<section className={panel}>
			<h2 id="checklist" className={heading}>
				Annual checklist and follow-ups
			</h2>
			{manage && (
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
			)}
			{data.items.map((row) => (
				<details
					key={`${row.id}-${row.revision}`}
					className="space-y-3 border-t pt-3"
				>
					<summary className="cursor-pointer">
						<strong>
							{row.year ??
								(row.matter && `Matter: ${row.matter}`) ??
								data.rows.find((r) => r.id === row.meetingId)?.title ??
								"Meeting"}{" "}
							· {row.title}
						</strong>{" "}
						· {row.status} · {office(row.officeId)} ·{" "}
						{row.dueOn ?? "No due date"}
					</summary>
					{row.matterId && (
						<Link
							to="/app/matters"
							search={{ matter: row.matterId }}
							className="underline"
						>
							Open the matter
						</Link>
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
										href={`/api/documents?version=${h.evidenceId}`}
										className="underline"
									>
										{h.fileName}
									</a>
								)}
							</p>
						))}
				</details>
			))}
		</section>
	);
}
