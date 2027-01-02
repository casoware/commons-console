import type { ReactNode } from "react";
import { Hint } from "./hint";

/**
 * One line of a settings page: what it is at the left, its control at the right.
 * With more than one control in it, `group` says that the name covers them all.
 */
export function Setting({
	label,
	hint,
	note,
	group,
	children,
}: {
	label: string;
	// What somebody can ask for.
	hint?: string;
	// What everybody has to read, and what changes.
	note?: ReactNode;
	group?: boolean;
	children: ReactNode;
}) {
	const Tag = group ? "fieldset" : "label";
	return (
		<Tag
			className="grid min-w-0 items-center gap-x-6 gap-y-1 border-t py-2.5 text-sm first:border-t-0 sm:grid-cols-[minmax(0,1fr)_minmax(0,24rem)]"
			aria-label={group ? label : undefined}
		>
			<span className="min-w-0">
				<span className="font-medium">{label}</span>
				{hint && <Hint>{hint}</Hint>}
				{note && (
					<span className="block text-xs text-muted-foreground">{note}</span>
				)}
			</span>
			<span className="block min-w-0">{children}</span>
		</Tag>
	);
}

/** Saves the group of settings above it, and says how that went. */
export function SaveBar({
	label,
	busy,
	message,
	disabled,
}: {
	label: string;
	busy?: boolean;
	message?: string;
	disabled?: boolean;
}) {
	return (
		<div className="sticky bottom-0 z-10 flex min-w-0 flex-wrap items-center gap-4 border-t bg-background py-3">
			<button
				type="submit"
				disabled={busy || disabled}
				className="rounded-lg bg-primary px-4 py-2 text-sm font-medium text-primary-foreground disabled:opacity-50"
			>
				{busy ? "Saving…" : label}
			</button>
			<output aria-live="polite" className="min-w-0 text-sm">
				{message}
			</output>
		</div>
	);
}
