import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate } from "@tanstack/react-router";
import { useState } from "react";
import { type Column, Listing } from "#/components/listing";
import { Filter } from "#/components/section";
import { fileOf, nameOf } from "#/features/references/names";
import { RecordLink } from "#/features/references/reference";
import type { Setup } from "../accounting/finance";
import { formatAmount } from "../accounting/journal";
import { button, input, primary } from "../accounting/style";
import { card, grid, link, value } from "../billing/controls";
import {
	type Command,
	categories,
	type Filters,
	type Report,
	type ReportName,
	type Row,
	reportNames,
} from "./model";
import { Reconcile, Reopen } from "./reconciliation-view";
import {
	getArchive,
	getOverview,
	getPeriod,
	getReport,
	saveFinancial,
} from "./reports.functions";
import { Summary } from "./summary";

type Props = {
	scope: string;
	setup: Setup;
	tab: "review" | "reports" | "reconcile" | "close";
	// The report, or the kind of finding, that the address names.
	show?: string;
	journal: (id: string) => void;
	navigate: (tab: "statements" | "reconcile" | "journal") => void;
};
export type Workspace = Props & {
	data: NonNullable<Awaited<ReturnType<typeof getOverview>>["result"]>;
	save: (input: Command) => Promise<boolean>;
};
export function Reports(props: Props) {
	const overview = useQuery({
		queryKey: ["report-overview", props.scope],
		queryFn: () => getOverview(),
		gcTime: 0,
		retry: false,
	});
	const cache = useQueryClient();
	const [busy, setBusy] = useState(false);
	const [message, setMessage] = useState("");
	const data = overview.data?.result;
	if (!data)
		return (
			<p role="status">
				{overview.isPending ? "Loading reports…" : "Reports unavailable."}
			</p>
		);
	const save = async (input: Command) => {
		setBusy(true);
		try {
			const response = await saveFinancial({ data: input });
			setMessage(response.error ?? response.result ?? "Saved.");
			await Promise.all(
				[
					"report-overview",
					"finance",
					"journal",
					"report",
					"period-preview",
				].map((name) => cache.invalidateQueries({ queryKey: [name] })),
			);
			return !response.error;
		} catch {
			setMessage("Check the record and refresh before trying again.");
			return false;
		} finally {
			setBusy(false);
		}
	};
	const workspace = { ...props, data, save };
	return (
		<fieldset
			disabled={busy}
			className="min-w-0 space-y-3 [overflow-wrap:anywhere]"
		>
			<p
				role="status"
				className="sticky top-(--below-bar) bg-background empty:hidden print:hidden"
			>
				{busy ? "Saving…" : message}
			</p>
			{props.tab === "reconcile" ? (
				<Reconcile {...workspace} />
			) : props.tab === "close" ? (
				<Close {...workspace} />
			) : (
				<Viewer {...workspace} />
			)}
		</fieldset>
	);
}
function links(workspace: Workspace, row: Row) {
	const { journal, navigate } = workspace;
	return (
		<span className="flex flex-wrap gap-2 text-xs print:hidden">
			{row.entry && (
				<button
					className={link}
					type="button"
					onClick={() => journal(row.entry ?? "")}
				>
					Journal
				</button>
			)}
			{row.invoice && (
				<RecordLink className={link} id={row.invoice}>
					Invoice
				</RecordLink>
			)}
			{row.payable && (
				<RecordLink className={link} id={row.payable}>
					Payable
				</RecordLink>
			)}
			{row.statement && workspace.data.access.export && (
				<a className={link} href={fileOf("statements", row.statement)}>
					Statement
				</a>
			)}
			{row.reconciliation ? (
				<RecordLink className={link} id={row.reconciliation}>
					Reconciliation
				</RecordLink>
			) : row.action === "reconcile" ? (
				<button
					className={link}
					type="button"
					onClick={() => navigate("reconcile")}
				>
					Reconcile
				</button>
			) : null}
			{row.action === "statements" && (
				<button
					className={link}
					type="button"
					onClick={() => navigate("statements")}
				>
					Statements
				</button>
			)}
			{row.action === "processor" && (
				<Link className={link} to="/app/billing" search={{ view: "processor" }}>
					Processor
				</Link>
			)}
			{row.action === "billing" && !row.invoice && (
				<Link className={link} to="/app/billing" search={{ view: "payments" }}>
					Billing
				</Link>
			)}
			{row.action === "vendors" && !row.payable && (
				<Link className={link} to="/app/vendors">
					Vendors
				</Link>
			)}
		</span>
	);
}
function Export({
	archive,
	filters,
	report,
}: {
	archive?: string;
	filters: Filters;
	report: string;
}) {
	const params = new URLSearchParams({
		report,
		from: filters.from,
		to: filters.to,
	});
	if (filters.fundId) params.set("fund", nameOf(filters.fundId) ?? "");
	if (archive) params.set("archive", nameOf(archive) ?? "");
	return (
		<span className="flex flex-wrap items-center gap-2 print:hidden">
			<button className={button} type="button" onClick={() => window.print()}>
				Print
			</button>
			{["pdf", "csv"].map((format) => (
				<a
					className={link}
					key={format}
					href={`/api/financial?${params}&format=${format}`}
				>
					{format.toUpperCase()}
				</a>
			))}
		</span>
	);
}
function Table({
	workspace,
	report,
	category,
	archive,
	addressed,
}: {
	workspace: Workspace;
	report: Report;
	category: ReportName;
	archive?: string;
	// The kind of finding that is shown is in the address.
	addressed?: boolean;
}) {
	const navigate = useNavigate();
	const [chosen, setFilter] = useState("");
	const rows = report.reports[category];
	const groups = [...new Set(rows.map((r) => r.label))];
	const named = groups.find((label) => label === workspace.show) ?? "";
	const filter = workspace.tab === "review" ? named : chosen;
	const visible = filter ? rows.filter((r) => r.label === filter) : rows;
	const permissions = workspace.data.access;
	return (
		<article className={card + " print:border-none"}>
			<div className="flex flex-wrap items-center justify-between gap-3">
				<h2 className="text-base font-semibold">{reportNames[category]}</h2>
				{permissions.export && (
					<Export
						filters={report.filters}
						report={category}
						archive={archive}
					/>
				)}
			</div>
			<p>
				{report.filters.from} – {report.filters.to} · accrual basis · USD
			</p>
			{addressed && rows.length > 0 && (
				<Filter
					label="Findings"
					value={filter}
					choices={["", ...groups].map((label) => ({
						id: label,
						label: label || "All",
						count: label
							? rows.filter((r) => r.label === label).length
							: rows.length,
					}))}
					onChange={(label) =>
						void navigate({
							to: "/app/accounting",
							search: { section: "review", show: label || undefined },
						})
					}
				/>
			)}
			{category === "exceptions" && workspace.tab !== "review" && (
				<div className="flex flex-wrap gap-2 print:hidden">
					<button
						type="button"
						className={button}
						onClick={() => setFilter("")}
					>
						All · {rows.length}
					</button>
					{groups.map((label) => (
						<button
							className={filter === label ? primary : button}
							type="button"
							key={label}
							onClick={() => setFilter(label)}
						>
							{label} · {rows.filter((r) => label === r.label).length}
						</button>
					))}
				</div>
			)}
			{!report.privateVendors &&
				["vendors", "payable", "exceptions"].includes(category) && (
					<p>Vendor details require vendor and payable access.</p>
				)}
			{report.filters.fundId &&
				["reconciliation", "exceptions"].includes(category) && (
					<p>Select all funds for bank statement details.</p>
				)}
			{category === "trial" && (
				<p>
					Closing debit balances are positive. Credit balances are negative.
				</p>
			)}
			{category === "cash" && (
				<p>Posted bank movements, including opening entries and transfers.</p>
			)}
			{!visible.length && <p>No rows in this view.</p>}
			{visible.map((row, index) => (
				<div
					key={String(index) + row.label}
					className="grid break-inside-avoid grid-cols-[1fr_auto] gap-2 border-t pt-2"
				>
					<div>
						<strong>{row.label}</strong>
						<p>
							{row.date} {row.detail}
						</p>
						{links(workspace, row)}
					</div>
					<span className="text-right tabular-nums">
						{formatAmount(row.amount)}
					</span>
				</div>
			))}
		</article>
	);
}
function Viewer(workspace: Workspace) {
	const { setup, scope, tab, data, show } = workspace;
	const navigate = useNavigate();
	const selected =
		tab === "review"
			? "exceptions"
			: (categories.find((name) => name === show) ?? "balance");
	const [filter, setFilter] = useState<Filters>({
		from: data.access.today.slice(0, 4) + "-01-01",
		to: data.access.today,
	});
	const [compare, setCompare] = useState(false);
	const report = useQuery({
		queryKey: ["report", scope, filter],
		queryFn: () => getReport({ data: filter }),
		gcTime: 0,
		retry: false,
	});
	const previous = (date: string) => {
		const prior = new Date(date);
		prior.setUTCFullYear(prior.getUTCFullYear() - 1);
		if (prior.getUTCMonth() !== new Date(date).getUTCMonth())
			prior.setUTCDate(0);
		return prior.toISOString().slice(0, 10);
	};
	const prior = {
		from: previous(filter.from),
		to: previous(filter.to),
		fundId: filter.fundId,
	};
	const comparison = useQuery({
		queryKey: ["report", scope, prior],
		queryFn: () => getReport({ data: prior }),
		enabled: compare,
		gcTime: 0,
		retry: false,
	});
	return (
		<>
			<form
				className={grid + " print:hidden"}
				onSubmit={(event) => {
					event.preventDefault();
					const f = new FormData(event.currentTarget);
					setFilter({
						from: value(f, "from"),
						to: value(f, "to"),
						fundId: value(f, "fund") || undefined,
					});
					setCompare(f.has("compare"));
				}}
			>
				<label>
					From
					<input
						required
						type="date"
						name="from"
						className={input}
						defaultValue={filter.from}
					/>
				</label>
				<label>
					Through
					<input
						required
						type="date"
						name="to"
						className={input}
						defaultValue={filter.to}
					/>
				</label>
				<label>
					Fund
					<select name="fund" className={input}>
						<option value="">All funds</option>
						{setup.funds.map((f) => (
							<option key={f.id} value={f.id}>
								{f.name}
							</option>
						))}
					</select>
				</label>
				{tab === "reports" && (
					<label>
						Financial report
						<select
							className={input}
							value={selected}
							onChange={(e) =>
								navigate({
									to: "/app/accounting",
									search: { section: "reports", show: e.target.value },
								})
							}
						>
							{categories.map((k) => (
								<option value={k} key={k}>
									{reportNames[k]}
								</option>
							))}
						</select>
					</label>
				)}
				<label>
					<input type="checkbox" name="compare" /> Compare previous year
				</label>
				<button className={button} type="submit">
					Apply filters
				</button>
			</form>
			{[report, ...(compare ? [comparison] : [])].map((query) =>
				query.data?.result ? (
					<div key={query.data.result.filters.to} className="space-y-2">
						<Summary totals={query.data.result.totals} />
						<Table
							workspace={workspace}
							category={selected}
							report={query.data.result}
							key={selected}
							addressed={tab === "review" && query === report}
						/>
					</div>
				) : (
					<p key={String(query === comparison)} role="status">
						{query.isPending
							? "Calculating…"
							: (query.data?.error ?? "Check the selected dates.")}
					</p>
				),
			)}
		</>
	);
}
type Archive = Workspace["data"]["archive"][number];
const archiveId = (row: Archive) => row.id;
const summaryState = (row: Archive) =>
	row.reopened || row.withdrawn
		? "Inactive"
		: row.published
			? "Published"
			: row.approved
				? "Approved"
				: "Draft";
const archives: Column<Archive>[] = [
	{ title: "Through", value: (r) => r.to, opens: true },
	{ title: "From", value: (r) => r.from, wide: true },
	{ title: "Period", value: (r) => (r.kind === "year" ? "Year" : "Month") },
	{ title: "State", value: (r) => (r.reopened ? "Reopened" : "Locked") },
	{ title: "Member summary", value: summaryState, wide: true },
];
function Close(workspace: Workspace) {
	const { data, scope, save } = workspace;
	const [period, setPeriod] = useState<{
		kind: "month" | "year";
		endsOn: string;
	}>();
	const [archive, setArchive] = useState("");
	const [category, setCategory] = useState<ReportName>("balance");
	const preview = useQuery({
		queryKey: ["period-preview", scope, period],
		queryFn: () => (period ? getPeriod({ data: period }) : null),
		enabled: !!period,
		gcTime: 0,
		retry: false,
	});
	const frozen = useQuery({
		queryKey: ["archive", scope, archive],
		queryFn: () => getArchive({ data: archive }),
		enabled: !!archive,
		gcTime: 0,
		retry: false,
	});
	const selected = archive
		? frozen.data?.result
		: preview.data?.result?.snapshot;
	return (
		<>
			<form
				className={grid}
				onSubmit={(event) => {
					event.preventDefault();
					const f = new FormData(event.currentTarget);
					setArchive("");
					setPeriod({
						kind: value(f, "kind") === "year" ? "year" : "month",
						endsOn: value(f, "end"),
					});
				}}
			>
				<label>
					Period
					<select name="kind" className={input}>
						<option value="month">Month</option>
						<option value="year">Fiscal year</option>
					</select>
				</label>
				<label>
					Last day
					<input
						required
						type="date"
						name="end"
						className={input}
						max={data.access.today}
					/>
				</label>
				<button type="submit" className={button}>
					Preview board packet
				</button>
			</form>
			{preview.data?.error && !archive && (
				<p role="alert">{preview.data.error}</p>
			)}
			{selected && (
				<>
					<h2 className="font-semibold">
						{archive ? "Archived" : "Proposed"} packet · {selected.filters.from}{" "}
						– {selected.filters.to}
					</h2>
					<Summary totals={selected.totals} />
					<p>
						{selected.reports.exceptions.length} exceptions ·{" "}
						{selected.reports.reconciliation.length} reconciliation rows
					</p>
					<label>
						Packet section
						<select
							className={input}
							value={category}
							onChange={(e) => setCategory(e.target.value as ReportName)}
						>
							{categories.map((k) => (
								<option value={k} key={k}>
									{reportNames[k]}
								</option>
							))}
						</select>
					</label>
					<Table
						workspace={workspace}
						category={category}
						report={selected}
						key={category}
						archive={archive || undefined}
					/>
					{archive && data.access.export && (
						<div>
							Complete archive{" "}
							<Export
								report="all"
								filters={selected.filters}
								archive={archive}
							/>
						</div>
					)}
					{!archive &&
						period &&
						preview.data?.result &&
						data.access.correct &&
						data.access.approve && (
							<button
								className={primary}
								type="button"
								onClick={async () => {
									if (
										await save({
											action: "close",
											id: crypto.randomUUID(),
											period,
											digest: preview.data?.result?.digest ?? "",
										})
									)
										setPeriod(undefined);
								}}
							>
								Save board packet and lock {period.kind}
							</button>
						)}
				</>
			)}
			<h2 className="font-semibold">Financial archives</h2>
			<Listing
				label="Financial archives"
				rows={data.archive}
				columns={archives}
				id={archiveId}
				sort={{ by: "Through", down: true }}
				empty="No archives yet."
				detail={(row) => (
					<article className={card} key={row.id}>
						<h4 className="font-semibold">
							{row.from} – {row.to} · {row.kind} ·{" "}
							{row.reopened ? "Reopened" : "Locked"}
						</h4>
						{row.reason && <p>{row.reason}</p>}
						{row.available && (
							<button
								type="button"
								className={button}
								onClick={() => {
									setPeriod(undefined);
									setArchive(row.id);
								}}
							>
								Open board packet
							</button>
						)}
						<details>
							<summary>Member summary · {summaryState(row)}</summary>
							<Summary totals={row.summary} />
							{!row.reopened && !row.withdrawn && (
								<div className="pt-3">
									{!row.approved && data.access.approve && (
										<button
											type="button"
											className={button}
											onClick={() => save({ action: "approve", id: row.id })}
										>
											Approve these totals
										</button>
									)}
									{row.approved && data.access.publish && (
										<button
											type="button"
											className={button}
											onClick={() =>
												save({
													action: row.published ? "withdraw" : "publish",
													id: row.id,
												})
											}
										>
											{row.published
												? "Withdraw member summary"
												: "Publish approved summary"}
										</button>
									)}
								</div>
							)}
						</details>
						{!row.reopened && data.access.correct && data.access.approve && (
							<Reopen target="period" id={row.id} save={save} />
						)}
					</article>
				)}
			/>
		</>
	);
}
