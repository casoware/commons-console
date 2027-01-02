import { Popover, PopoverContent, PopoverTrigger } from "./ui/popover";

/**
 * What somebody can ask for, instead of a paragraph that is always there. A
 * pointer reads it, and so does a press.
 */
export function Hint({ children }: { children: string }) {
	return (
		<Popover>
			<PopoverTrigger
				// No button element: inside a label that would take the place of the
				// field as what the label is for.
				nativeButton={false}
				render={<span />}
				title={children}
				aria-label={children}
				onClick={(event) => event.preventDefault()}
				className="ml-1.5 cursor-help inline-grid size-5 shrink-0 place-items-center rounded-full border align-middle font-sans text-xs font-normal text-muted-foreground print:hidden"
			>
				?
			</PopoverTrigger>
			<PopoverContent className="max-w-sm">{children}</PopoverContent>
		</Popover>
	);
}
