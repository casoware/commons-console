// Adapted from the ReUI timeline. See THIRD-PARTY-NOTICES.md.
import type { ComponentProps, ReactNode } from "react";
import { cn } from "#/lib/utils";

/** What happened, the newest first, along one line. */
export function Timeline({ className, ...props }: ComponentProps<"ol">) {
	return <ol className={cn("relative", className)} {...props} />;
}
export function TimelineItem({
	mark,
	children,
	className,
	...props
}: ComponentProps<"li"> & {
	// An icon that says what kind of thing it was.
	mark: ReactNode;
}) {
	return (
		<li
			className={cn(
				"group/item relative flex min-w-0 gap-3 pb-3 last:pb-0",
				className,
			)}
			{...props}
		>
			<span
				aria-hidden
				className="absolute top-6 bottom-0 left-3 w-px -translate-x-1/2 bg-border group-last/item:hidden"
			/>
			<span
				aria-hidden
				className="grid size-6 shrink-0 place-items-center rounded-full bg-muted text-muted-foreground"
			>
				{mark}
			</span>
			<div className="min-w-0 flex-1 pt-0.5 text-sm">{children}</div>
		</li>
	);
}
