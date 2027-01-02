import { useQuery } from "@tanstack/react-query";
import { type ReactNode, useState } from "react";
import { nameOf } from "#/features/references/names";
import { formatAmount } from "../accounting/journal";
import { button } from "../accounting/style";
import { getMethods } from "../payments/payments.functions";
import { Autopay, PayHome } from "../payments/resident";
import { getHomeBilling, getInstructions } from "./billing.functions";
import { card, daysOf, link, Pdf } from "./controls";
import { ownLabel, total } from "./model";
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
	const mine = (rows: typeof data.payments) =>
		rows
			.filter((row) => row.propertyId === home.id)
			.sort((a, b) => b.date.localeCompare(a.date));
	const paid = mine(data.payments);
	const credits = mine(data.credits);
	const imported = data.imported.filter(
		(payment) => payment.propertyId === home.id,
	);
	const entry = (row: (typeof paid)[number]) => (
		<p key={row.id}>
			<Pdf
				type="receipt"
				id={row.id}
				title={`${ownLabel(row.kind)} · ${daysOf(row.date, row.postedOn)} · ${formatAmount(row.amount)}`}
			/>
		</p>
	);
	const open = bills.filter((row) => row.remaining > 0);
	const outstanding = total(open.map((row) => row.remaining));
	const processing = total(bills.map((row) => row.processing));
	const dueOn = (row: (typeof bills)[number]) =>
		row.installments.find((item) => item.remaining)?.dueOn ?? "";
	open.sort((a, b) => dueOn(a).localeCompare(dueOn(b)));
	const due = open[0] && dueOn(open[0]);
	const payable = open.filter((row) => row.remaining > row.processing);
	const reload = () => Promise.all([query.refetch(), methods.refetch()]);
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
						{payable.length ? (
							<a
								className="inline-block rounded-lg bg-(--on-panel) px-3 py-2 font-medium text-(--panel) hover:underline"
								href="#pay"
							>
								Review and pay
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
			{!!payable.length && (
				<section id="pay" className="space-y-3">
					<PayHome
						property={property}
						bills={payable}
						today={today}
						offers={methods.data?.result}
						reload={reload}
					/>
					{methods.isError && (
						<p role="alert">Refresh to check online payment options.</p>
					)}
					<div className={card}>
						<button
							type="button"
							className={button}
							onClick={async () => {
								try {
									setDetails(
										await getInstructions({
											data: payable.map((row) => row.id),
										}),
									);
								} catch {
									setDetails({
										error: "Refresh to check the current balance.",
										result: null,
									});
								}
								await query.refetch();
							}}
						>
							Pay by check
						</button>
						{details?.result &&
							details.result.remaining ===
								total(payable.map((row) => row.remaining)) &&
							details.result.pending ===
								total(payable.map((row) => row.processing)) && (
								<div className="whitespace-pre-line rounded-lg bg-muted p-3">
									<p>
										{formatAmount(
											details.result.remaining - details.result.pending,
										)}{" "}
										· include{" "}
										<strong>{details.result.references.join(", ")}</strong>
										{details.result.pending > 0 &&
											` · ${formatAmount(details.result.pending)} processing`}
									</p>
									<p>{details.result.remittance}</p>
									<p>{details.result.instructions}</p>
								</div>
							)}
						{details?.error && <p role="alert">{details.error}</p>}
					</div>
				</section>
			)}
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
								<Autopay
									offers={methods.data.result}
									invoiceId={row.id}
									reload={reload}
								/>
							)}
							{row.original && (
								<Pdf type="invoice" id={row.id} title="Original invoice" />
							)}
						</div>
					))}
				</article>
			)}
			<section className={card}>
				<h3 className="text-base font-semibold">My payment history</h3>
				{paid.length || imported.length ? (
					paid.map(entry)
				) : (
					<p>No payments for this property.</p>
				)}
				{imported.map((row) => (
					<p key={row.id} className="tabular-nums">
						{row.date} · {formatAmount(row.amount)} · {row.label} · Imported
						from earlier records
					</p>
				))}
			</section>
			{credits.length > 0 && (
				<section className={card}>
					<h3 className="text-base font-semibold">Credits and corrections</h3>
					{credits.map(entry)}
				</section>
			)}
		</section>
	);
}
