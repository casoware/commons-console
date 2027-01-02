// Adapted from shadcn/ui. See THIRD-PARTY-NOTICES.md.
import { Popover as Base } from "@base-ui/react/popover";
import type { ComponentProps } from "react";
import { cn } from "#/lib/utils";

/** A small panel beside what opened it. Escape and a click elsewhere close it. */
export const Popover = Base.Root;
export const PopoverTrigger = Base.Trigger;
export function PopoverContent({
	className,
	align = "start",
	side = "bottom",
	...props
}: ComponentProps<typeof Base.Popup> &
	Pick<ComponentProps<typeof Base.Positioner>, "align" | "side">) {
	return (
		<Base.Portal>
			<Base.Positioner
				align={align}
				side={side}
				sideOffset={4}
				collisionPadding={8}
				className="z-50"
			>
				<Base.Popup
					data-slot="popover"
					className={cn(
						"max-h-(--available-height) max-w-(--available-width) overflow-auto rounded-xl border bg-popover p-3 text-sm text-popover-foreground shadow-lg outline-none",
						"transition-opacity duration-100 data-[ending-style]:opacity-0 data-[starting-style]:opacity-0 motion-reduce:transition-none",
						className,
					)}
					{...props}
				/>
			</Base.Positioner>
		</Base.Portal>
	);
}
export const PopoverTitle = Base.Title;
