import { IconX } from "@tabler/icons-react";
import { type ReactNode, useId, useLayoutEffect, useRef } from "react";

/** A window over the page. Escape and the cross close it. */
export function Dialog({
	title,
	wide,
	close,
	children,
}: {
	title: string;
	wide?: boolean;
	close: () => void;
	children: ReactNode;
}) {
	const ref = useRef<HTMLDialogElement>(null);
	const id = useId();
	// Before the browser paints and before React takes the element away: only then
	// does closing give the focus back to what opened it.
	useLayoutEffect(() => {
		const dialog = ref.current;
		dialog?.showModal();
		return () => dialog?.close();
	}, []);
	return (
		<dialog
			ref={ref}
			aria-labelledby={id}
			className={`m-auto max-h-[94dvh] rounded-xl border bg-card p-4 text-sm text-foreground backdrop:bg-black/50 ${wide ? "w-[min(94vw,56rem)]" : "w-[min(94vw,30rem)]"}`}
			onCancel={(event) => {
				event.preventDefault();
				close();
			}}
		>
			<header className="mb-3 flex items-start justify-between gap-2">
				<h2 id={id} className="pt-1.5 text-base font-semibold break-words">
					{title}
				</h2>
				<button
					type="button"
					className="icon-button"
					aria-label="Close"
					title="Close"
					onClick={close}
				>
					<IconX size={18} aria-hidden />
				</button>
			</header>
			{children}
		</dialog>
	);
}
