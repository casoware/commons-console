// Adapted from the KPI and state blocks of dashboardblocks. See
// THIRD-PARTY-NOTICES.md.
import type { ComponentProps, ReactNode } from "react";
import { cn } from "#/lib/utils";

/**
 * Headline figures in one row, set apart by thin lines. Each is a link to the
 * screen behind it. A figure that somebody may not see is not in the row.
 */
export function StatRow({ className, ...props }: ComponentProps<"ul">) {
	return (
		<ul
			className={cn(
				"grid grid-cols-[repeat(auto-fit,minmax(10.5rem,1fr))] gap-px overflow-hidden border-y bg-border [&>li]:bg-background",
				className,
			)}
			{...props}
		/>
	);
}
export const statLink =
	"flex h-full min-w-0 flex-col gap-0.5 px-3 py-2.5 hover:bg-muted/60 focus-visible:-outline-offset-2";
/** The inside of one figure: what it is, the value and what it is made of. */
export function Stat({
	label,
	value,
	note,
	tone,
	children,
}: {
	label: string;
	value: ReactNode;
	note?: ReactNode;
	tone?: "warning";
	children?: ReactNode;
}) {
	return (
		<>
			<span className="text-xs text-muted-foreground">{label}</span>
			<strong className="text-xl leading-7 font-semibold tabular-nums">
				{value}
			</strong>
			{note && (
				<span
					className={cn(
						"text-xs tabular-nums",
						tone === "warning"
							? "font-medium text-destructive"
							: "text-muted-foreground",
					)}
				>
					{note}
				</span>
			)}
			{children}
		</>
	);
}
