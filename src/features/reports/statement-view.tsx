import { useQuery } from "@tanstack/react-query";
import { type ReactNode, useState } from "react";
import { Hint } from "#/components/hint";
import { RecordLink } from "#/features/references/reference";
import { books } from "../accounting/parts";
import type { PageProps } from "../accounting/workspace";
import { getPacket } from "./reports.functions";
import {
	cellText,
	emptyText,
	type Line,
	reportTitles,
	type Statement,
} from "./statement";

/** A statement on the screen, from the same figures as its PDF. */
export function StatementView({
	statement,
	open,
}: {
	statement: Statement;
	// Opens the entries behind a figure. A statement that was kept has none.
	open?: PageProps["open"];
}) {
	const { columns, lines, notes, see } = statement;
	const label = (line: Line) => {
		const at = { className: "statement-link" };
		if (line.payable)
			return (
				<RecordLink id={line.payable} {...at}>
					{line.label}
				</RecordLink>
			);
		if (line.invoice)
			return (
				<RecordLink id={line.invoice} {...at}>
					{line.label}
				</RecordLink>
			);
		if (line.entry)
			return (
				<RecordLink id={line.entry} {...at}>
					{line.label}
				</RecordLink>
			);
		return line.label;
	};
	const figure = (line: Line, index: number): ReactNode => {
		const column = columns[index];
		const cell = line.cells?.[index];
		const text = cellText(cell, column, line);
		if (!open || !cell || !line.account || !column.to || column.kind === "text")
			return text;
		return (
			<button
				type="button"
				className="statement-link"
				title="Show the entries"
				onClick={() =>
					open("transactions", {
						account: line.account,
						fund: line.fund ?? column.fund,
						from: column.from,
						to: column.to,
					})
				}
			>
				{text}
			</button>
		);
	};
	return (
		<article className="statement">
			<header>
				{statement.association && <p>{statement.association}</p>}
				<h2>{statement.title}</h2>
				<p>{statement.period}</p>
				<p className="text-xs text-muted-foreground">{statement.basis}</p>
				{statement.outdated && (
					<p className="font-medium text-destructive">{statement.outdated}</p>
				)}
			</header>
			<div className="overflow-x-auto">
				<table>
					<thead>
						<tr>
							<th>{statement.about}</th>
							{columns.map((column) => (
								<th key={column.title} data-kind={column.kind}>
									{column.title}
								</th>
							))}
						</tr>
					</thead>
					<tbody>
						{lines.map((line, index) => (
							<tr
								// biome-ignore lint/suspicious/noArrayIndexKey: the lines of a statement have no other identity
								key={index}
								data-kind={line.kind}
								data-wrong={
									(line.kind === "check" && line.cells?.some(Boolean)) ||
									undefined
								}
							>
								<td style={{ paddingLeft: `${(line.level ?? 0) * 1.25}rem` }}>
									{label(line)}
									{line.hint && <Hint>{line.hint}</Hint>}
								</td>
								{columns.map((column, at) => {
									const cell = line.cells?.[at];
									return (
										<td
											key={column.title}
											data-kind={column.kind}
											// A date or a number stays in one piece.
											className={
												typeof cell === "string" && cell.length <= 14
													? "whitespace-nowrap"
													: undefined
											}
											data-negative={
												(typeof cell === "number" && cell < 0) || undefined
											}
										>
											{figure(line, at)}
										</td>
									);
								})}
							</tr>
						))}
					</tbody>
				</table>
			</div>
			{!lines.length && <p>{emptyText(statement)}</p>}
			{notes.map((note, index) => (
				<p key={note} className="text-xs text-muted-foreground">
					{note}
					{open && see && index === notes.length - 1 && (
						<>
							{" "}
							<button
								type="button"
								className="underline"
								onClick={() => {
									const { report, from, to, fund } = see;
									open("reports", { show: report, from, to, fund });
								}}
							>
								{reportTitles[see.report]}
							</button>
						</>
					)}
				</p>
			))}
		</article>
	);
}

const look =
	"inline-flex min-h-9 items-center rounded-lg border px-3 font-medium hover:bg-muted";
const fileAddress = (params: Record<string, string>) =>
	`/api/financial?${new URLSearchParams(params)}`;
/** What owners get of a closed period, as one PDF. */
export const OwnersPdf = ({
	archive,
	children,
}: {
	archive: string;
	children: string;
}) => (
	<a
		className={look}
		href={fileAddress({ archive, owners: "1", format: "pdf" })}
	>
		{children}
	</a>
);
/** The same statement to read, to print and to keep. */
export function Downloads({ params }: { params: Record<string, string> }) {
	const address = (more: Record<string, string>) =>
		fileAddress({ ...params, ...more });
	return (
		<>
			<a
				className={look}
				href={address({ format: "pdf", view: "1" })}
				target="_blank"
				rel="noreferrer"
				title="Opens the PDF, which the browser prints"
			>
				Print
			</a>
			<a className={look} href={address({ format: "pdf" })}>
				PDF
			</a>
			<a className={look} href={address({ format: "csv" })}>
				CSV
			</a>
		</>
	);
}

/** The statements of a closed period, one at a time. */
export function Packet({
	id,
	scope,
	owners = false,
}: {
	id: string;
	scope: string;
	// Only what owners get.
	owners?: boolean;
}) {
	const query = useQuery({
		queryKey: [books, "packet", scope, id, owners],
		queryFn: () => getPacket({ data: { id, owners } }),
		retry: false,
	});
	const [at, setAt] = useState(0);
	const statements = query.data?.result ?? [];
	const statement = statements[at];
	if (query.isPending) return <p role="status">Loading…</p>;
	if (!statement)
		return <p role="alert">{query.data?.error ?? "It did not load."}</p>;
	const options = (shared: boolean) =>
		statements.map(
			(one, index) =>
				!!one.owners === shared && (
					// biome-ignore lint/suspicious/noArrayIndexKey: a kept packet never changes
					<option key={index} value={index}>
						{one.title}
					</option>
				),
		);
	return (
		<div className="space-y-3">
			<select
				aria-label="Statement"
				className="field min-h-9 max-w-full"
				value={at}
				onChange={(event) => setAt(Number(event.target.value))}
			>
				{owners ? (
					options(true)
				) : (
					<>
						<optgroup label="Owners get these too">{options(true)}</optgroup>
						<optgroup label="For the board">{options(false)}</optgroup>
					</>
				)}
			</select>
			<StatementView statement={statement} />
		</div>
	);
}
