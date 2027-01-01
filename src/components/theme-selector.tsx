import { IconMoon, IconSun } from "@tabler/icons-react";
import { useEffect, useSyncExternalStore } from "react";
import { appearancePolicy } from "../appearance-policy";
import {
	type ColorPreference,
	preferenceSnapshot,
	serverPreferenceSnapshot,
	setPreference,
	subscribePreference,
} from "../lib/color-mode";

const subscribeHydration = () => () => {};
const clientReady = () => true;
const serverNotReady = () => false;

const names = { light: "Light", dark: "Dark", system: "System" };

// A square button for a header bar, with the choices in a native list over it.
export function ThemeSelector({ quiet }: { quiet?: boolean }) {
	const hydrated = useSyncExternalStore(
		subscribeHydration,
		clientReady,
		serverNotReady,
	);
	const preference = useSyncExternalStore(
		subscribePreference,
		preferenceSnapshot,
		serverPreferenceSnapshot,
	);
	if (!appearancePolicy.userSelectable || appearancePolicy.supported.length < 2)
		return null;
	return (
		<span
			title={`Color mode: ${names[preference]}`}
			className={`relative grid shrink-0 place-items-center rounded-lg hover:bg-muted ${quiet ? "size-9" : "size-10 border bg-card text-card-foreground"} has-focus-visible:outline-2 has-focus-visible:outline-offset-3 has-focus-visible:outline-ring`}
		>
			{/* The page's mode picks the icon, so the server need not know it. */}
			<IconSun size={20} className="dark:hidden" aria-hidden="true" />
			<IconMoon size={20} className="hidden dark:block" aria-hidden="true" />
			<select
				className="absolute inset-0 size-full cursor-pointer appearance-none bg-card text-card-foreground opacity-0"
				disabled={!hydrated}
				aria-label="Color mode"
				value={preference}
				onChange={(event) =>
					setPreference(event.target.value as ColorPreference)
				}
			>
				<option value="light">Light</option>
				<option value="dark">Dark</option>
				<option value="system">System</option>
			</select>
		</span>
	);
}

export function ColorModeSync() {
	useEffect(() => subscribePreference(() => {}), []);
	return null;
}
