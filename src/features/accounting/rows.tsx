import { type ReactNode, useEffect, useRef, useState } from "react";

/** One column: what it sorts by, and what it shows when that differs. */
export type Col<T> = {
	title: string;
	// What the title does not say.
	hint?: string;
	value: (row: T) => string | number | null;
	show?: (row: T) => ReactNode;
	// Numbers, aligned to the right.
	amount?: true;
	// Left out on a phone.
	wide?: true;
	// Takes the room that is left, and wraps.
	grows?: true;
	// Controls have no order.
	fixed?: true;
};
export type Chosen<T> = {
	ids: string[];
	change: (ids: string[]) => void;
	can: (row: T) => boolean;
	// Chosen already, and not to be changed here.
	fixed?: (row: T) => boolean;
	name: (row: T) => string;
};
const step =
	"min-h-9 rounded-lg border px-3 py-1.5 font-medium hover:bg-muted disabled:opacity-50";
const compare = (a: string | number | null, b: string | number | null) =>
	typeof a === "number" && typeof b === "number"
		? a - b
		: String(a ?? "").localeCompare(String(b ?? ""), "en", { numeric: true });

/**
 * A dense table whose rows open in place, under the row that was chosen. Choose
 * several with the checkboxes, and a range with shift.
 */
export function Rows<T>({
	label,
	rows,
	id,
	columns,
	sort,
	open,
	onOpen,
	detail,
	chosen,
	footer,
	empty,
	size = 50,
}: {
	label: string;
	rows: T[];
	id: (row: T) => string;
	columns: Col<T>[];
	// The column sorted at first, by title. The order of `rows` otherwise.
	sort?: { by: string; down?: boolean };
	open?: string;
	onOpen?: (id: string) => void;
	detail?: (row: T) => ReactNode;
	chosen?: Chosen<T>;
	footer?: ReactNode;
	empty: ReactNode;
	size?: number;
}) {
	const [sorting, setSorting] = useState(sort);
	const [at, setAt] = useState(0);
	const anchor = useRef("");
	const column = columns.find((one) => one.title === sorting?.by);
	const sorted = column
		? [...rows].sort(
				(a, b) =>
					compare(column.value(a), column.value(b)) * (sorting?.down ? -1 : 1),
			)
		: rows;
	const pages = Math.max(1, Math.ceil(sorted.length / size));
	const where = open ? sorted.findIndex((row) => id(row) === open) : -1;
	// The page with the open row comes first, until somebody turns the page.
	const [turned, setTurned] = useState<string>();
	// A record that an address names may be far down.
	const named = useRef<HTMLTableRowElement>(null);
	useEffect(() => {
		named.current?.scrollIntoView({ block: "center" });
	}, []);
	const page = Math.min(
		where >= 0 && turned !== open ? Math.floor(where / size) : at,
		pages - 1,
	);
	const shown = sorted.slice(page * size, (page + 1) * size);
	const turn = (to: number) => {
		setTurned(open);
		setAt(to);
	};
	const width = columns.length + (chosen ? 1 : 0);
	const choose = (row: T, on: boolean, range: boolean) => {
		if (!chosen) return;
		const key = id(row);
		const index = (one: string) => shown.findIndex((item) => id(item) === one);
		const from = range ? index(anchor.current) : -1;
		const to = index(key);
		const taken =
			from < 0
				? [key]
				: shown
						.slice(Math.min(from, to), Math.max(from, to) + 1)
						.filter(chosen.can)
						.map(id);
		anchor.current = key;
		const next = new Set(chosen.ids);
		for (const one of taken)
			if (on) next.add(one);
			else next.delete(one);
		chosen.change([...next]);
	};
	const able = chosen
		? shown.filter((row) => chosen.can(row) && !chosen.fixed?.(row)).map(id)
		: [];
	const all = able.length > 0 && able.every((one) => chosen?.ids.includes(one));
	if (!rows.length)
		return <p className="py-6 text-center text-muted-foreground">{empty}</p>;
	const cell = (one: Col<T>) =>
		`${one.amount ? "text-right tabular-nums whitespace-nowrap" : ""} ${one.wide ? "max-md:hidden" : ""} ${one.grows ? "w-full" : ""}`;
	return (
		<div className="min-w-0 space-y-2">
			<div className="overflow-x-auto">
				<table aria-label={label} className="rows w-full text-sm">
					<thead>
						<tr>
							{chosen && (
								<th className="w-8">
									{able.length > 0 && (
										<input
											type="checkbox"
											aria-label="Choose all on this page"
											checked={all}
											onChange={() =>
												chosen.change(
													all
														? chosen.ids.filter((one) => !able.includes(one))
														: [...new Set([...chosen.ids, ...able])],
												)
											}
										/>
									)}
								</th>
							)}
							{columns.map((one) => {
								const here = sorting?.by === one.title;
								return (
									<th
										key={one.title}
										title={one.hint}
										className={cell(one)}
										aria-sort={
											here
												? sorting.down
													? "descending"
													: "ascending"
												: undefined
										}
									>
										{one.fixed ? (
											<span className="sr-only">{one.title}</span>
										) : (
											<button
												type="button"
												onClick={() =>
													setSorting({
														by: one.title,
														down: here ? !sorting.down : !!one.amount,
													})
												}
											>
												{one.title}
											</button>
										)}
									</th>
								);
							})}
						</tr>
					</thead>
					<tbody>
						{shown.map((row) => {
							const key = id(row);
							const opened = !!detail && open === key;
							return [
								<tr
									key={key}
									ref={open === key ? named : undefined}
									aria-expanded={detail ? opened : undefined}
									className={open === key ? "bg-muted/60" : undefined}
									// A row opens where nothing else takes the click. The name in
									// it is a button for the keyboard.
									onClick={(event) => {
										if (
											onOpen &&
											!(event.target as Element).closest(
												"a,button,input,select,label",
											) &&
											!window.getSelection()?.toString()
										)
											onOpen(opened ? "" : key);
									}}
								>
									{chosen && (
										<td className="w-8">
											{chosen.can(row) && (
												<input
													type="checkbox"
													aria-label={`Choose ${chosen.name(row)}`}
													checked={chosen.ids.includes(key)}
													disabled={chosen.fixed?.(row)}
													onChange={(event) =>
														choose(
															row,
															event.target.checked,
															(event.nativeEvent as MouseEvent).shiftKey,
														)
													}
												/>
											)}
										</td>
									)}
									{columns.map((one) => (
										<td
											key={one.title}
											className={`${cell(one)} ${/^\d{4}-\d\d-\d\d/.test(String(one.value(row))) ? "whitespace-nowrap" : ""}`}
										>
											{one.show ? one.show(row) : one.value(row)}
										</td>
									))}
								</tr>,
								opened && (
									<tr key={`${key}/open`} className="opened">
										<td colSpan={width}>{detail(row)}</td>
									</tr>
								),
							];
						})}
					</tbody>
					{footer && <tfoot>{footer}</tfoot>}
				</table>
			</div>
			{pages > 1 && (
				<div className="flex flex-wrap items-center gap-3 text-sm print:hidden">
					<button
						type="button"
						className={step}
						disabled={!page}
						onClick={() => turn(page - 1)}
					>
						Previous
					</button>
					<span className="tabular-nums">
						{page * size + 1}–{Math.min(sorted.length, (page + 1) * size)} of{" "}
						{sorted.length}
					</span>
					<button
						type="button"
						className={step}
						disabled={page >= pages - 1}
						onClick={() => turn(page + 1)}
					>
						Next
					</button>
				</div>
			)}
		</div>
	);
}
/** The name of a row, which opens it. */
export function Opener({
	open,
	onClick,
	children,
}: {
	open: boolean;
	onClick: () => void;
	children: ReactNode;
}) {
	return (
		<button
			type="button"
			aria-expanded={open}
			className="min-h-8 text-left underline decoration-dotted underline-offset-4 hover:decoration-solid [overflow-wrap:anywhere]"
			onClick={onClick}
		>
			{children}
		</button>
	);
}
