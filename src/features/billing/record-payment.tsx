import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { toast } from "sonner";

import { firstOpenDay } from "#/features/accounting/fiscal";
import { formatAmount } from "#/features/accounting/journal";
import { FormDialog } from "#/features/accounting/parts";
import { input } from "#/features/accounting/style";
import { Dialog } from "#/features/documents/dialog";
import { getBilling } from "./billing.functions";
import {
	Account,
	amount,
	type Books,
	grid,
	useBillingChange,
	value,
} from "./controls";
import { receiptKinds, total } from "./model";

const dueOn = (row: Books["invoices"][number]) =>
	row.parts.find((part) => part.remaining)?.dueOn ?? "";

/** The home a payment is for, when it is recorded from there. */
export type PaymentFor = { propertyId: string; payerId?: string };
export function RecordPayment({
	books,
	close,
	saved,
	from,
}: {
	books: Books;
	close: () => void;
	saved: (message: string) => void;
	from?: PaymentFor;
}) {
	const change = useBillingChange(saved);
	const { today } = books.access;
	const [request] = useState(() => crypto.randomUUID());
	// What the home has open, from the oldest on.
	const [start] = useState(() => {
		const open = books.invoices
			.filter(
				(row) =>
					from &&
					row.propertyId === from.propertyId &&
					row.entryId &&
					row.remaining > 0,
			)
			.sort((a, b) => dueOn(a).localeCompare(dueOn(b)));
		const active = books.funds.filter((row) => row.active);
		const fund =
			open[0]?.fundId ?? (active.length === 1 ? active[0].id : undefined);
		return {
			fund: (from && fund) ?? "",
			payer: from?.payerId ?? open[0]?.payerId ?? "",
			order: open.filter((row) => row.fundId === fund).map((row) => row.id),
		};
	});
	const [fund, setFund] = useState(start.fund);
	const [property, setProperty] = useState(from?.propertyId ?? "");
	const [payer, setPayer] = useState(start.payer);
	const [kind, setKind] = useState("");
	const [order, setOrder] = useState<string[]>(start.order);
	const [received, setReceived] = useState("");
	const [posted, setPosted] = useState("");
	const money = !kind || ["check", "cash", "external"].includes(kind);
	// The first day from the received one on that takes an entry.
	const first = received && firstOpenDay(received, books.closed, today);
	const postedOn = posted || first || "";
	const lateOpen = (row: Books["invoices"][number]) =>
		total(row.parts.flatMap((part) => (part.late ? [part.remaining] : [])));
	const matching = books.invoices
		.filter(
			(row) =>
				row.entryId &&
				row.remaining > 0 &&
				row.fundId === fund &&
				(row.propertyId ?? "") === property,
		)
		.sort((a, b) => dueOn(a).localeCompare(dueOn(b)));
	const credits = total(
		books.receipts
			.filter(
				(r) =>
					r.payerId === payer &&
					r.fundId === fund &&
					(r.propertyId ?? "") === property &&
					!r.reversalId,
			)
			.map((r) => r.creditDelta),
	);
	return (
		<FormDialog
			title="Record payment or correction"
			submit="Record transaction"
			wide
			close={close}
			save={async (fields) => {
				const invoiceIds = kind === "refund" ? [] : order;
				return change({
					action: "receipt",
					payment: {
						id: request,
						kind,
						payerId: payer,
						propertyId: property || undefined,
						fundId: fund,
						invoiceIds,
						amount: amount(fields, "amount"),
						receivedOn: received,
						postedOn,
						reference: value(fields, "reference"),
						accountId: value(fields, "accountId") || undefined,
					},
				});
			}}
		>
			<div className={grid}>
				<label>
					Method
					<select
						className={input}
						value={kind}
						required
						onChange={(event) => setKind(event.target.value)}
					>
						<option value="">Choose method</option>
						{Object.entries(receiptKinds)
							.filter(([id]) =>
								["check", "cash", "external", "apply"].includes(id)
									? books.access.post
									: books.access.correct,
							)
							.map(([id, label]) => (
								<option key={id} value={id}>
									{label}
								</option>
							))}
					</select>
				</label>
				<label>
					Payer
					<select
						className={input}
						value={payer}
						required
						onChange={(event) => setPayer(event.target.value)}
					>
						<option value="">Choose person or entity</option>
						{books.people.map((row) => (
							<option key={row.id} value={row.id}>
								{row.name}
							</option>
						))}
					</select>
				</label>
				<label>
					Property
					<select
						className={input}
						value={property}
						onChange={(event) => {
							setProperty(event.target.value);
							setOrder([]);
						}}
					>
						<option value="">External · no property</option>
						{books.homes.map((row) => (
							<option key={row.propertyId} value={row.propertyId}>
								{row.property}
							</option>
						))}
					</select>
				</label>
				<label>
					Fund
					<select
						className={input}
						value={fund}
						required
						onChange={(event) => {
							setFund(event.target.value);
							setOrder([]);
						}}
					>
						<option value="">Choose fund</option>
						{books.funds
							.filter((row) => row.active)
							.map((row) => (
								<option key={row.id} value={row.id}>
									{row.code} · {row.name}
								</option>
							))}
					</select>
				</label>
				<label>
					Amount (USD)
					<input className={input} inputMode="decimal" name="amount" required />
				</label>
				<label>
					{money ? "Received" : "Effective date"}
					<input
						type="date"
						className={input}
						value={received}
						required
						max={today}
						title={
							money
								? "The day the association got it. This decides whether it came on time."
								: undefined
						}
						onChange={(event) => setReceived(event.target.value)}
					/>
				</label>
				<label>
					Posted
					<input
						type="date"
						className={input}
						value={postedOn}
						required
						min={received}
						max={today}
						title="The accounting date. The same day, unless the books are closed for it."
						onChange={(event) => setPosted(event.target.value)}
					/>
				</label>
				{received && received <= today && first !== received && (
					<p className="sm:col-span-2" role="status">
						{first
							? `The books are closed for ${received}. This posts on ${first}, the first open day.`
							: `The books are closed from ${received} through today. Reopen a period first.`}
					</p>
				)}
				<label>
					Check number, reference or correction reason
					<input className={input} name="reference" required maxLength={160} />
				</label>
				{["writeoff", "credit", "adjustment", "refund"].includes(kind) && (
					<Account books={books} kind={kind === "refund" ? "bank" : "offset"} />
				)}
			</div>
			{fund && payer && <p>Available credit · {formatAmount(credits)}</p>}
			{kind !== "refund" && (
				<fieldset className="space-y-2">
					<legend>
						Allocate to invoices ·{" "}
						{books.settings?.settings.order === "oldest"
							? "Earliest due first"
							: "Selection order"}
					</legend>
					{matching.map((row) => (
						<label key={row.id} className="flex items-center gap-2">
							<input
								type="checkbox"
								checked={order.includes(row.id)}
								onChange={(event) =>
									setOrder(
										event.target.checked
											? [...order, row.id]
											: order.filter((id) => id !== row.id),
									)
								}
							/>
							{order.includes(row.id) && `${order.indexOf(row.id) + 1}. `}
							{row.displayNumber}· due {dueOn(row)} ·{" "}
							{row.snapshot.recipient.name} · {formatAmount(row.remaining)}
							{lateOpen(row) > 0 &&
								`, ${formatAmount(lateOpen(row))} of it late charges`}
						</label>
					))}
					<p>
						Selected ·{" "}
						{formatAmount(
							total(
								matching
									.filter((row) => order.includes(row.id))
									.map((row) => row.remaining),
							),
						)}
					</p>
					<p>
						Unallocated receipts become credit for this payer, property and
						fund.
					</p>
				</fieldset>
			)}
		</FormDialog>
	);
}

/** The same from another page, which has no books at hand. */
export function PaymentDialog({
	from,
	close,
}: {
	from?: PaymentFor;
	close: () => void;
}) {
	const query = useQuery({
		queryKey: ["billing", "payment"],
		queryFn: () => getBilling(),
		retry: false,
		gcTime: 0,
	});
	const books = query.data?.result;
	if (books)
		return (
			<RecordPayment
				books={books}
				close={close}
				saved={(message) => toast.success(message)}
				from={from}
			/>
		);
	return (
		<Dialog title="Record payment or correction" wide close={close}>
			{query.isPending ? (
				<p role="status">Loading…</p>
			) : (
				<p role="alert">
					{query.data?.error ?? "This did not load. Close it and try again."}
				</p>
			)}
		</Dialog>
	);
}
