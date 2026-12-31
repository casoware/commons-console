import { useQuery } from "@tanstack/react-query";
import { formatAmount } from "../accounting/journal";
import { card, grid } from "../billing/controls";
import type { Totals } from "./model";
import { getMemberPackets } from "./reports.functions";
export function Summary({ totals }: { totals: Totals }) {
	return (
		<dl className={grid + " tabular-nums"}>
			{Object.entries({
				Assets: totals.assets,
				Liabilities: totals.liabilities,
				"Fund balance": totals.equity,
				"Bank balances": totals.cash,
				Income: totals.income,
				Expenses: totals.expenses,
			}).map(([key, cents]) => (
				<div key={key} className="flex justify-between gap-2">
					<dt>{key}</dt>
					<dd>{formatAmount(cents)}</dd>
				</div>
			))}
		</dl>
	);
}
export function MemberPackets({ scope }: { scope: string }) {
	const result = useQuery({
		queryKey: ["member-packets", scope],
		queryFn: () => getMemberPackets(),
		gcTime: 0,
		retry: false,
	});
	const rows = result.data?.result ?? [];
	return rows.length ? (
		<section className={card}>
			<h2 className="text-lg font-semibold">Approved financial summaries</h2>
			{rows.map((r) => (
				<details key={r.id}>
					<summary>
						{r.from} – {r.to} · accrual basis
					</summary>
					<Summary totals={r.summary} />
				</details>
			))}
		</section>
	) : null;
}
