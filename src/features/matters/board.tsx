import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { toast } from "sonner";
import { Dialog } from "#/components/dialog";
import { Kanban } from "#/components/ui/kanban";
import { RowLink } from "#/features/references/reference";
import { displayDay } from "../ownership/model";
import { alertTag, small, tag } from "../ownership/view";
import { kinds, statuses } from "./input";
import { saveMatter } from "./matters.functions";
import { CloseMatter, type List, today } from "./view";

type Row = List["rows"][number];
type Status = Row["status"];
const columns = [
	{ id: "open" as const, title: statuses.open },
	{ id: "waiting" as const, title: statuses.waiting },
	{ id: "closed" as const, title: "Closed in the last 30 days" },
];
const idOf = (row: Row) => row.id;
const nameOf = (row: Row) => row.title;
/**
 * The matters by status. Dropping one on another column is the same change as
 * its button on the matter, and closing asks for the outcome first.
 */
export function Board({ rows }: { rows: Row[] }) {
	const client = useQueryClient();
	const [moved, setMoved] = useState<{ row: Row; to: Status }>();
	const [closing, setClosing] = useState<Row>();
	async function move(row: Row, to: Status) {
		if (to === "closed") return setClosing(row);
		setMoved({ row, to });
		const error = await saveMatter({
			data: {
				action: "status",
				id: row.id,
				revision: row.revision,
				status: to,
			},
		}).then(
			(result) => result.error,
			() => "Not saved. Check the connection, then try again.",
		);
		if (error) toast.error(error);
		await client.invalidateQueries({ queryKey: ["matters"] });
		setMoved(undefined);
	}
	return (
		<>
			<Kanban
				columns={columns}
				items={rows}
				itemId={idOf}
				itemName={nameOf}
				columnOf={(row) => (moved?.row.id === row.id ? moved.to : row.status)}
				movable={(row) => row.manages && !moved}
				onMove={(row, to) => void move(row, to)}
			>
				{(m) => (
					<div className="space-y-1 [overflow-wrap:anywhere]">
						<RowLink id={m.id} className="font-medium hover:underline">
							{m.title}
						</RowLink>
						<p className={small}>
							{[kinds[m.kind], m.office].filter(Boolean).join(" · ")}
						</p>
						{m.status === "closed" ? (
							<p className={small}>{m.outcome}</p>
						) : (
							(m.due || m.questions > 0) && (
								<p className="flex flex-wrap items-center gap-1.5 text-xs">
									{m.due && (
										<span className={m.due < today() ? alertTag : ""}>
											{m.due < today() ? "Overdue, " : "Due "}
											{displayDay(m.due)}
										</span>
									)}
									{m.questions > 0 && (
										<span className={tag}>
											{m.questions} open{" "}
											{m.questions === 1 ? "question" : "questions"}
										</span>
									)}
								</p>
							)
						)}
					</div>
				)}
			</Kanban>
			{closing && (
				<Dialog
					title={`Close ${closing.title}`}
					close={() => setClosing(undefined)}
				>
					<CloseMatter matter={closing} done={() => setClosing(undefined)} />
				</Dialog>
			)}
		</>
	);
}
