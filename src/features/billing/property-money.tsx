import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { toast } from "sonner";
import { RecordLink } from "#/features/references/reference";
import { formatAmount } from "../accounting/journal";
import { LateCharge } from "../payments/remove-charge";
import { getPropertyMoney, saveBilling } from "./billing.functions";
import { card, daysOf, link } from "./controls";
import { ImportedPayment } from "./imported";
import { issueAction, kindLabel } from "./model";

const few = 5;
// What a home owes and has paid, on its page in Properties. The server answers
// only people with access to the books. Everyone else sees no panel.
export function PropertyMoney({ id }: { id: string }) {
	const [all, setAll] = useState(false);
	const query = useQuery({
		queryKey: ["property-money", id],
		queryFn: () => getPropertyMoney({ data: id }),
		retry: false,
		gcTime: 0,
	});
	if (query.isPending) return null;
	if (query.isError || query.data.error)
		return (
			<section className={card}>
				<p role="alert">Balance unavailable. Refresh to check your access.</p>
			</section>
		);
	const data = query.data.result;
	if (!data) return null;
	const save = async (input: unknown) => {
		const parsed = issueAction.safeParse(input);
		if (!parsed.success) return false;
		const { result, error } = await saveBilling({ data: parsed.data });
		if (error) toast.error(error);
		else toast.success(result);
		await query.refetch();
		return !error;
	};
	const { bills, receipts, imported } = data;
	const open = bills.filter((row) => row.remaining);
	const shown = all ? bills : open;
	// Both lists are sorted by date, newest first.
	const cut = all ? undefined : few;
	const rest =
		bills.length -
		open.length +
		Math.max(0, receipts.length - few) +
		Math.max(0, imported.length - few);
	return (
		<section className={`${card} text-sm`} aria-label="Balance and payments">
			<div className="flex flex-wrap items-baseline justify-between gap-2">
				<h2 className="font-semibold">Balance and payments</h2>
				<p className="text-lg font-semibold tabular-nums">
					{data.owed ? `${formatAmount(data.owed)} owed` : "Nothing due"}
				</p>
			</div>
			{data.credit > 0 && (
				<p className="tabular-nums">
					Credit held · {formatAmount(data.credit)}
				</p>
			)}
			{shown.length > 0 && (
				<div>
					<h3 className="font-medium">{all ? "Invoices" : "Open invoices"}</h3>
					<ul className="divide-y">
						{shown.map((row) => (
							<li
								key={row.id}
								className="flex flex-wrap items-baseline gap-x-2 py-2"
							>
								<RecordLink className={link} id={row.id}>
									{row.number}
								</RecordLink>
								<span className="min-w-0 grow">
									{row.date} · {row.payer}
								</span>
								<span className="tabular-nums">
									{row.remaining
										? `${formatAmount(row.remaining)} of ${formatAmount(row.total)}`
										: `${formatAmount(row.total)} · Paid`}
								</span>
								{data.lateCharges
									.filter((charge) => charge.id === row.id)
									.map((charge) => (
										<LateCharge
											key={charge.id}
											charge={charge}
											allowed={data.access.correct && data.access.approve}
										/>
									))}
							</li>
						))}
					</ul>
				</div>
			)}
			<div>
				<h3 className="font-medium">Payments</h3>
				{!receipts.length && !imported.length && <p>No payments recorded.</p>}
				<ul className="divide-y">
					{receipts.slice(0, cut).map((row) => (
						<li key={row.id} className="py-2">
							<span className="tabular-nums">
								{daysOf(row.date, row.postedOn)} ·{" "}
								<strong>{formatAmount(row.amount)}</strong>
							</span>{" "}
							· {row.payer} · {kindLabel(row.kind)} · {row.reference}
						</li>
					))}
					{imported.slice(0, cut).map((row) => (
						<ImportedPayment
							key={row.id}
							row={row}
							payers={data.payers}
							save={save}
						/>
					))}
				</ul>
			</div>
			{(all || rest > 0) && (
				<button type="button" className={link} onClick={() => setAll(!all)}>
					{all ? "Show less" : "Show all invoices and payments"}
				</button>
			)}
		</section>
	);
}
