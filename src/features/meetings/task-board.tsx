import { useState } from "react";
import { Dialog } from "#/components/dialog";
import { Kanban } from "#/components/ui/kanban";
import { RecordLink } from "#/features/references/reference";
import { displayDay } from "../ownership/model";
import { field } from "../site/published";
import type { Line } from "./checklist";
import { Save } from "./controls";
import { states } from "./input";

type State = (typeof states)[number];
const named = (state: string) => state[0].toUpperCase() + state.slice(1);
const columns = states.map((id) => ({ id, title: named(id) }));
const idOf = (row: Line) => row.id;
const nameOf = (row: Line) => row.title;
/**
 * The tasks by status. Every change of a task keeps a line on what happened, so
 * dropping a card on another column asks for it.
 */
export function TaskBoard({ rows }: { rows: Line[] }) {
	const [moving, setMoving] = useState<{ row: Line; to: State }>();
	const today = new Date().toLocaleDateString("en-CA");
	const close = () => setMoving(undefined);
	return (
		<>
			<Kanban
				columns={columns}
				items={rows}
				itemId={idOf}
				itemName={nameOf}
				columnOf={(row) =>
					moving?.row.id === row.id ? moving.to : (row.status as State)
				}
				movable={() => true}
				onMove={(row, to) => setMoving({ row, to })}
			>
				{(row) => {
					const late =
						!!row.dueOn && row.dueOn < today && row.status !== "complete";
					return (
						<div className="space-y-1">
							<RecordLink id={row.id} className="font-medium hover:underline">
								{row.title}
							</RecordLink>
							<p className="text-xs text-muted-foreground">
								{row.about} · {row.office}
							</p>
							{row.dueOn && (
								<p
									className={`text-xs ${late ? "font-semibold text-destructive" : ""}`}
								>
									{late ? "Late, due" : "Due"} {displayDay(row.dueOn)}
								</p>
							)}
						</div>
					);
				}}
			</Kanban>
			{moving && (
				<Dialog
					title={`${moving.row.title}: ${moving.row.status} to ${moving.to}`}
					close={close}
				>
					<Save
						label="Record update"
						done={close}
						event={(v) => ({
							action: "progress",
							id: moving.row.id,
							revision: moving.row.revision,
							status: moving.to,
							note: v.note,
							evidenceId: "",
						})}
					>
						<label className="w-full">
							What happened
							<textarea name="note" required rows={3} className={field} />
						</label>
					</Save>
				</Dialog>
			)}
		</>
	);
}
