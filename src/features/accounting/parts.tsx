// What the accounting pages are built from.
import { useQueryClient } from "@tanstack/react-query";
import { type ReactNode, useState } from "react";
import { Dialog } from "#/components/dialog";
import { formatAmount } from "./journal";
import { button, primary } from "./style";

/** Everything the accounting pages read is under this key. */
export const books = "books";
/** What was changed here is read again everywhere. */
export function useReread() {
	const cache = useQueryClient();
	return () => {
		// The counts beside the menu.
		void cache.invalidateQueries({ queryKey: ["menu"] });
		return cache.invalidateQueries({ queryKey: [books] });
	};
}

type Answer = { error: string | null };
const lost =
	"The answer got lost. Look at the page again before you repeat this.";
/** Runs one change at a time, and says how it went. */
export function useChange() {
	const reread = useReread();
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState("");
	const [message, setMessage] = useState("");
	async function run<T extends Answer>(
		change: () => Promise<T>,
		done?: string | ((answer: T) => string | undefined),
	): Promise<T | null> {
		setBusy(true);
		setError("");
		setMessage("");
		try {
			const answer = await change();
			if (answer.error) {
				setError(answer.error);
				return null;
			}
			await reread();
			setMessage((typeof done === "function" ? done(answer) : done) ?? "");
			return answer;
		} catch {
			setError(lost);
			return null;
		} finally {
			setBusy(false);
		}
	}
	return { busy, error, message, run, clear: () => setError("") };
}
export type Change = ReturnType<typeof useChange>;

/** How the last change went. It stays in view while the page scrolls. */
export function Said({ change }: { change: Change }) {
	return (
		<div className="sticky top-(--below-bar) z-10 bg-background text-sm empty:hidden print:hidden">
			{change.error && (
				<p role="alert" className="border-l-4 border-destructive px-3 py-2">
					{change.error}
				</p>
			)}
			<p role="status" className="py-1 text-muted-foreground empty:hidden">
				{change.busy ? "Saving…" : change.message}
			</p>
		</div>
	);
}

export const dollars = (cents: number | bigint | null) =>
	cents === null ? "–" : formatAmount(cents);
/** Amounts of a statement: a negative one is in parentheses. */
export const inParentheses = (cents: number | bigint) => {
	const text = formatAmount(cents).replace("−", "");
	return cents < 0 ? `(${text})` : text;
};

export type Figure = {
	label: string;
	value: ReactNode;
	hint?: string;
	// Something to do something about.
	alert?: boolean;
};
/** The numbers somebody needs beside the work, in one line. */
export function Figures({ items }: { items: (Figure | false | undefined)[] }) {
	return (
		<dl className="flex flex-wrap gap-x-7 gap-y-2 text-sm">
			{items.map(
				(item) =>
					item && (
						<div key={item.label} title={item.hint}>
							<dt className="text-xs text-muted-foreground">{item.label}</dt>
							<dd
								className={`font-semibold tabular-nums ${item.alert ? "text-destructive" : ""}`}
							>
								{item.value}
							</dd>
						</div>
					),
			)}
		</dl>
	);
}

/** Adds or changes one thing in a window over the page. */
export function FormDialog({
	title,
	submit,
	wide,
	danger,
	disabled,
	stay,
	next,
	close,
	save,
	children,
}: {
	title: string;
	submit: string;
	wide?: boolean;
	danger?: boolean;
	disabled?: boolean;
	// This step leads to another one in the same window.
	stay?: boolean;
	// Empties the form for another one. Enter then goes on to that.
	next?: () => void;
	close: () => void;
	// Says what is wrong, or nothing once it is saved.
	save: (fields: FormData) => Promise<string | null | undefined>;
	children: ReactNode;
}) {
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState("");
	return (
		<Dialog title={title} wide={wide} close={close}>
			<form
				className="space-y-3"
				onSubmit={async (event) => {
					event.preventDefault();
					const { submitter } = event.nativeEvent as SubmitEvent;
					const again = next && submitter?.getAttribute("value") === "next";
					setBusy(true);
					setError("");
					try {
						const problem = await save(new FormData(event.currentTarget));
						if (problem) setError(problem);
						else if (again) next?.();
						else if (!stay) close();
					} catch {
						setError(lost);
					} finally {
						setBusy(false);
					}
				}}
			>
				<fieldset disabled={busy} className="min-w-0 space-y-3">
					{children}
				</fieldset>
				{error && (
					<p role="alert" className="border-l-4 border-destructive px-3 py-1">
						{error}
					</p>
				)}
				<div className="flex justify-end gap-2">
					<button type="button" className={button} onClick={close}>
						{next ? "Close" : "Cancel"}
					</button>
					{next && (
						<button
							type="submit"
							value="next"
							disabled={busy || disabled}
							className={button}
						>
							{submit} and next
						</button>
					)}
					<button
						type="submit"
						disabled={busy || disabled}
						className={
							danger ? `${button} border-destructive text-destructive` : primary
						}
					>
						{busy ? "Saving…" : submit}
					</button>
				</div>
			</form>
		</Dialog>
	);
}
/** Saves from a dialog: what is wrong, or nothing and the pages read again. */
export function useDialogSave() {
	const reread = useReread();
	return async (change: () => Promise<Answer>) => {
		const { error } = await change();
		if (!error) await reread();
		return error;
	};
}
export const loading = <p role="status">Loading…</p>;
export const Failed = ({ error }: { error: Error | null }) => (
	<p role="alert">{error?.message ?? "This did not load. Try again."}</p>
);
export const text = (fields: FormData, name: string) =>
	String(fields.get(name) ?? "").trim();
