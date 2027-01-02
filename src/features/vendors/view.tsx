import type { FormEvent } from "react";
import { apart } from "#/features/access/labels";
import { parseAmount } from "../accounting/journal";
import { input } from "../accounting/style";
import type { Command } from "./input";
import type { readDirectory } from "./vendors.functions";

export type Data = Awaited<ReturnType<typeof readDirectory>>;
export type Vendor = Data["list"][number];
export type Bill = Data["bills"][number];
export type Save = (
	command: Command,
	// What the page says once it is saved.
	done?: string,
) => Promise<boolean>;
export const card = "surface grid min-w-0 gap-3 [overflow-wrap:anywhere]";
/** What can be done with the open record, in one row. */
export const acts = "flex min-w-0 flex-wrap items-center gap-2";
/** A form in a window. */
export const sheet = "grid min-w-0 gap-3";
export const split = "grid min-w-0 gap-3 sm:grid-cols-2";
export const row = "flex min-w-0 flex-wrap items-center gap-3";
export const hint = "text-xs text-muted-foreground";
export function form(event: FormEvent<HTMLFormElement>) {
	event.preventDefault();
	return new FormData(event.currentTarget);
}
export const field = (d: FormData, name: string) =>
	String(d.get(name) ?? "").trim();
export const dollars = (d: FormData, name = "amount") =>
	parseAmount(field(d, name)) ?? 0;
export function Amount({
	label = "Amount",
	value,
	required = true,
}: {
	label?: string;
	value?: number | null;
	required?: boolean;
}) {
	return (
		<label>
			{label} (USD)
			<input
				className={`${input} tabular-nums`}
				name="amount"
				type="text"
				inputMode="decimal"
				pattern="[0-9]+([.][0-9]{1,2})?"
				required={required}
				defaultValue={
					value
						? `${Math.floor(value / 100)}.${String(value % 100).padStart(2, "0")}`
						: ""
				}
			/>
		</label>
	);
}
export function Person({
	data,
	label = "Person",
	name = "userId",
	value,
}: {
	data: Data;
	label?: string;
	name?: string;
	value?: string | null;
}) {
	return (
		<label>
			{label}
			<select className={input} name={name} defaultValue={value ?? ""} required>
				<option disabled value="">
					Choose a person
				</option>
				{apart(data.people, (p) => p.name).map((p) => (
					<option key={p.id} value={p.id}>
						{p.label}
					</option>
				))}
			</select>
		</label>
	);
}
