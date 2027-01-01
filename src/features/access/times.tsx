import { useSyncExternalStore } from "react";
import { input } from "#/features/account/security";
import { zonedInstant } from "./time";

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
export function Period({ end }: { end: "required" | "optional" | "none" }) {
	return (
		<>
			<label className={label}>
				Start · blank for now
				<input name="startsAt" type="datetime-local" className={input} />
			</label>
			{end !== "none" && (
				<label className={label}>
					End · {end}
					<input
						name="endsAt"
						type="datetime-local"
						required={end === "required"}
						className={input}
					/>
				</label>
			)}
		</>
	);
}
// Both fields of a form, as instants.
export function readPeriod(form: FormData, zone: string) {
	const at = (name: string) => {
		const local = String(form.get(name) ?? "");
		return local ? zonedInstant(local, zone) : undefined;
	};
	return { startsAt: at("startsAt"), endsAt: at("endsAt") };
}
