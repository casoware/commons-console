import { useQuery } from "@tanstack/react-query";
import { type ReactNode, useState } from "react";
import { Spark } from "#/components/ui/spark";
import { RecordLink } from "#/features/references/reference";
import { formatAmount } from "../accounting/journal";
import { button } from "../accounting/style";
import { LateLines } from "../payments/remove-charge";
import { fileOf, nameOf } from "../references/names";
import { getPropertyMoney } from "./billing.functions";
import { card, daysOf, link, useToastSave } from "./controls";
import { cycleKinds, itemStates } from "./cycle";
import { ImportedPayment } from "./imported";
import { kindLabel } from "./model";
import { OpenInvoice, PaymentLink } from "./open-invoice";
import { PaymentDialog } from "./record-payment";

const few = 5;
/**
 * The place to work one home: what it owes, what it paid and what it was sent.
 * The server answers only people with access to the books. Everyone else sees
 * no panel.
 */
export function PropertyMoney({ id }: { id: string }) {
	const [all, setAll] = useState(false);
	const [paying, setPaying] = useState(false);
	const save = useToastSave();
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
	const { access, open, paid, payments, credits, imported, statements } = data;
	// The newest come first in every list.
	const cut = all ? undefined : few;
	const rest =
		paid.length +
		[payments, credits, imported, statements].reduce(
			(n, rows) => n + Math.max(0, rows.length - few),
			0,
		);
	const receipt = (row: (typeof payments)[number]) => (
		<li key={row.id} className="flex items-baseline gap-3 py-1">
			<span className="min-w-0 flex-1">
				<span className="tabular-nums">{daysOf(row.on, row.postedOn)}</span> ·{" "}
				<PaymentLink {...row} label={kindLabel(row.kind)} /> · {row.payer}
			</span>
			<span className="shrink-0 tabular-nums">{formatAmount(row.cents)}</span>
		</li>
	);
	return (
		<section className={`${card} text-sm`} aria-label="Balance and payments">
			<div className="flex flex-wrap items-center gap-x-4 gap-y-2">
				<h2 className="mr-auto font-semibold">Balance and payments</h2>
				<Spark
					values={data.history.map((at) => at.cents)}
					label={`What was open at the end of each month since ${data.history[0]?.day.slice(0, 7)}`}
				/>
				<p className="text-lg font-semibold tabular-nums">
					{data.owed ? `${formatAmount(data.owed)} owed` : "Nothing due"}
				</p>
				{(access.post || access.correct) && (
					<button
						type="button"
						className={button}
						onClick={() => setPaying(true)}
					>
						Record payment
					</button>
				)}
			</div>
			{(data.pastDue > 0 || data.credit > 0) && (
				<p className="flex flex-wrap gap-x-5 tabular-nums">
					{data.pastDue > 0 && (
						<span className="text-destructive">
							{formatAmount(data.pastDue)} past due
						</span>
					)}
					{data.credit > 0 && (
						<span>{formatAmount(data.credit)} credit held</span>
					)}
				</p>
			)}
			{open.length > 0 && (
				<Group title="Open invoices">
					<div className="space-y-4 pt-1">
						{open.map((row) => (
							<OpenInvoice
								key={row.id}
								row={row}
								access={access}
								standing={data.lateCharges}
								payer={row.payer}
							/>
						))}
					</div>
				</Group>
			)}
			{all && paid.length > 0 && (
				<Group title="Paid invoices">
					<ul className="divide-y">
						{paid.map((row) => (
							<li key={row.id} className="py-1">
								<div className="flex items-baseline gap-3">
									<span className="min-w-0 flex-1">
										{row.date} ·{" "}
										<RecordLink className="underline" id={row.id}>
											{row.number}
										</RecordLink>{" "}
										{row.what} · {row.payer}
									</span>
									<span className="shrink-0 tabular-nums">
										{formatAmount(row.total)}
									</span>
								</div>
								<LateLines
									lines={row.charges}
									standing={data.lateCharges}
									allowed={access.correct && access.approve}
								/>
							</li>
						))}
					</ul>
				</Group>
			)}
			<Group title="Payments">
				{!payments.length && !imported.length && <p>No payments recorded.</p>}
				<ul className="divide-y">
					{payments.slice(0, cut).map(receipt)}
					{imported.slice(0, cut).map((row) => (
						<ImportedPayment
							key={row.id}
							row={row}
							payers={data.payers}
							save={save}
						/>
					))}
				</ul>
			</Group>
			{credits.length > 0 && (
				<Group title="Credits and corrections">
					<ul className="divide-y">{credits.slice(0, cut).map(receipt)}</ul>
				</Group>
			)}
			{statements.length > 0 && (
				<Group title="Statements and reminders">
					<ul className="divide-y">
						{statements.slice(0, cut).map((row) => (
							<li key={row.id} className="flex items-baseline gap-3 py-1">
								<span className="min-w-0 flex-1">
									{row.day} ·{" "}
									{access.send || access.export ? (
										<a
											target="_blank"
											rel="noreferrer"
											className="underline"
											href={fileOf("billing", row.id, {
												type: "cycle",
												home: nameOf(id) ?? "",
											})}
										>
											{cycleKinds[row.kind].slice(0, -1)}
										</a>
									) : (
										cycleKinds[row.kind].slice(0, -1)
									)}{" "}
									· {itemStates[row.state]}
									{row.sentOn && row.sentOn !== row.day && ` ${row.sentOn}`}
								</span>
								<span className="shrink-0 tabular-nums">
									{formatAmount(row.due)}
								</span>
							</li>
						))}
					</ul>
				</Group>
			)}
			{(all || rest > 0) && (
				<button type="button" className={link} onClick={() => setAll(!all)}>
					{all ? "Show less" : "Show everything"}
				</button>
			)}
			{paying && (
				<PaymentDialog
					from={{ propertyId: id, payerId: open[0]?.payerId }}
					close={() => setPaying(false)}
				/>
			)}
		</section>
	);
}
function Group({ title, children }: { title: string; children: ReactNode }) {
	return (
		<div>
			<h3 className="font-medium">{title}</h3>
			{children}
		</div>
	);
}
