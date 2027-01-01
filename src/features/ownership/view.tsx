import { useQueryClient } from "@tanstack/react-query";
import { type FormEvent, type ReactNode, useState } from "react";
import { formatAmount } from "../accounting/journal";
import { primary } from "../accounting/style";
import type { Command } from "./input";
import { displayDay } from "./model";
import { editOwnership } from "./ownership.functions";

export const card =
	"grid min-w-0 gap-3 rounded-xl border bg-card p-4 [overflow-wrap:anywhere]";
export const grid = "grid min-w-0 gap-3 sm:grid-cols-2";
export const small = "text-xs text-muted-foreground";
export const tag =
	"inline-block rounded-md border px-1.5 py-0.5 text-xs font-medium";
export const alertTag = `${tag} border-warning`;
export const dollars = (cents: number | null) =>
	cents === null ? "" : formatAmount(BigInt(cents));
export const value = (data: FormData, key: string) =>
	String(data.get(key) ?? "").trim();
export const split = (text: string) =>
	text
		.split(/[\n;]/)
		.map((name) => name.trim())
		.filter(Boolean);

// A date of a transfer and the file that gives it.
export function Dated({
	label,
	fact,
}: {
	label: string;
	fact: { value: string; file: string } | null;
}) {
	if (!fact) return null;
	return (
		<span title={`From ${fact.file}`}>
			{label} {displayDay(fact.value)}
		</span>
	);
}

// Saves one change and reads every list of ownership again.
export function Save({
	label,
	build,
	children,
	done,
}: {
	label: string;
	build: (data: FormData) => Command;
	children?: ReactNode;
	done?: () => void;
}) {
	const client = useQueryClient();
	const [busy, setBusy] = useState(false);
	const [notice, setNotice] = useState("");
	async function submit(event: FormEvent<HTMLFormElement>) {
		event.preventDefault();
		const form = event.currentTarget;
		setBusy(true);
		setNotice("");
		try {
			const result = await editOwnership({ data: build(new FormData(form)) });
			if (!result.ok) return setNotice(result.message);
			await client.invalidateQueries({ queryKey: ["ownership"] });
			form.reset();
			setNotice("Saved.");
			done?.();
		} catch {
			setNotice("Check the fields and try again.");
		} finally {
			setBusy(false);
		}
	}
	return (
		<form className="grid min-w-0 gap-3" onSubmit={submit}>
			{children}
			{notice && <p role="status">{notice}</p>}
			<button
				type="submit"
				disabled={busy}
				className={`${primary} justify-self-start`}
			>
				{label}
			</button>
		</form>
	);
}
