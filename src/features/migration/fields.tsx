import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { useEffect, useId, useState } from "react";
import { button, input } from "../accounting/style";
import {
	type DateOrder,
	dateOrders,
	type From,
	from as fromSchema,
	joins,
	separators,
	type Trial,
} from "./input";
import { checkMapping, type migrationData } from "./migration.functions";

export type Data = Awaited<ReturnType<typeof migrationData>>;
export type Sheet = Data["sheets"][number];
export type Checked = NonNullable<
	Awaited<ReturnType<typeof checkMapping>>["result"]
>;
type Check = Checked["fields"][string];
export const card =
	"grid min-w-0 gap-3 rounded-xl border bg-card p-4 [overflow-wrap:anywhere]";
export const grid = "grid min-w-0 gap-3 sm:grid-cols-2";
export const small = "text-xs text-muted-foreground";
export const text = (data: FormData, key: string) =>
	String(data.get(key) ?? "").trim();
// "$1,250.50" and "-10.25" to cents. Null when it is not an amount.
export function dollars(value: string) {
	const match = /^([-−(])?\$?([\d,]+)(?:\.(\d{1,2}))?\)?$/.exec(value.trim());
	if (!match) return null;
	const cents =
		BigInt(match[2].replaceAll(",", "") || "0") * 100n +
		BigInt((match[3] ?? "").padEnd(2, "0"));
	return match[1] ? -cents : cents;
}
const names = {
	",": "a comma",
	";": "a semicolon",
	"/": "a slash",
	"-": "a hyphen",
	"(": "a parenthesis",
	" ": "a space",
} satisfies Record<(typeof separators)[number], string>;
const glue = {
	" ": "a space",
	", ": "a comma",
	"-": "a hyphen",
	"": "nothing",
} satisfies Record<(typeof joins)[number], string>;

// Reads the whole sheet on the server with the mapping as it stands, so that
// the values beside each field are the values the import will use.
export function useTrial(scope: string, input: Trial) {
	const usable = JSON.stringify({
		...input,
		mapping: Object.fromEntries(
			Object.entries(input.mapping).filter(
				([, value]) => fromSchema.safeParse(value).success,
			),
		),
	});
	const [settled, settle] = useState(usable);
	useEffect(() => {
		const timer = setTimeout(() => settle(usable), 300);
		return () => clearTimeout(timer);
	}, [usable]);
	return useQuery({
		queryKey: ["migration-trial", scope, settled],
		queryFn: () => checkMapping({ data: JSON.parse(settled) }),
		placeholderData: keepPreviousData,
		retry: false,
		gcTime: 0,
	}).data;
}

export function SheetPicker({
	sheets,
	index,
	header,
	choose,
}: {
	sheets: Sheet[];
	index: number;
	header: number;
	choose: (index: number, header?: number) => void;
}) {
	const sheet = sheets[index];
	const extra = sheet.overflow[header] ?? 0;
	return (
		<>
			<div className={grid}>
				{sheets.length > 1 && (
					<label>
						Sheet
						<select
							className={input}
							value={index}
							onChange={(e) => choose(Number(e.target.value))}
						>
							{sheets.map((s, i) => (
								<option value={i} key={s.name}>
									{s.name}
								</option>
							))}
						</select>
					</label>
				)}
				<label>
					Row with the headings
					<select
						className={input}
						value={header}
						onChange={(e) => choose(index, Number(e.target.value))}
					>
						{[...sheet.sample.entries()].map(([i, cells]) => (
							<option key={i + cells.join("/")} value={i}>
								{i + 1} · {cells.filter(Boolean).join(" / ").slice(0, 100)}
							</option>
						))}
					</select>
				</label>
			</div>
			{extra > 0 && (
				<p role="alert" className="border-l-4 border-destructive p-2">
					{extra} {extra === 1 ? "row has" : "rows have"} more values than
					headings. The headings may be one column off. Compare the values below
					each field with the original before you continue.
				</p>
			)}
		</>
	);
}

export function DateFormat({
	value,
	change,
}: {
	value: DateOrder;
	change: (value: DateOrder) => void;
}) {
	return (
		<label>
			Dates in this file
			<select
				className={input}
				value={value}
				onChange={(e) => change(e.target.value as DateOrder)}
			>
				{Object.entries(dateOrders).map(([id, label]) => (
					<option key={id} value={id}>
						{label}
					</option>
				))}
			</select>
		</label>
	);
}

type Options = Record<string, string>;
function Value({
	label,
	value,
	type,
	options,
	change,
	required,
}: {
	label: string;
	value: string;
	type?: "date";
	options?: Options;
	change: (value: string) => void;
	required?: boolean;
}) {
	const id = useId();
	return (
		<label className="block" htmlFor={id}>
			{label}
			{options ? (
				<select
					id={id}
					className={input}
					value={value}
					required={required}
					onChange={(e) => change(e.target.value)}
				>
					<option value="">Choose</option>
					{Object.entries(options).map(([id, name]) => (
						<option key={id} value={id}>
							{name}
						</option>
					))}
				</select>
			) : (
				<input
					id={id}
					className={input}
					type={type ?? "text"}
					value={value}
					maxLength={200}
					required={required}
					onChange={(e) => change(e.target.value)}
				/>
			)}
		</label>
	);
}

type Built = Exclude<From, number>;
const build = (value: From | undefined): Built =>
	typeof value === "object"
		? value
		: {
				parts: value === undefined ? [] : [{ column: value }],
				join: " ",
			};
// The simplest form that says the same, so that equal mappings are equal.
function simplest(value: Built): From {
	const { otherwise, values, ...rest } = value;
	const [first, ...more] = rest.parts;
	const words = values && Object.keys(values).length ? values : undefined;
	return first && !more.length && !first.take && !otherwise && !words
		? first.column
		: {
				...rest,
				...(otherwise ? { otherwise } : {}),
				...(words ? { values: words } : {}),
			};
}

// One field of the import and where its value comes from.
export function FieldPicker({
	label,
	sheet,
	header,
	value,
	change,
	check,
	required,
	type,
	options,
	words,
	hint,
}: {
	label: string;
	sheet: Sheet;
	header: number;
	value: From | undefined;
	change: (value: From | undefined) => void;
	check?: Check;
	required?: boolean;
	type?: "date";
	// Values to pick from, such as the funds of the association.
	options?: Options;
	// The options are also what each word of the source is translated to.
	words?: boolean;
	hint?: string;
}) {
	const id = useId();
	const headings = sheet.sample[header] ?? [];
	const current = build(value);
	const [several, setSeveral] = useState(
		current.parts.length > 1 || current.parts.some((p) => p.take),
	);
	const set = (next: Partial<Built>) =>
		change(simplest({ ...current, ...next }));
	// The choice for a word of the source: set here, or known from the word.
	const chosen = (word: Check["words"][number]) => {
		const own = current.values?.[word.text.toLowerCase()];
		if (own) return own;
		const known = word.value?.toLowerCase();
		return (
			Object.keys(options ?? {}).find((id) => id.toLowerCase() === known) ?? ""
		);
	};
	const failed = !check
		? 0
		: words && options
			? check.words
					.filter((w) => w.text && !chosen(w))
					.reduce((sum, w) => sum + w.count, 0)
			: check.failed;
	const column = (
		selected: number,
		pick: (column: number) => void,
		name: string,
	) => (
		<select
			aria-label={name}
			className={input}
			value={selected}
			onChange={(e) => pick(Number(e.target.value))}
		>
			{Array.from({ length: sheet.width }, (_, i) => i).map((i) => (
				<option key={i} value={i}>
					{i + 1} · {headings[i]?.trim() || "(no heading)"}
				</option>
			))}
		</select>
	);
	const mode =
		value === undefined
			? ""
			: several && current.parts.length
				? "several"
				: current.parts.length
					? String(current.parts[0].column)
					: "fixed";
	const part = (index: number, next: Partial<Built["parts"][number]>) =>
		set({
			parts: current.parts.map((p, i) => (i === index ? { ...p, ...next } : p)),
		});
	return (
		<fieldset className="grid min-w-0 content-start gap-2 rounded-lg border p-3">
			<legend className="px-1 font-medium">
				{label}
				{required && " *"}
			</legend>
			<select
				aria-label={`Source of ${label}`}
				aria-describedby={id}
				className={input}
				value={mode}
				required={required}
				onChange={(e) => {
					const choice = e.target.value;
					setSeveral(choice === "several");
					if (!choice) change(undefined);
					else if (choice === "fixed") change({ parts: [], join: " " });
					else if (choice === "several")
						change({
							...current,
							parts: current.parts.length ? current.parts : [{ column: 0 }],
						});
					else change(Number(choice));
				}}
			>
				<option value="">Not in this file</option>
				<option value="fixed">The same for every row</option>
				<option value="several">Combine or split columns</option>
				{Array.from({ length: sheet.width }, (_, i) => i).map((i) => (
					<option key={i} value={i}>
						{i + 1} · {headings[i]?.trim() || "(no heading)"}
					</option>
				))}
			</select>
			{hint && <p className={small}>{hint}</p>}
			{mode === "fixed" && (
				<Value
					label="Value"
					value={current.otherwise ?? ""}
					type={type}
					options={options}
					required
					change={(otherwise) => set({ otherwise: otherwise || undefined })}
				/>
			)}
			{mode === "several" && (
				<div className="grid gap-2">
					{current.parts.map((item, index) => (
						<div
							// biome-ignore lint/suspicious/noArrayIndexKey: columns are added and removed at the end
							key={index}
							className="grid grid-cols-2 gap-2"
						>
							{column(
								item.column,
								(next) => part(index, { column: next }),
								`${label}, column ${index + 1}`,
							)}
							<select
								aria-label={`${label}, part of column ${index + 1}`}
								className={input}
								value={item.take ? `${item.take}:${item.at}` : ""}
								onChange={(e) => {
									const [take, at] = [
										e.target.value.split(":")[0],
										e.target.value.slice(e.target.value.indexOf(":") + 1),
									];
									part(
										index,
										e.target.value
											? ({ take, at } as Built["parts"][number])
											: { take: undefined, at: undefined },
									);
								}}
							>
								<option value="">All of it</option>
								{separators.flatMap((at) =>
									(["before", "after"] as const).map((take) => (
										<option key={take + at} value={`${take}:${at}`}>
											The part {take} {names[at]}
										</option>
									)),
								)}
							</select>
						</div>
					))}
					<div className="flex flex-wrap items-end gap-2">
						<button
							type="button"
							className={button}
							disabled={current.parts.length >= 6}
							onClick={() =>
								set({
									parts: [
										...current.parts,
										{
											column: Math.min(
												(current.parts.at(-1)?.column ?? -1) + 1,
												sheet.width - 1,
											),
										},
									],
								})
							}
						>
							Add column
						</button>
						{current.parts.length > 1 && (
							<>
								<button
									type="button"
									className={button}
									onClick={() => set({ parts: current.parts.slice(0, -1) })}
								>
									Remove last
								</button>
								<label>
									Join with
									<select
										className={input}
										value={current.join}
										onChange={(e) =>
											set({ join: e.target.value as Built["join"] })
										}
									>
										{joins.map((join) => (
											<option key={join} value={join}>
												{glue[join]}
											</option>
										))}
									</select>
								</label>
							</>
						)}
					</div>
				</div>
			)}
			{mode !== "" &&
				mode !== "fixed" &&
				(current.otherwise ||
					((options || type) && (check?.blank ?? 0) > 0)) && (
					<Value
						label={`For ${check?.blank || "the"} blank ${check?.blank === 1 ? "cell" : "cells"}, use`}
						value={current.otherwise ?? ""}
						type={type}
						options={options}
						change={(otherwise) => set({ otherwise: otherwise || undefined })}
					/>
				)}
			{words && options && mode !== "" && mode !== "fixed" && !!check && (
				<div className="grid gap-2">
					{check.words
						.filter((w) => w.text)
						.map((word) => {
							const key = word.text.toLowerCase();
							return (
								<label
									key={key}
									className="grid grid-cols-2 items-center gap-2"
								>
									<span>
										{word.text} <span className={small}>× {word.count}</span>
									</span>
									<select
										className={input}
										value={chosen(word)}
										onChange={(e) => {
											const { [key]: _old, ...rest } = current.values ?? {};
											set({
												values: e.target.value
													? { ...rest, [key]: e.target.value }
													: rest,
											});
										}}
									>
										<option value="">Choose</option>
										{Object.entries(options).map(([id, name]) => (
											<option key={id} value={id}>
												{name}
											</option>
										))}
									</select>
								</label>
							);
						})}
				</div>
			)}
			<div id={id} className={small} aria-live="polite">
				{check && mode !== "" && mode !== "fixed" && (
					<>
						{check.samples.length > 0 && !(words && options) && (
							<p>{check.samples.map((s) => s.value).join(" · ")}</p>
						)}
						{failed > 0 && (
							<p className="font-medium text-destructive">
								{failed}{" "}
								{words && options
									? `${failed === 1 ? "row needs" : "rows need"} a choice above.`
									: `${failed === 1 ? "row fails" : "rows fail"}. ${check.failures
											.slice(0, 3)
											.map((f) => `Row ${f.row}: ${f.problem}`)
											.join(". ")}`}
							</p>
						)}
					</>
				)}
			</div>
		</fieldset>
	);
}
