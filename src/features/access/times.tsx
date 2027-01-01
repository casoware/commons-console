import { useState, useSyncExternalStore } from "react";
import { input } from "#/features/account/security";
import { zonedFormat, zonedInstant } from "./time";

const never = () => () => {};
// The clock on the viewer's device. The server does not know it, so the first
// paint uses the association's.
export const useViewerZone = (association: string) =>
	useSyncExternalStore(
		never,
		() => Intl.DateTimeFormat().resolvedOptions().timeZone || association,
		() => association,
	);
const label = "min-w-0 text-sm font-medium";
const hint = "mt-1 block font-normal text-muted-foreground";

// An end that somebody chooses on purpose. It is the only one that takes
// effect without a person, so the field says so with the date in it.
export function StopsAt({
	zone,
	required = false,
	what = "This right stops by itself",
	empty = required
		? "Nobody is asked first when this day comes."
		: "Leave it empty and the right lasts until somebody ends it.",
}: {
	zone: string;
	required?: boolean;
	what?: string;
	empty?: string;
}) {
	const [local, setLocal] = useState("");
	return (
		<label className={label}>
			Stops by itself · {required ? "required" : "optional"}
			<input
				name="endsAt"
				type="datetime-local"
				required={required}
				className={input}
				value={local}
				onChange={(event) => setLocal(event.target.value)}
			/>
			<span
				className={local ? "mt-1 block font-semibold" : hint}
				aria-live="polite"
			>
				{local
					? `${what} on ${zonedFormat(zone).format(new Date(zonedInstant(local, zone)))}. Nobody is asked first.`
					: empty}
			</span>
		</label>
	);
}
export const ExpectedEnd = () => (
	<label className={label}>
		Expected end · required
		<input
			name="expectedEnd"
			type="datetime-local"
			required
			className={input}
		/>
		<span className={hint}>
			A reminder, not a cut-off. The person keeps the access until somebody ends
			the term.
		</span>
	</label>
);
export const StartsAt = () => (
	<label className={label}>
		Start · blank for now
		<input name="startsAt" type="datetime-local" className={input} />
	</label>
);
// The dates of a form, as instants. A field that is not there gives no key.
export function readPeriod(form: FormData, zone: string) {
	const found: { startsAt?: string; endsAt?: string; expectedEnd?: string } =
		{};
	for (const name of ["startsAt", "endsAt", "expectedEnd"] as const) {
		const local = String(form.get(name) ?? "");
		if (local) found[name] = zonedInstant(local, zone);
	}
	return found;
}
