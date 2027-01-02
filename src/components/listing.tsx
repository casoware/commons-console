import { IconX } from "@tabler/icons-react";
import { type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import { useOpenRecord } from "#/features/references/record";
import {
	Reference,
	RowLink,
	useBackToList,
} from "#/features/references/reference";
import {
	DataTable,
	type DataTableColumn,
	type DataTableInstance,
} from "./data-table";
import { useKeys } from "./split-view";

const step =
	"min-h-9 rounded-lg border px-3 py-1.5 font-medium hover:bg-muted disabled:opacity-50";

const opener =
	"inline-flex min-h-9 items-center text-left font-medium underline [overflow-wrap:anywhere]";

// A date stays in one piece, even where names wrap.
const day = /^\d{4}-\d\d-\d\d$/;

/** One column: what it sorts by, and what it shows when that differs. */
export type Column<T> = {
	title: string;
	// What the title does not say.
	hint?: string;
	value: (row: T) => string | number;
	show?: (row: T) => ReactNode;
	// The name of the record. Choosing it opens the record.
	opens?: true;
	// Numbers, aligned to the right.
	amount?: true;
	// Left out on a phone. The open record shows it.
	wide?: true;
};
type Pick<T> = {
	ids: string[];
	change: (ids: string[]) => void;
	can: (row: T) => boolean;
	name: (row: T) => string;
};

/**
 * Records as a sorted table, a page at a time. The chosen one opens under its
 * row with everything it has, and its name or Escape closes it again. `columns`
 * has to keep its identity between renders.
 */
export function Listing<T>({
	label,
	rows,
	columns,
	id,
	detail,
	local,
	all = rows,
	open: part,
	record = id,
	version,
	sort,
	empty = "No matching records.",
	pick,
}: {
	label: string;
	rows: T[];
	columns: Column<T>[];
	id: (row: T) => string;
	detail: (row: T) => ReactNode;
	// The rows have no address of their own: they are part of a record, or what
	// a page works out. Everything else opens by a link that can be shared.
	local?: boolean;
	// Also those that a filter of the page hides. An address still opens them.
	all?: T[];
	// What the address of a row names, where that is not the row itself.
	record?: (row: T) => string;
	version?: (row: T) => number;
	// The row that is open when the address names something in it instead.
	open?: string;
	// The column sorted at first, by title. The order of `rows` otherwise.
	sort?: { by: string; down?: boolean };
	empty?: string;
	// Rows to choose for an action on several. Shift and click takes a range.
	pick?: Pick<T>;
}) {
	const [chosen, setChosen] = useState("");
	const named = useOpenRecord()?.id ?? "";
	const open = local ? chosen : (part ?? named);
	const back = useBackToList();
	const [sorting, setSorting] = useState(
		sort ? [{ id: sort.by, desc: !!sort.down }] : [],
	);
	const [pagination, setPagination] = useState({ pageIndex: 0, pageSize: 20 });
	const table = useRef<DataTableInstance<T & object> | null>(null);
	const anchor = useRef("");
	const region = useRef<HTMLElement>(null);
	// The row that the open record belongs to.
	const origin = useRef<Element | null>(null);
	const chooser = useRef(pick);
	chooser.current = pick;
	const current = all.find((row) => id(row) === open);
	// A record that the page narrowed away stays in the list while it is open.
	const listed = useMemo(
		() => (current && !rows.includes(current) ? [current, ...rows] : rows),
		[current, rows],
	);
	// A filter that leaves fewer pages must not leave an empty one behind.
	const pages = Math.max(1, Math.ceil(listed.length / pagination.pageSize));
	const page = Math.min(pagination.pageIndex, pages - 1);
	const shown = useRef("");
	useEffect(() => {
		if (open === shown.current) return;
		if (!current) {
			shown.current = "";
			// Its row takes the focus back, unless something else has it.
			if (document.activeElement === document.body)
				origin.current
					?.querySelector<HTMLElement>("[data-opens] > *")
					?.focus({ preventScroll: true });
			origin.current = null;
			return;
		}
		// It may be on another page of the table.
		const order = table.current?.getSortedRowModel().rows ?? [];
		const at = order.findIndex((row) => row.id === open);
		const to = Math.floor(Math.max(0, at) / pagination.pageSize);
		if (to !== page) return setPagination({ ...pagination, pageIndex: to });
		shown.current = open;
		origin.current =
			region.current?.closest("tr")?.previousElementSibling ?? null;
		origin.current?.scrollIntoView({ block: "nearest" });
		// As much of the record as fits, with its row still in view.
		const low =
			(region.current?.getBoundingClientRect().bottom ?? 0) - innerHeight;
		const above = (origin.current?.getBoundingClientRect().top ?? 0) - 72;
		if (low > 0) scrollBy({ top: Math.min(low + 16, Math.max(0, above)) });
		region.current?.focus({ preventScroll: true });
	}, [open, current, page, pagination]);
	const shut = () => (local ? setChosen("") : back());
	const now = useRef({ open, shut });
	now.current = { open, shut };
	useKeys(current ? { Escape: shut } : {});
	const choosing = !!pick;
	const definitions = useMemo((): DataTableColumn<T & object>[] => {
		const choose = (row: T, on: boolean, range: boolean) => {
			const { ids, change, can } = chooser.current ?? {};
			if (!ids || !change || !can) return;
			const order = table.current?.getRowModel().rows ?? [];
			const at = (key: string) => order.findIndex((r) => r.id === key);
			const key = id(row);
			const from = range ? at(anchor.current) : -1;
			const to = at(key);
			const taken =
				from < 0
					? [key]
					: order
							.slice(Math.min(from, to), Math.max(from, to) + 1)
							.filter((r) => can(r.original))
							.map((r) => r.id);
			anchor.current = key;
			const next = new Set(ids);
			for (const one of taken)
				if (on) next.add(one);
				else next.delete(one);
			change([...next]);
		};
		return [
			...(choosing
				? [
						{
							id: "choose",
							enableSorting: false,
							header: () => <span className="sr-only">Choose</span>,
							cell: ({ row: { original: row } }) =>
								chooser.current?.can(row) && (
									<input
										type="checkbox"
										aria-label={`Choose ${chooser.current.name(row)}`}
										checked={chooser.current.ids.includes(id(row))}
										onChange={(event) =>
											choose(
												row,
												event.target.checked,
												(event.nativeEvent as MouseEvent).shiftKey,
											)
										}
									/>
								),
						} satisfies DataTableColumn<T & object>,
					]
				: []),
			...columns.map(
				(column): DataTableColumn<T & object> => ({
					id: column.title,
					accessorFn: column.value,
					sortFn: "basic",
					sortDescFirst: !!column.amount,
					header: () => (
						<span
							title={column.hint}
							className={`${column.wide ? "wide" : ""} ${column.amount ? "amount" : ""}`}
						>
							{column.title}
						</span>
					),
					cell: ({ row: { original: row } }) => {
						const content = column.show?.(row) ?? column.value(row);
						return column.opens ? (
							<span data-opens>
								{id(row) === now.current.open ? (
									<button
										type="button"
										aria-expanded
										className={opener}
										onClick={() => now.current.shut()}
									>
										{content}
									</button>
								) : local ? (
									<button
										type="button"
										aria-expanded={false}
										className={opener}
										onClick={() => setChosen(id(row))}
									>
										{content}
									</button>
								) : (
									<RowLink
										id={record(row)}
										version={version?.(row)}
										className={opener}
									>
										{content}
									</RowLink>
								)}
							</span>
						) : (
							<span
								className={`${column.wide ? "wide" : ""} ${column.amount ? "amount tabular-nums" : ""} ${day.test(String(content)) ? "whitespace-nowrap" : ""}`}
							>
								{content}
							</span>
						);
					},
				}),
			),
		];
	}, [columns, id, choosing, local, record, version]);
	return (
		<div className="min-w-0 space-y-3">
			{listed.length ? (
				<div className="listing overflow-x-auto text-sm">
					<DataTable
						ariaLabel={label}
						data={listed as (T & object)[]}
						columns={definitions}
						getRowId={id}
						sorting={sorting}
						onSortingChange={setSorting}
						pagination={{ ...pagination, pageIndex: page }}
						onPaginationChange={setPagination}
						detail={(row) =>
							row === current && (
								<section
									ref={region}
									tabIndex={-1}
									aria-label="Open record"
									className="detail space-y-2"
								>
									<div className="flex items-center gap-4">
										<Reference id={record(row)} />
										<button
											type="button"
											className="icon-button ml-auto print:hidden"
											aria-label="Close"
											title="Close (Esc)"
											onClick={shut}
										>
											<IconX size={18} aria-hidden />
										</button>
									</div>
									{detail(row)}
								</section>
							)
						}
					>
						{(instance) => {
							table.current = instance;
							return null;
						}}
					</DataTable>
				</div>
			) : (
				<p>{empty}</p>
			)}
			{pages > 1 && (
				<div className="flex flex-wrap items-center gap-3 text-sm print:hidden">
					<button
						type="button"
						className={step}
						disabled={!page}
						onClick={() =>
							setPagination({ ...pagination, pageIndex: page - 1 })
						}
					>
						Previous
					</button>
					<span className="tabular-nums">
						{page * pagination.pageSize + 1}–
						{Math.min(listed.length, (page + 1) * pagination.pageSize)} of{" "}
						{listed.length}
					</span>
					<button
						type="button"
						className={step}
						disabled={page >= pages - 1}
						onClick={() =>
							setPagination({ ...pagination, pageIndex: page + 1 })
						}
					>
						Next
					</button>
				</div>
			)}
		</div>
	);
}
