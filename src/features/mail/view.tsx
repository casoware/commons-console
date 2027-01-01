import { input } from "#/features/account/security";
import { problemText } from "./health";
import type { Operation } from "./input";
import type { readInbox } from "./mail.functions";

export type Inbox = Awaited<ReturnType<typeof readInbox>>;
export type Box = Inbox["available"][number];
export type Detail = NonNullable<Inbox["detail"]>;
export type Message = Detail["contents"][number];
export type Update = (value: Operation) => Promise<boolean>;
export const panel = "surface grid min-w-0 gap-3 [overflow-wrap:anywhere]";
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
export const states = {
	open: "Open",
	waiting: "Pending",
	resolved: "Closed",
} as const;
export const stateHint =
	"Pending waits for the other side. A new message opens it again.";
/**
 * How long ago, short enough for a list. The minute can change between the
 * server and the browser, so its element suppresses the hydration warning.
 */
export function age(time: string | Date) {
	const minutes = Math.max(0, (Date.now() - new Date(time).getTime()) / 60000);
	if (minutes < 1) return "now";
	if (minutes < 60) return `${Math.floor(minutes)} min`;
	if (minutes < 1440) return `${Math.floor(minutes / 60)} h`;
	return `${Math.floor(minutes / 1440)} d`;
}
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
	blank = "Unassigned",
	disabled,
	pick,
	slim,
}: {
	people: Inbox["people"];
	label?: string;
	value?: string | null;
	blank?: string;
	disabled?: boolean;
	// Acts on the choice at once. Without it the select is part of a form.
	pick?: (id: string | null) => void;
	// In a toolbar. The name of the field is in a tooltip there.
	slim?: boolean;
}) {
	const name = label ?? "Assigned to";
	return (
		<label className={slim ? "min-w-0" : "min-w-40 flex-1"} title={name}>
			<span className={slim ? "sr-only" : ""}>{name}</span>
			<select
				className={slim ? "field w-full max-w-44" : input}
				name="assignedTo"
				disabled={disabled}
				{...(pick
					? {
							value: value ?? "",
							onChange: (e) => pick(e.target.value || null),
						}
					: { defaultValue: value ?? "" })}
			>
				<option value="">{blank}</option>
				{people
					.filter((person) => person.eligible || person.id === value)
					.map((person) => (
						<option key={person.id} value={person.id}>
							{person.name}
							{!person.eligible ? " · can no longer answer" : ""}
						</option>
					))}
			</select>
		</label>
	);
}
