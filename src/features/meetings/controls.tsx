import { useQueryClient } from "@tanstack/react-query";
import { type ReactNode, useState } from "react";
import { toast } from "sonner";
import { Actions, useClose, useInWindow } from "#/components/dialog";
import type { Edit } from "../communications/input";
import { Body, button, field, primary } from "../site/published";
import { changeEvent, changeNotice } from "./events.functions";
import type { Change } from "./input";
export const local = (date?: Date | null) =>
	date
		? new Date(+date - date.getTimezoneOffset() * 60000)
				.toISOString()
				.slice(0, 16)
		: "";
export const time = (s: string) => (s ? new Date(s).toISOString() : "");
export const timezone = () => Intl.DateTimeFormat().resolvedOptions().timeZone;
export function Text({
	name,
	title,
	initial = "",
}: {
	name: string;
	title: string;
	initial?: string;
}) {
	const [text, setText] = useState(initial);
	return (
		<div className="min-w-0 grow space-y-2 sm:col-span-2">
			<label>
				{title}
				<textarea
					className={field}
					name={name}
					required
					rows={5}
					maxLength={12000}
					value={text}
					onChange={(e) => setText(e.target.value)}
				/>
			</label>
			{text && (
				<details>
					<summary className="cursor-pointer">Preview</summary>
					<Body text={text} />
				</details>
			)}
		</div>
	);
}
type Values = Record<string, string>;
type Props = {
	label: string;
	children?: ReactNode;
	grid?: boolean;
	// Once it is saved, for example to close a dialog.
	done?: () => void;
} & (
	| { event: (v: Values) => Change; notice?: never }
	| { notice: (v: Values) => Edit; event?: never }
);
export function Save(props: Props) {
	const client = useQueryClient();
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState("");
	const [reset, setReset] = useState(0);
	const close = useClose();
	const inWindow = useInWindow();
	return (
		<form
			key={reset}
			onSubmit={async (event) => {
				event.preventDefault();
				const data = Object.fromEntries(
					new FormData(event.currentTarget),
				) as Values;
				setBusy(true);
				setError("");
				try {
					const { ok, message } = props.notice
						? {
								ok: await changeNotice({ data: props.notice(data) }),
								message: undefined,
							}
						: await changeEvent({ data: props.event(data) });
					if (!ok) {
						setError(
							message ??
								(props.notice
									? "Check the dates and your right to send. Refresh before retrying."
									: "Check dates, permissions and record status. Refresh before retrying."),
						);
						return;
					}
					await Promise.all(
						["events", "desk", "community", "votes"].map((key) =>
							client.invalidateQueries({ queryKey: [key] }),
						),
					);
					setReset((n) => n + 1);
					toast("Saved");
					props.done?.();
					close();
				} catch {
					setError("Change unconfirmed. Refresh before trying again.");
				} finally {
					setBusy(false);
				}
			}}
		>
			<fieldset
				disabled={busy}
				className={
					"min-w-0 items-end gap-3 disabled:opacity-50 " +
					(props.grid ? "grid sm:grid-cols-2" : "flex flex-wrap")
				}
			>
				{props.children}
				<Actions>
					<button type="submit" className={inWindow ? primary : button}>
						{props.label}
					</button>
				</Actions>
			</fieldset>
			{error && (
				<p className="mt-2 text-destructive" role="alert">
					{error}
				</p>
			)}
		</form>
	);
}
