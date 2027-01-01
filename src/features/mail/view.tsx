import { input } from "#/features/account/security";
import { problemText } from "./health";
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
// Whether new mail is arriving, in words. Everyone with access to the mailbox
// sees this, because a quiet inbox and a stopped one look the same.
export function syncStatus(box: Box): { warning: boolean; text: string } {
	const last = box.lastSync
		? `Last successful sync ${stamp(box.lastSync)}.`
		: "It has not synced yet.";
	if (box.retired)
		return { warning: false, text: "Retired. Its messages can be read." };
	if (box.syncState === "unconfigured")
		return { warning: false, text: "Not connected to a mail server yet." };
	if (box.failingSince)
		return {
			warning: true,
			text: `Not receiving new mail since ${stamp(box.failingSince)}. ${problemText(box.syncProblem)} ${last}`,
		};
	if (box.stale && box.lastSync)
		return {
			warning: true,
			text: `New mail may be missing. ${last} Syncs normally run every five minutes.`,
		};
	if (!box.autoSync)
		return { warning: true, text: `Automatic sync is off. ${last}` };
	if (box.syncState === "backfill")
		return { warning: false, text: `Still importing older mail. ${last}` };
	return { warning: false, text: last };
}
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
