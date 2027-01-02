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
	// Narrows what is below to this part.
	press?: () => void;
	pressed?: boolean;
	hint?: string;
};
/** The parts of one whole, with what each amounts to. */
export function SegmentBar({
	segments,
	format,
	label,
	bare,
}: {
	segments: Segment[];
	format: (value: number) => string;
	label: string;
	// Only the bar, where the text beside it says what it shows.
	bare?: boolean;
}) {
	const some = segments.some((one) => one.pressed);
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
						.map(({ press, pressed, ...one }) => {
							const look = {
								className: cn(
									"min-w-1",
									one.fill,
									some && !pressed && "opacity-30",
								),
								style: { flexGrow: one.value, flexBasis: 0 },
								title: `${one.label}: ${format(one.value)}`,
							};
							return press ? (
								<button
									key={one.label}
									type="button"
									tabIndex={-1}
									onClick={press}
									{...look}
								/>
							) : (
								<div key={one.label} {...look} />
							);
						})
				) : (
					<div className="flex-1 bg-muted" />
				)}
			</div>
			{!bare && (
				<ul
					className={cn(
						"flex flex-wrap gap-y-1 text-sm",
						segments.some((one) => one.press) ? "-mx-1.5 gap-x-2" : "gap-x-5",
					)}
				>
					{segments.map((one) => {
						const inside = (
							<>
								<span
									aria-hidden
									className={cn("size-2 shrink-0 self-center", one.fill)}
								/>
								<span className="text-muted-foreground">{one.label}</span>
								<span className="tabular-nums">{format(one.value)}</span>
							</>
						);
						return (
							<li key={one.label} className="flex items-baseline gap-1.5">
								{one.press ? (
									<button
										type="button"
										aria-pressed={!!one.pressed}
										title={one.hint}
										onClick={one.press}
										className="flex min-h-8 items-baseline gap-1.5 px-1.5 py-1 hover:bg-muted aria-pressed:bg-accent aria-pressed:font-semibold"
									>
										{inside}
									</button>
								) : (
									inside
								)}
							</li>
						);
					})}
				</ul>
			)}
		</figure>
	);
}
