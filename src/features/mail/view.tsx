import { input } from "#/features/account/security";
import type { Operation } from "./input";
import type { readInbox } from "./mail.functions";

export type Inbox = Awaited<ReturnType<typeof readInbox>>;
export type Box = Inbox["available"][number];
export type Detail = NonNullable<Inbox["detail"]>;
export type Message = Detail["contents"][number];
export type Update = (value: Operation) => Promise<boolean>;
export const panel =
	"grid min-w-0 gap-3 rounded-xl border p-4 bg-card [overflow-wrap:anywhere]";
export const row = "flex flex-wrap items-center gap-3";
export const split = "grid min-w-0 gap-3 sm:grid-cols-2";
export const minor = "text-xs text-muted-foreground";
export const field = (data: FormData, key: string) =>
	String(data.get(key) ?? "").trim();
export const stamp = (time: string | Date | null) =>
	time
		? new Date(time).toLocaleString(undefined, {
				dateStyle: "medium",
				timeStyle: "short",
			})
		: "";
export function Assignee({
	people,
	label,
	value,
}: {
	people: Inbox["people"];
	label?: string;
	value?: string | null;
}) {
	return (
		<label className="min-w-0 flex-1">
			{label ?? "Assigned to"}
			<select className={input} name="assignedTo" defaultValue={value ?? ""}>
				<option value="">Unassigned</option>
				{people
					.filter((person) => person.eligible || person.id === value)
					.map((person) => (
						<option key={person.id} value={person.id}>
							{person.name}
							{!person.eligible ? " · inactive" : ""}
						</option>
					))}
			</select>
		</label>
	);
}
