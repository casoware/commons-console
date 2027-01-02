import { IconX } from "@tabler/icons-react";
import {
	createContext,
	type ReactNode,
	use,
	useEffect,
	useId,
	useLayoutEffect,
	useRef,
	useState,
} from "react";
import { toast } from "sonner";

const plain =
	"rounded-lg border px-3 py-2 text-sm font-medium hover:bg-muted disabled:opacity-50";
/**
 * What the page says about the last change. A window is in front of the page, so
 * it repeats what was said since it opened.
 */
export const SaidContext = createContext("");
let windows: ((text: string) => void)[] = [];
/** Why something was not saved: in the window in front, or else over the page. */
export function refuse(text: string) {
	const front = windows.at(-1);
	if (front) front(text);
	else toast.error(text);
}
const CloseContext = createContext<(() => void) | undefined>(undefined);
const none = () => {};
/** Closes the window that a form is in, for when it is saved. */
export const useClose = () => use(CloseContext) ?? none;
/** Whether a form is in a window, where its button is the main one. */
export const useInWindow = () => !!use(CloseContext);
/** The buttons below a form. In a window the first one leaves without saving. */
export function Actions({ children }: { children: ReactNode }) {
	const close = use(CloseContext);
	return (
		<div
			className={`col-span-full flex flex-wrap gap-2 ${close ? "w-full justify-end" : ""}`}
		>
			{close && (
				<button type="button" className={plain} onClick={close}>
					Cancel
				</button>
			)}
			{children}
		</div>
	);
}

/**
 * A form that closes its window once `save` says it went through, and cannot be
 * sent twice meanwhile. Without a window it only keeps the second press away.
 */
export function DialogForm({
	save,
	label,
	disabled,
	className = "grid min-w-0 gap-3",
	button = "rounded-lg bg-primary px-4 py-2 text-sm font-medium text-primary-foreground disabled:opacity-50",
	children,
}: {
	save: (form: FormData) => Promise<unknown>;
	label: ReactNode;
	// Whether something is still missing that no field shows by itself.
	disabled?: boolean;
	className?: string;
	button?: string;
	children?: ReactNode;
}) {
	const close = useClose();
	const [busy, setBusy] = useState(false);
	const [failed, setFailed] = useState(false);
	return (
		<form
			onSubmit={async (event) => {
				event.preventDefault();
				if (busy) return;
				const form = new FormData(event.currentTarget);
				setBusy(true);
				setFailed(false);
				try {
					if (await save(form)) close();
				} catch {
					// What was entered could not even be read.
					setFailed(true);
				} finally {
					setBusy(false);
				}
			}}
		>
			<fieldset disabled={busy} className={className}>
				{children}
				{failed && (
					<p
						role="alert"
						className="col-span-full border-l-4 border-primary px-3 py-1"
					>
						Could not save. Check the fields and try again.
					</p>
				)}
				<Actions>
					<button type="submit" className={button} disabled={disabled}>
						{label}
					</button>
				</Actions>
			</fieldset>
		</form>
	);
}

/**
 * A window over the page. Escape and the cross close it. A wide one holds a
 * long form, so they ask first when something was entered.
 */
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
	const said = use(SaidContext);
	const entered = useRef(false);
	const leave = () => {
		if (
			!wide ||
			!entered.current ||
			window.confirm("Close without saving what you entered?")
		)
			close();
	};
	const [before, setBefore] = useState(said);
	// Every change clears it first.
	if (before && !said) setBefore("");
	const [refused, setRefused] = useState("");
	useEffect(() => {
		windows = [...windows, setRefused];
		return () => {
			windows = windows.filter((one) => one !== setRefused);
		};
	}, []);
	// Before the browser paints and before React takes the element away: only then
	// does closing give the focus back to what opened it.
	useLayoutEffect(() => {
		const dialog = ref.current;
		const opener = document.activeElement;
		dialog?.showModal();
		return () => {
			dialog?.close();
			// A button is off while its page saves, and then it takes no focus.
			setTimeout(() => {
				if (
					document.activeElement === document.body &&
					opener instanceof HTMLElement
				)
					opener.focus({ preventScroll: true });
			});
		};
	}, []);
	// The first field, and not the cross. Again for the next step of a window that
	// asks in more than one: its title says so.
	// biome-ignore lint/correctness/useExhaustiveDependencies: the step
	useLayoutEffect(() => {
		const dialog = ref.current;
		if (!dialog) return;
		const first = () => {
			const field = [
				...dialog.querySelectorAll<HTMLElement>(
					"input:not([type=hidden]), select, textarea",
				),
			].find((one) => !one.matches(":disabled") && one.offsetParent);
			field?.focus({ preventScroll: true });
			return !!field;
		};
		if (first()) return;
		// The form may still be loading.
		const entry = document.activeElement;
		const loading = new MutationObserver(() => {
			if (document.activeElement !== entry || first()) loading.disconnect();
		});
		loading.observe(dialog, { childList: true, subtree: true });
		return () => loading.disconnect();
	}, [title]);
	return (
		<dialog
			ref={ref}
			aria-labelledby={id}
			className={`m-auto max-h-[94dvh] rounded-xl border bg-card p-4 text-sm text-foreground backdrop:bg-black/50 ${wide ? "w-[min(94vw,56rem)]" : "w-[min(94vw,30rem)]"}`}
			onCancel={(event) => {
				event.preventDefault();
				// A window inside this one, or a field that lost its files.
				if (event.target === event.currentTarget) leave();
			}}
			onInput={(event) => {
				if ((event.target as Element).closest("form")) entered.current = true;
			}}
			onSubmitCapture={() => setRefused("")}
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
					onClick={leave}
				>
					<IconX size={18} aria-hidden />
				</button>
			</header>
			<CloseContext value={close}>{children}</CloseContext>
			{(refused || (said && said !== before)) && (
				<p role="alert" className="mt-3 border-l-4 border-primary px-3 py-1">
					{refused || said}
				</p>
			)}
		</dialog>
	);
}

/**
 * A button that opens its form in a window. Everything that adds or changes one
 * thing and does not fit into its row opens this way. The form ends with
 * `Actions` and calls `useClose` once it is saved.
 */
export function DialogButton({
	label,
	title,
	hint,
	wide,
	disabled,
	open: at = false,
	className = plain,
	children,
}: {
	label: ReactNode;
	// The heading of the window, where the button alone does not say it.
	title?: string;
	// What a pointer on the button reads.
	hint?: string;
	wide?: boolean;
	disabled?: boolean;
	// Whether the page starts with it.
	open?: boolean;
	className?: string;
	children: ReactNode;
}) {
	// The form keeps the record it was opened with. Somebody else may save
	// meanwhile, and the page reads that: the server then has to refuse.
	const [form, setForm] = useState(at ? children : undefined);
	return (
		<>
			<button
				type="button"
				className={`${className} justify-self-start`}
				title={hint}
				disabled={disabled}
				aria-haspopup="dialog"
				onClick={() => setForm(children)}
			>
				{label}
			</button>
			{form && (
				<Dialog
					title={title ?? (typeof label === "string" ? label : "")}
					wide={wide}
					close={() => setForm(undefined)}
				>
					{form}
				</Dialog>
			)}
		</>
	);
}
