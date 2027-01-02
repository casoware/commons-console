import type { ReactNode } from "react";
import { RecordLink } from "#/features/references/reference";
import { Hint } from "../accounting/parts";
import type { PageProps } from "../accounting/workspace";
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
						fund: column.fund,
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
							// biome-ignore lint/suspicious/noArrayIndexKey: the lines of a statement have no other identity
							<tr key={index} data-kind={line.kind}>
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

/** The same statement to read, to print and to keep. */
export function Downloads({ params }: { params: Record<string, string> }) {
	const address = (more: Record<string, string>) =>
		`/api/financial?${new URLSearchParams({ ...params, ...more })}`;
	const look =
		"inline-flex min-h-9 items-center rounded-lg border px-3 font-medium hover:bg-muted";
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
