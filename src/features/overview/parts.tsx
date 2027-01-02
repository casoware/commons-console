import type { ReactNode } from "react";

/** A part of the overview: a heading, how many there are and where all are. */
export function Part({
	id,
	title,
	count,
	all,
	children,
}: {
	// For a link to it from the same page.
	id?: string;
	title: string;
	count?: number;
	all?: ReactNode;
	children: ReactNode;
}) {
	return (
		<section id={id} className="min-w-0">
			<div className="flex items-baseline gap-2 border-b pb-1.5">
				<h2 className="text-base font-semibold">{title}</h2>
				{!!count && (
					<span className="text-sm tabular-nums text-muted-foreground">
						{count}
					</span>
				)}
				<span className="ml-auto text-sm [&_a]:underline [&_a]:underline-offset-4">
					{all}
				</span>
			</div>
			{children}
		</section>
	);
}
export const line =
	"-mx-2 flex w-[calc(100%+1rem)] min-w-0 items-baseline gap-3 px-2 py-2 text-left text-sm hover:bg-muted/60";
export const none = "py-2 text-sm text-muted-foreground";
