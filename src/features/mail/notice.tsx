import { IconX } from "@tabler/icons-react";
import type { Desk } from "./use-inbox";

/** What happened, over the page. It moves nothing. */
export function Notice({ desk }: { desk: Desk }) {
	const { notice, setNotice } = desk;
	return (
		<div
			role="status"
			className="fixed top-16 right-4 z-40 flex max-w-sm items-center gap-2 rounded-lg border bg-popover py-1 pr-1 pl-3 text-sm shadow-md empty:hidden"
		>
			{notice && (
				<>
					<span
						className={`min-w-0 ${notice.failed ? "text-destructive" : ""}`}
					>
						{notice.text}
					</span>
					<button
						type="button"
						className="icon-button"
						aria-label="Hide"
						onClick={() => setNotice(undefined)}
					>
						<IconX size={16} aria-hidden />
					</button>
				</>
			)}
		</div>
	);
}
