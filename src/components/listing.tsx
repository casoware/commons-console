import {
	type ReactNode,
	useEffect,
	useId,
	useMemo,
	useRef,
	useState,
} from "react";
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

const step =
	"min-h-9 rounded-lg border px-3 py-1.5 font-medium hover:bg-muted disabled:opacity-50";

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
 * Records as a sorted table, a page at a time. The chosen one opens above the
 * table with everything it has. `columns` has to keep its identity between
 * renders.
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
	const chooser = useRef(pick);
	chooser.current = pick;
	const heading = useId();
	const current = all.find((row) => id(row) === open);
	// A filter that leaves fewer pages must not leave an empty one behind.
	const pages = Math.max(1, Math.ceil(rows.length / pagination.pageSize));
	const page = Math.min(pagination.pageIndex, pages - 1);
	const shown = useRef(open);
	useEffect(() => {
		if (open && open !== shown.current) region.current?.focus();
		shown.current = open;
	}, [open]);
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
						return column.opens && !local ? (
							<RowLink
								id={record(row)}
								version={version?.(row)}
								className="inline-flex min-h-9 items-center text-left font-medium underline"
							>
								{content}
							</RowLink>
						) : column.opens ? (
							<button
								type="button"
								className="min-h-9 text-left font-medium underline"
								onClick={() =>
									setChosen((was) => (was === id(row) ? "" : id(row)))
								}
							>
								{content}
							</button>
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
			{current && (
				<section
					ref={region}
					tabIndex={-1}
					aria-labelledby={heading}
					className="scroll-mt-4 space-y-2"
				>
					<div className="flex flex-wrap items-center gap-x-4 gap-y-1">
						<h3
							id={heading}
							className="text-sm font-semibold text-muted-foreground"
						>
							Open record
						</h3>
						<Reference id={record(current)} />
						<button
							type="button"
							className={`${step} ml-auto`}
							onClick={() => (local ? setChosen("") : back())}
						>
							Close
						</button>
					</div>
					{detail(current)}
				</section>
			)}
			{rows.length ? (
				<div className="surface listing overflow-x-auto text-sm">
					<DataTable
						ariaLabel={label}
						data={rows as (T & object)[]}
						columns={definitions}
						getRowId={id}
						sorting={sorting}
						onSortingChange={setSorting}
						pagination={{ ...pagination, pageIndex: page }}
						onPaginationChange={setPagination}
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
						{Math.min(rows.length, (page + 1) * pagination.pageSize)} of{" "}
						{rows.length}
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
