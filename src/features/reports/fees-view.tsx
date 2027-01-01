import type { ReactNode } from "react";
import { formatAmount } from "../accounting/journal";
import { link } from "../billing/controls";
import { total } from "../billing/model";
import type { BookLine } from "./model";
import type { Workspace } from "./view";

export function Section({
	title,
	rows,
	amount,
	open,
	children,
}: {
	title: string;
	rows: number;
	amount?: number;
	open?: boolean;
	children: ReactNode;
}) {
	return (
		<details className="rounded-lg border p-3" open={open && rows > 0}>
			<summary className="cursor-pointer">
				<span className="inline-grid w-[calc(100%-1.5rem)] grid-cols-[minmax(0,1fr)_auto] gap-3 align-top">
					<span>
						{title} · {rows}
					</span>
					{amount !== undefined && (
						<span className="text-right tabular-nums">
							{formatAmount(amount)}
						</span>
					)}
				</span>
			</summary>
			<div className="mt-3 divide-y [&>*]:py-3">
				{rows ? children : <p>None</p>}
			</div>
		</details>
	);
}
// Deposits of which a processor kept a part.
export function Fees({
	rows,
	journal,
}: {
	rows: BookLine[];
	journal?: Workspace["journal"];
}) {
	const held = rows.flatMap((row) =>
		row.fee && row.gross !== undefined
			? [{ ...row, fee: row.fee, gross: row.gross }]
			: [],
	);
	if (!held.length) return null;
	const sums = [
		total(held.map((row) => row.gross)),
		total(held.map((row) => row.fee)),
	];
	const cell = "py-1 pl-2 text-right tabular-nums whitespace-nowrap";
	return (
		<Section
			title="Deposits with a processing fee"
			rows={held.length}
			amount={-sums[1]}
		>
			<div className="overflow-x-auto">
				<table className="w-full text-xs sm:text-sm">
					<thead>
						<tr className="border-b text-left">
							<th className="min-w-22 py-1">Deposit</th>
							<th className={cell}>Payments</th>
							<th className={cell}>Fee</th>
							<th className={cell}>To bank</th>
						</tr>
					</thead>
					<tbody>
						{held.map((row) => (
							<tr key={row.id} className="border-b">
								<td className="py-1">
									{row.day} ·{" "}
									{journal ? (
										<button
											type="button"
											className={`${link} text-left`}
											onClick={() => journal(row.entryId)}
										>
											{row.reference}
										</button>
									) : (
										row.reference
									)}
								</td>
								<td className={cell}>{formatAmount(row.gross)}</td>
								<td className={cell}>{formatAmount(row.fee)}</td>
								<td className={cell}>{formatAmount(row.gross - row.fee)}</td>
							</tr>
						))}
					</tbody>
					<tfoot>
						<tr className="font-semibold">
							<td className="py-1">Total</td>
							<td className={cell}>{formatAmount(sums[0])}</td>
							<td className={cell}>{formatAmount(sums[1])}</td>
							<td className={cell}>{formatAmount(sums[0] - sums[1])}</td>
						</tr>
					</tfoot>
				</table>
			</div>
		</Section>
	);
}
