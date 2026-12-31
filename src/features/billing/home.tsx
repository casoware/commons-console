import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { formatAmount } from "../accounting/journal";
import { button } from "../accounting/style";
import { getMethods } from "../payments/payments.functions";
import { OnlinePayment } from "../payments/resident";
import { getHomeBilling, getInstructions } from "./billing.functions";
import { card, Pdf } from "./controls";
import { total } from "./model";

export function HomeBilling({
	userId,
	homes,
}: {
	userId: string;
	homes: { id: string; streetAddress: string }[];
}) {
	const query = useQuery({
		queryKey: ["home-billing", userId],
		queryFn: () => getHomeBilling(),
		retry: false,
		gcTime: 0,
	});
	const methods = useQuery({
		queryKey: ["offers", userId],
		queryFn: () => getMethods(),
		gcTime: 0,
		retry: false,
	});
	const [details, setDetails] =
		useState<Awaited<ReturnType<typeof getInstructions>>>();
	const data = query.data?.result;
	if (query.isPending) return <p role="status">Loading balances…</p>;
	if (query.isError || !data)
		return (
			<p role="alert">Balances unavailable. Refresh to check your access.</p>
		);
	return (
		<section id="billing" className="space-y-3 text-sm">
			<h2 className="text-lg font-semibold">Balances and payments</h2>
			{homes.map((home) => {
				const bills = data.rows.filter((row) => row.propertyId === home.id);
				if (!bills.length) return null;
				return (
					<article key={home.id} className={card}>
						<h3 className="font-semibold">
							{home.streetAddress} ·{" "}
							{formatAmount(total(bills.map((row) => row.remaining)))}{" "}
							outstanding
						</h3>
						<Pdf type="statement" id={home.id} title="Property statement" />
						{bills.map((row) => (
							<div className="space-y-2 border-t pt-2" key={row.id}>
								<p>
									{row.number} ·{" "}
									{row.remaining ? formatAmount(row.remaining) : "Paid"}
								</p>
								{row.installments
									.filter((item) => item.remaining)
									.map((item) => (
										<p key={item.dueOn}>
											Due {item.dueOn} · {formatAmount(item.remaining)}
										</p>
									))}
								{methods.data?.result && (
									<OnlinePayment
										id={row.id}
										remaining={row.remaining}
										parts={row.installments}
										offers={methods.data.result}
										reload={() =>
											Promise.all([query.refetch(), methods.refetch()])
										}
									/>
								)}
								{row.original && (
									<Pdf type="invoice" id={row.id} title="Original invoice" />
								)}
								{row.remaining > 0 && (
									<button
										type="button"
										className={button}
										onClick={async () => {
											try {
												setDetails(await getInstructions({ data: row.id }));
											} catch {
												setDetails({
													error: "Refresh to check the current balance.",
													result: null,
												});
											}
											await query.refetch();
										}}
									>
										Payment instructions · {row.number}
									</button>
								)}
								{details?.result?.reference === row.number &&
									details.result.remaining === row.remaining && (
										<div className="whitespace-pre-line rounded-lg bg-muted p-3">
											<p>
												Include {row.number} ·{" "}
												{formatAmount(
													Math.max(0, row.remaining - details.result.pending),
												)}
												{details.result.pending > 0 && (
													<>
														{" "}
														· {formatAmount(details.result.pending)} processing
													</>
												)}
											</p>
											<p>{details.result.remittance}</p>
											<p>{details.result.instructions}</p>
										</div>
									)}
							</div>
						))}
						{data.payments
							.filter((payment) => payment.propertyId === home.id)
							.map((row) => (
								<p key={row.id}>
									<Pdf
										type="receipt"
										id={row.id}
										title={`Receipt · ${row.date} · ${formatAmount(row.amount)}`}
									/>
								</p>
							))}
					</article>
				);
			})}
			{!data.rows.length && <p>No visible invoices.</p>}
			{details?.error && <p role="alert">{details.error}</p>}
		</section>
	);
}
