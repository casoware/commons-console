import { useQuery } from "@tanstack/react-query";
import { type ReactNode, useState } from "react";
import { nameOf } from "#/features/references/names";
import { formatAmount } from "../accounting/journal";
import { button } from "../accounting/style";
import { getMethods } from "../payments/payments.functions";
import { OnlinePayment } from "../payments/resident";
import { getHomeBilling, getInstructions } from "./billing.functions";
import { card, daysOf, link, Pdf } from "./controls";
import { total } from "./model";
export function HomeBilling({
	userId,
	home,
	today,
	children,
}: {
	userId: string;
	home: { id: string; name: string };
	today: string;
	children: ReactNode;
}) {
	const query = useQuery({
		queryKey: ["home-billing", userId, home.id],
		queryFn: () => getHomeBilling(),
		retry: false,
		refetchInterval: 30000,
		gcTime: 0,
	});
	const methods = useQuery({
		queryKey: ["offers", userId, home.id],
		queryFn: () => getMethods(),
		gcTime: 0,
		retry: false,
		refetchInterval: 30000,
	});
	const [details, setDetails] =
		useState<Awaited<ReturnType<typeof getInstructions>>>();
	const data = query.data?.result;
	if (!data || query.isError)
		return (
			<>
				{query.isPending ? (
					<p role="status">Loading balances…</p>
				) : (
					<p role="alert">
						Balances unavailable. Refresh to check your access.
					</p>
				)}
				{children}
			</>
		);
	const property = home.name;
	const bills = data.rows
		.filter((row) => row.propertyId === home.id)
		.sort((a, b) => b.issueDate.localeCompare(a.issueDate));
	const history = data.payments
		.filter((payment) => payment.propertyId === home.id)
		.sort((a, b) => b.date.localeCompare(a.date));
	const imported = data.imported.filter(
		(payment) => payment.propertyId === home.id,
	);
	const open = bills.filter((row) => row.remaining > 0);
	const outstanding = total(open.map((row) => row.remaining));
	const processing = total(bills.map((row) => row.processing));
	const dueOn = (row: (typeof bills)[number]) =>
		row.installments.find((item) => item.remaining)?.dueOn ?? "";
	open.sort((a, b) => dueOn(a).localeCompare(dueOn(b)));
	const due = open[0] && dueOn(open[0]);
	const next = open.find((row) => row.remaining > row.processing);
	return (
		<section className="space-y-3 text-sm">
			<div aria-live="polite" className="brand-panel space-y-3 rounded-xl p-4">
				<h2 className="text-lg font-semibold">{property}</h2>
				{bills.length ? (
					<>
						<dl className="flex flex-wrap gap-x-6 gap-y-2 tabular-nums [&_dd]:text-xl [&_dd]:font-semibold">
							<div>
								<dt>Outstanding</dt>
								<dd>{formatAmount(outstanding)}</dd>
							</div>
							<div>
								<dt>Processing</dt>
								<dd>{formatAmount(processing)}</dd>
							</div>
							{due && (
								<div>
									<dt>{due < today ? "Past due" : "Next due"}</dt>
									<dd>{due}</dd>
								</div>
							)}
						</dl>
						{processing > 0 && (
							<p>
								Processing payments are included in the balance until they
								clear.
							</p>
						)}
						{next ? (
							<a
								className="inline-block rounded-lg bg-(--on-panel) px-3 py-2 font-medium text-(--panel) hover:underline"
								href={`#${nameOf(next.id)}`}
							>
								Review and pay {next.number}
							</a>
						) : processing ? (
							<p>Wait for your payment to clear.</p>
						) : (
							<p>No payment due.</p>
						)}
					</>
				) : (
					<p>Nothing due.</p>
				)}
			</div>
			{children}
			{!!bills.length && (
				<article className={card}>
					<div className="flex flex-wrap items-center justify-between gap-2">
						<h3 className="text-base font-semibold">
							Current and upcoming invoices
						</h3>
						<Pdf type="statement" id={home.id} title="Property statement" />
					</div>
					{!open.length && <p>No open invoices.</p>}
					{[...open, ...bills.filter((row) => !row.remaining)].map((row) => (
						<div
							id={nameOf(row.id)}
							className="space-y-2 border-t pt-3"
							key={row.id}
						>
							<p>
								<strong>{row.number}</strong> · {row.issueDate} ·{" "}
								{row.remaining ? formatAmount(row.remaining) : "Paid"}
							</p>
							{bills
								.filter((bill) => bill.id === row.lateFor)
								.map((bill) => (
									<p key={bill.id}>Late charge on {bill.number}</p>
								))}
							{open
								.filter((charge) => charge.lateFor === row.id)
								.map((charge) => (
									<p key={charge.id}>
										Also due ·{" "}
										<a className={link} href={`#${nameOf(charge.id)}`}>
											late charge {charge.number}
										</a>{" "}
										· {formatAmount(charge.remaining)}
									</p>
								))}
							{row.installments
								.filter((item) => item.remaining)
								.map((item) => (
									<p key={item.dueOn} className="tabular-nums">
										Due {item.dueOn} · {formatAmount(item.remaining)}
									</p>
								))}
							{methods.data?.result && (
								<OnlinePayment
									id={row.id}
									property={property}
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
							{row.remaining > row.processing && (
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
									Check instructions · {row.number}
								</button>
							)}
							{details?.result?.reference === row.number &&
								details.result.pending === row.processing &&
								details.result.remaining === row.remaining && (
									<div className="whitespace-pre-line rounded-lg bg-muted p-3">
										<p>
											Include <strong>{row.number}</strong> · {row.issueDate} ·{" "}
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
					{details?.error && <p role="alert">{details.error}</p>}
					{methods.isError && (
						<p role="alert">Refresh to check online payment options.</p>
					)}
				</article>
			)}
			<section className={card}>
				<h3 className="text-base font-semibold">My payment history</h3>
				{history.length || imported.length ? (
					history.map((row) => (
						<p key={row.id}>
							<Pdf
								type="receipt"
								id={row.id}
								title={`Receipt · ${daysOf(row.date, row.postedOn)} · ${formatAmount(row.amount)}`}
							/>
						</p>
					))
				) : (
					<p>No receipts for this property.</p>
				)}
				{imported.map((row) => (
					<p key={row.id} className="tabular-nums">
						{row.date} · {formatAmount(row.amount)} · {row.label} · Imported
						from earlier records
					</p>
				))}
			</section>
		</section>
	);
}
