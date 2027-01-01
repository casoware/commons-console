import type { ComponentProps } from "react";

/**
 * The decorated frame of the theme, for the one thing on a screen that must not
 * be missed. Use it once at most. Parts of a page are `surface`, and need no
 * frame.
 */
export function Frame({ className = "", ...props }: ComponentProps<"section">) {
	return (
		<section
			className={`theme-panel rounded-xl border bg-card p-5 ${className}`}
			{...props}
		/>
	);
}
