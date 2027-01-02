// Adapted from shadcn/ui, on React DayPicker. See THIRD-PARTY-NOTICES.md.
import { IconChevronLeft, IconChevronRight } from "@tabler/icons-react";
import type { ComponentProps } from "react";
import { DayPicker } from "react-day-picker";
import { cn } from "#/lib/utils";

const arrow =
	"absolute top-0 grid size-8 place-items-center hover:bg-muted aria-disabled:opacity-40";
const Chevron = ({ orientation }: { orientation?: string }) =>
	orientation === "left" ? (
		<IconChevronLeft size={16} aria-hidden />
	) : (
		<IconChevronRight size={16} aria-hidden />
	);
/** Days to choose from, one month or several. */
export function Calendar({
	className,
	...props
}: ComponentProps<typeof DayPicker>) {
	return (
		<DayPicker
			showOutsideDays
			className={cn("relative w-fit", className)}
			classNames={{
				months: "flex gap-4",
				month: "space-y-1",
				month_caption:
					"flex h-8 items-center justify-center text-sm font-medium",
				button_previous: cn(arrow, "left-0"),
				button_next: cn(arrow, "right-0"),
				weekday: "size-8 text-xs font-normal text-muted-foreground",
				day: "p-0 text-center",
				day_button:
					"size-8 text-sm tabular-nums hover:bg-muted focus-visible:-outline-offset-2",
				today: "font-bold underline underline-offset-4",
				outside: "text-muted-foreground opacity-60",
				disabled: "opacity-40",
				range_middle: "bg-accent text-accent-foreground",
				range_start: "bg-primary text-primary-foreground",
				range_end: "bg-primary text-primary-foreground",
				selected: "font-medium",
				hidden: "invisible",
			}}
			components={{ Chevron }}
			{...props}
		/>
	);
}
