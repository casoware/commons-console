import { type ComponentProps, type ReactNode, useEffect, useRef } from "react";

/** A column with its own scroll, as high as the window below the top bar. */
export function Pane({ className = "", ...props }: ComponentProps<"div">) {
	return (
		<div
			className={`min-w-0 @3xl:h-[calc(100dvh-var(--bar))] @3xl:overflow-y-auto ${className}`}
			{...props}
		/>
	);
}
/**
 * A list beside the record that is open. Where both do not fit, the list gives
 * way to the record, and `back` in the record leads to the list again.
 */
export function SplitView({
	list,
	open,
	children,
}: {
	list: ReactNode;
	// Whether a record is open.
	open: boolean;
	children: ReactNode;
}) {
	return (
		<div className="@container min-w-0">
			<div className="@3xl:grid @3xl:grid-cols-[minmax(16rem,20rem)_minmax(0,1fr)]">
				<Pane className={`@3xl:border-r ${open ? "@max-3xl:hidden" : ""}`}>
					{list}
				</Pane>
				<Pane className={`relative ${open ? "" : "@max-3xl:hidden"}`}>
					{children}
				</Pane>
			</div>
		</div>
	);
}

const typing = (target: EventTarget | null) =>
	target instanceof HTMLElement &&
	(target.isContentEditable ||
		!!target.closest("input:not([type=checkbox]), textarea, select"));
/** Keys for the whole page that stay out of the way of typing and dialogs. */
export function useKeys(keys: Record<string, () => void>) {
	const latest = useRef(keys);
	useEffect(() => {
		latest.current = keys;
	});
	useEffect(() => {
		const press = (event: KeyboardEvent) => {
			if (event.ctrlKey || event.metaKey || event.altKey) return;
			if (event.defaultPrevented || typing(event.target)) return;
			if (document.querySelector("dialog[open]")) return;
			const act = latest.current[event.key];
			if (!act) return;
			event.preventDefault();
			act();
		};
		window.addEventListener("keydown", press);
		return () => window.removeEventListener("keydown", press);
	}, []);
}
