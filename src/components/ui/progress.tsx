// Adapted from the progress blocks of dashboardblocks. See
// THIRD-PARTY-NOTICES.md.
import { Progress as Base } from "@base-ui/react/progress";
import { cn } from "#/lib/utils";

/** How far something is that will end, such as an upload. From 0 to 1. */
export function Progress({
	value,
	label,
	className,
}: {
	value: number;
	label: string;
	className?: string;
}) {
	return (
		<Base.Root
			value={Math.round(value * 100)}
			aria-label={label}
			className={cn("block h-1.5 w-full", className)}
		>
			<Base.Track className="h-full overflow-hidden rounded-full bg-muted">
				<Base.Indicator className="h-full bg-primary transition-[width] duration-200 motion-reduce:transition-none" />
			</Base.Track>
		</Base.Root>
	);
}

export type Segment = {
	label: string;
	value: number;
	// A class that fills it, such as `bg-chart-2`.
	fill: string;
};
/** The parts of one whole, with what each amounts to. */
export function SegmentBar({
	segments,
	format,
	label,
}: {
	segments: Segment[];
	format: (value: number) => string;
	label: string;
}) {
	const total = segments.reduce((sum, one) => sum + Math.max(0, one.value), 0);
	return (
		<figure aria-label={label} className="space-y-2">
			<div
				aria-hidden
				className="flex h-3 gap-0.5 overflow-hidden rounded-full bg-background"
			>
				{total > 0 ? (
					segments
						.filter((one) => one.value > 0)
						.map((one) => (
							<div
								key={one.label}
								className={cn("min-w-1", one.fill)}
								style={{ flexGrow: one.value, flexBasis: 0 }}
								title={`${one.label}: ${format(one.value)}`}
							/>
						))
				) : (
					<div className="flex-1 bg-muted" />
				)}
			</div>
			<ul className="flex flex-wrap gap-x-5 gap-y-1 text-sm">
				{segments.map((one) => (
					<li key={one.label} className="flex items-baseline gap-1.5">
						<span
							aria-hidden
							className={cn("size-2 shrink-0 self-center", one.fill)}
						/>
						<span className="text-muted-foreground">{one.label}</span>
						<span className="tabular-nums">{format(one.value)}</span>
					</li>
				))}
			</ul>
		</figure>
	);
}
