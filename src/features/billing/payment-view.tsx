import { useState } from "react";
import { formatAmount } from "#/features/accounting/journal";
import { input, primary } from "#/features/accounting/style";
import {
	Account,
	amount,
	Correction,
	card,
	DeliveryControls,
	grid,
	Pdf,
	type Screen,
	value,
} from "./controls";
import { receiptKinds, total } from "./model";

export function Payments({ books, save, deliver }: Screen) {
	const [request, setRequest] = useState(() => crypto.randomUUID());
	const [fund, setFund] = useState("");
	const [property, setProperty] = useState("");
	const [payer, setPayer] = useState("");
	const [kind, setKind] = useState("");
	const [order, setOrder] = useState<string[]>([]);
	const matching = books.invoices.filter(
		(row) =>
			row.entryId &&
			row.remaining > 0 &&
			row.fundId === fund &&
			(row.propertyId ?? "") === property,
	);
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
		<>
			{(books.access.post || books.access.correct) && (
				<form
					className={card}
					onSubmit={async (event) => {
						event.preventDefault();
						const form = event.currentTarget;
						const fields = new FormData(form);
						if (
							await save({
								action: "receipt",
								payment: {
									id: request,
									kind,
									payerId: payer,
									propertyId: property || undefined,
									fundId: fund,
									invoiceIds: kind === "refund" ? [] : order,
									amount: amount(fields, "amount"),
									receivedOn: value(fields, "receivedOn"),
									reference: value(fields, "reference"),
									accountId: value(fields, "accountId") || undefined,
								},
							})
						) {
							form.reset();
							setOrder([]);
							setKind("");
							setRequest(crypto.randomUUID());
						}
					}}
				>
					<h2 className="font-semibold">Record payment or correction</h2>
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
							<input
								className={input}
								inputMode="decimal"
								name="amount"
								required
							/>
						</label>
						<label>
							Received or effective date
							<input
								type="date"
								className={input}
								name="receivedOn"
								required
								max={books.access.today}
							/>
						</label>
						<label>
							Check number, reference or correction reason
							<input
								className={input}
								name="reference"
								required
								maxLength={160}
							/>
						</label>
						{["writeoff", "credit", "adjustment", "refund"].includes(kind) && (
							<Account
								books={books}
								kind={kind === "refund" ? "bank" : "offset"}
							/>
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
									{row.displayNumber} · {row.snapshot.recipient.name} ·{" "}
									{formatAmount(row.remaining)}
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
					<button type="submit" className={primary}>
						Record transaction
					</button>
				</form>
			)}
			{books.receipts.map((row) => (
				<article key={row.id} className={card}>
					<h2 className="font-semibold">
						{row.payer.name} · {formatAmount(row.amount)} ·{" "}
						{row.kind === "provider"
							? "Online payment"
							: receiptKinds[row.kind]}
					</h2>
					<p>
						{row.receivedOn} · {row.reference} ·{" "}
						{row.reversalId
							? "Reversed"
							: row.depositId
								? "Deposited"
								: !row.imported &&
										["check", "cash", "external"].includes(row.kind)
									? "Undeposited"
									: "Posted"}
					</p>
					{row.reason && <p>{row.reason}</p>}
					{books.allocations
						.filter((r) => r.receiptId === row.id)
						.map((r) => (
							<p key={`${r.invoiceId}/${r.position}`}>
								{
									books.invoices.find((i) => i.id === r.invoiceId)
										?.displayNumber
								}{" "}
								· Installment {r.position + 1} · {formatAmount(r.cents)}
							</p>
						))}
					{row.creditDelta !== 0 && (
						<p>Credit change · {formatAmount(row.creditDelta)}</p>
					)}
					{books.access.export && (
						<Pdf type="receipt" id={row.id} title="Print receipt" />
					)}
					{!row.reversalId && (
						<>
							<DeliveryControls
								books={books}
								deliver={deliver}
								target="receipt"
								id={row.id}
								email={row.payer.email}
								address={row.payer.address}
							/>
							{books.access.correct && row.kind !== "provider" && (
								<Correction action="reverse" id={row.id} save={save} />
							)}
						</>
					)}
				</article>
			))}
		</>
	);
}

export function Deposits({ books, save }: Screen) {
	const [request, setRequest] = useState(() => crypto.randomUUID());
	const [chosen, setChosen] = useState<string[]>([]);
	const waiting = books.receipts.filter(
		(row) =>
			!row.depositId &&
			!row.reversalId &&
			!row.imported &&
			["check", "cash", "external"].includes(row.kind),
	);
	return (
		<>
			<h2 className="font-semibold">
				Undeposited · {formatAmount(total(waiting.map((r) => r.amount)))}
			</h2>
			{books.access.post && waiting.length > 0 && (
				<form
					className={card}
					onSubmit={async (event) => {
						event.preventDefault();
						const form = event.currentTarget;
						const fields = new FormData(form);
						if (
							await save({
								action: "deposit",
								id: request,
								receiptIds: chosen,
								reference: value(fields, "reference"),
								bankId: value(fields, "bankId"),
								depositedOn: value(fields, "date"),
							})
						) {
							setChosen([]);
							form.reset();
							setRequest(crypto.randomUUID());
						}
					}}
				>
					{waiting.map((row) => (
						<label key={row.id} className="flex items-center gap-2">
							<input
								type="checkbox"
								checked={chosen.includes(row.id)}
								onChange={(event) =>
									setChosen(
										event.target.checked
											? [...chosen, row.id]
											: chosen.filter((id) => id !== row.id),
									)
								}
							/>
							{row.receivedOn} · {row.payer.name} · {row.reference} ·{" "}
							{formatAmount(row.amount)}
						</label>
					))}
					<div className={grid}>
						<label>
							Deposit account
							<select className={input} name="bankId" required defaultValue="">
								<option value="">Choose bank</option>
								{books.banks.map((row) => (
									<option key={row.id} value={row.id}>
										{books.accounts.find((a) => a.id === row.accountId)?.name} ·{" "}
										{row.kind}
									</option>
								))}
							</select>
						</label>
						<label>
							Deposit date
							<input
								className={input}
								type="date"
								name="date"
								required
								max={books.access.today}
							/>
						</label>
						<label>
							Batch reference
							<input
								className={input}
								name="reference"
								required
								maxLength={160}
							/>
						</label>
					</div>
					<button className={primary} type="submit" disabled={!chosen.length}>
						Record deposit ·{" "}
						{formatAmount(
							total(
								waiting
									.filter((r) => chosen.includes(r.id))
									.map((r) => r.amount),
							),
						)}
					</button>
				</form>
			)}
			{books.deposits.map((batch) => (
				<article key={batch.id} className={card}>
					<h2 className="font-semibold">
						{batch.depositedOn} · {batch.reference} ·{" "}
						{formatAmount(batch.totalCents)}
					</h2>
					{books.receipts
						.filter((r) => r.depositId === batch.id)
						.map((r) => (
							<p key={r.id}>
								{r.payer.name} · {r.reference} · {formatAmount(r.amount)}{" "}
								{r.returnId && "· Returned"}
							</p>
						))}
					{books.access.export && (
						<Pdf type="deposit" title="Print deposit batch" id={batch.id} />
					)}
				</article>
			))}
		</>
	);
}
