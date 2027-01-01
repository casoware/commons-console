import { type ReactNode, useState } from "react";
import { type Column, Listing } from "#/components/listing";
import { formatAmount, parseAmount } from "#/features/accounting/journal";
import { button, input, primary } from "#/features/accounting/style";
import { sortHomes } from "#/features/properties/address";
import { RecordLink } from "#/features/record-link";
import {
	Account,
	amount,
	type Books,
	Correction,
	card,
	DeliveryControls,
	grid,
	link,
	Pdf,
	type Screen,
	value,
} from "./controls";
import { ImportedPayment, nameless } from "./imported";
import { receiptKinds, total } from "./model";

function Undo({
	books,
	action,
	id,
	save,
	title,
	button,
	children,
}: {
	books: Books;
	action: "returned" | "undeposit";
	id: string;
	save: Screen["save"];
	title: string;
	button: string;
	children: ReactNode;
}) {
	return (
		<details>
			<summary className="cursor-pointer font-medium">{title}</summary>
			<form
				className="mt-2 space-y-3"
				onSubmit={(event) => {
					event.preventDefault();
					const fields = new FormData(event.currentTarget);
					void save({
						action,
						id,
						reason: value(fields, "reason"),
						accountingDate: value(fields, "date"),
					});
				}}
			>
				<p>{children}</p>
				<div className={grid}>
					<label>
						{action === "returned" ? "Returned on" : "Accounting date"}
						<input
							name="date"
							type="date"
							required
							max={books.access.today}
							defaultValue={
								action === "undeposit" ? books.access.today : undefined
							}
							className={input}
						/>
					</label>
					<label>
						Reason
						<input name="reason" required maxLength={120} className={input} />
					</label>
				</div>
				<button type="submit" className={primary}>
					{button}
				</button>
			</form>
		</details>
	);
}
type Receipt = Books["receipts"][number];
// The deposit stays. The bank took this amount back and the owner owes it again.
function Returned({
	books,
	row,
	save,
}: {
	books: Books;
	row: Receipt;
	save: Screen["save"];
}) {
	const owed = new Map<string, number>();
	for (const part of books.allocations)
		if (part.receiptId === row.id)
			owed.set(part.invoiceId, (owed.get(part.invoiceId) ?? 0) + part.cents);
	return (
		<Undo
			books={books}
			action="returned"
			id={row.id}
			save={save}
			title="Record as returned by the bank"
			button={`Record return · ${formatAmount(row.amount)}`}
		>
			The bank took back {formatAmount(row.amount)} from {row.payer.name},{" "}
			{row.reference}. The register shows that withdrawal on the return date.{" "}
			{[...owed].map(([id, cents]) => {
				const invoice = books.invoices.find((i) => i.id === id);
				return (
					invoice &&
					`Invoice ${invoice.displayNumber} goes from ${formatAmount(invoice.remaining)} to ${formatAmount(invoice.remaining + cents)} owed. `
				);
			})}
			{row.creditDelta > 0 &&
				`Unapplied credit of ${formatAmount(row.creditDelta)} is removed. `}
			If the payment was entered in error, reverse its deposit first.
		</Undo>
	);
}

const receiptId = (row: Receipt) => row.id;
const kindOf = (row: Receipt) =>
	row.kind === "provider" ? "Online payment" : receiptKinds[row.kind];
const stateOf = (row: Receipt) =>
	row.reversalId
		? row.returnId
			? "Returned by the bank"
			: "Reversed"
		: row.depositId
			? "Deposited"
			: !row.imported && ["check", "cash", "external"].includes(row.kind)
				? "Undeposited"
				: "Posted";
const columns: Column<Receipt>[] = [
	{ title: "Date", value: (r) => r.receivedOn },
	{ title: "Payer", value: (r) => r.payer.name, opens: true },
	{ title: "Type", value: kindOf, wide: true },
	{ title: "Reference", value: (r) => r.reference, wide: true },
	{ title: "Status", value: stateOf, wide: true },
	{
		title: "Amount",
		value: (r) => r.amount,
		show: (r) => formatAmount(r.amount),
		amount: true,
	},
];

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
	// An imported payment that settled charges shows once, in its own list.
	const shown = new Set(books.imported.flatMap((row) => row.receiptId ?? []));
	const receipts = books.receipts.filter((row) => !shown.has(row.id));
	return (
		<>
			{(books.access.post || books.access.correct) && (
				<details>
					<summary className="cursor-pointer font-semibold">
						Record payment or correction
					</summary>
					<form
						className="space-y-3 pt-3"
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
							{["writeoff", "credit", "adjustment", "refund"].includes(
								kind,
							) && (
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
									Unallocated receipts become credit for this payer, property
									and fund.
								</p>
							</fieldset>
						)}
						<button type="submit" className={primary}>
							Record transaction
						</button>
					</form>
				</details>
			)}
			<Imported books={books} save={save} />
			<Listing
				label="Payments and credits"
				rows={receipts}
				columns={columns}
				id={receiptId}
				sort={{ by: "Date", down: true }}
				empty="No payments or credits."
				detail={(row) => (
					<article key={row.id} className={card}>
						<h2 className="font-semibold">
							{row.payer.name} · {formatAmount(row.amount)} · {kindOf(row)}
						</h2>
						<p>
							{row.receivedOn} · {row.reference} · {stateOf(row)}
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
									atHome={row.payer.atHome}
								/>
								{books.access.correct &&
									row.kind !== "provider" &&
									(row.depositId ? (
										<Returned books={books} row={row} save={save} />
									) : (
										<Correction action="reverse" id={row.id} save={save} />
									))}
							</>
						)}
					</article>
				)}
			/>
		</>
	);
}

// Payments the association took before it moved here.
const views = {
	"": "All payments",
	untied: "Not matched to the ledger",
	tied: "Matched to the ledger",
	nameless: "Payer not recorded",
};
function Imported({ books, save }: Pick<Screen, "books" | "save">) {
	const [home, setHome] = useState("");
	const [view, setView] = useState<keyof typeof views>("");
	const [count, setCount] = useState(50);
	const rows = books.imported.filter(
		(row) =>
			(!home || (row.propertyId ?? "none") === home) &&
			(!view ||
				(view === "nameless"
					? nameless(row)
					: row.compared && !row.ledger === (view === "untied"))),
	);
	const open = rows.filter(
		(row) => nameless(row) && !row.payerName && row.propertyId,
	);
	if (!books.imported.length) return null;
	const street = new Map(
		books.homes.map((row) => [row.propertyId, row.property]),
	);
	const homes = new Map(
		books.imported.map((row) => [
			row.propertyId ?? "none",
			(row.propertyId && street.get(row.propertyId)) ||
				(row.lot
					? `No matching property (lot ID ${row.lot})`
					: "No matching property"),
		]),
	);
	return (
		<details className={card}>
			<summary className="cursor-pointer font-semibold">
				Imported payment history · {books.imported.length}
			</summary>
			<div className="mt-3 space-y-3">
				<div className={grid}>
					<label className="block">
						Show
						<select
							className={input}
							value={view}
							onChange={(event) => {
								setView(event.target.value as keyof typeof views);
								setCount(50);
							}}
						>
							{Object.entries(views)
								.filter(
									([id]) =>
										!["tied", "untied"].includes(id) ||
										books.imported.some((row) => row.compared),
								)
								.map(([id, label]) => (
									<option key={id} value={id}>
										{label}
									</option>
								))}
						</select>
					</label>
					<label className="block">
						Property
						<select
							className={input}
							value={home}
							onChange={(event) => {
								setHome(event.target.value);
								setCount(50);
							}}
						>
							<option value="">All properties</option>
							{sortHomes([...homes], ([, label]) => label).map(
								([id, label]) => (
									<option key={id} value={id}>
										{label}
									</option>
								),
							)}
						</select>
					</label>
				</div>
				<p className="tabular-nums">
					{rows.length} {rows.length === 1 ? "payment" : "payments"} ·{" "}
					{formatAmount(total(rows.map((row) => row.amount ?? 0)))}
				</p>
				{books.access.correct && open.length > 0 && (
					<button
						type="button"
						className={button}
						title="Payments of a home with one owner on the day of the payment"
						onClick={() =>
							save({
								action: "assign",
								ids: open.slice(0, 1000).map((row) => row.id),
							})
						}
					>
						Record the only owner as payer where there is one ·{" "}
						{Math.min(open.length, 1000)}
					</button>
				)}
				<ul className="divide-y">
					{rows.slice(0, count).map((row) => (
						<ImportedPayment
							key={row.id}
							row={row}
							home={homes.get(row.propertyId ?? "none")}
							payers={books.payers}
							save={save}
						>
							{row.receiptId && (
								<>
									{books.invoices.flatMap((invoice) => {
										const cents = total(
											books.allocations
												.filter(
													(r) =>
														r.receiptId === row.receiptId &&
														r.invoiceId === invoice.id,
												)
												.map((r) => r.cents),
										);
										return cents
											? [
													<p key={invoice.id}>
														{invoice.displayNumber} · {formatAmount(cents)}
													</p>,
												]
											: [];
									})}
									{books.access.correct && (
										<Correction
											action="reverse"
											id={row.receiptId}
											save={save}
										/>
									)}
								</>
							)}
						</ImportedPayment>
					))}
				</ul>
				{rows.length > count && (
					<button
						type="button"
						className={button}
						onClick={() => setCount(count + 50)}
					>
						Show more
					</button>
				)}
			</div>
		</details>
	);
}

type Batch = Books["deposits"][number];
const depositId = (batch: Batch) => batch.id;
const depositColumns: Column<Batch>[] = [
	{ title: "Date", value: (r) => r.depositedOn },
	{ title: "Reference", value: (r) => r.reference, opens: true },
	{
		title: "Status",
		value: (r) => (r.reversalId ? "Reversed" : "Deposited"),
		wide: true,
	},
	{
		title: "Fee",
		value: (r) => r.fee,
		show: (r) => (r.fee ? formatAmount(r.fee) : ""),
		amount: true,
		wide: true,
	},
	{
		title: "Amount",
		value: (r) => r.totalCents,
		show: (r) => formatAmount(r.totalCents),
		amount: true,
	},
];
export function Deposits({ books, save }: Screen) {
	const [request, setRequest] = useState(() => crypto.randomUUID());
	const [chosen, setChosen] = useState<string[]>([]);
	const [fee, setFee] = useState("");
	const [notice, setNotice] = useState("");
	const waiting = books.receipts.filter(
		(row) =>
			!row.depositId &&
			!row.reversalId &&
			!row.imported &&
			["check", "cash", "external"].includes(row.kind),
	);
	const gross = total(
		waiting.filter((r) => chosen.includes(r.id)).map((r) => r.amount),
	);
	const kept = fee.trim() ? parseAmount(fee) : 0;
	return (
		<>
			<h2 className="font-semibold">
				Undeposited · {formatAmount(total(waiting.map((r) => r.amount)))}
			</h2>
			<Listing
				label="Undeposited payments"
				rows={waiting}
				columns={columns}
				id={receiptId}
				sort={{ by: "Date", down: true }}
				empty="Nothing waits for a deposit."
				pick={
					books.access.post && waiting.length
						? {
								ids: chosen,
								change: setChosen,
								can: () => true,
								name: (row) => `${row.payer.name} ${row.reference}`,
							}
						: undefined
				}
				detail={(row) => (
					<p>
						{row.receivedOn} · {row.payer.name} · {kindOf(row)} ·{" "}
						{row.reference} · {formatAmount(row.amount)}
					</p>
				)}
			/>
			{books.access.post && waiting.length > 0 && (
				<form
					className={card}
					onSubmit={async (event) => {
						event.preventDefault();
						const form = event.currentTarget;
						const fields = new FormData(form);
						if (kept === null || kept >= gross)
							return setNotice(
								"Enter a processing fee that is less than the payments.",
							);
						setNotice("");
						if (
							await save({
								action: "deposit",
								id: request,
								receiptIds: chosen,
								reference: value(fields, "reference"),
								bankId: value(fields, "bankId"),
								depositedOn: value(fields, "date"),
								...(kept ? { feeCents: kept } : {}),
							})
						) {
							setChosen([]);
							setFee("");
							form.reset();
							setRequest(crypto.randomUUID());
						}
					}}
				>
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
						<label>
							Processing fee kept by a processor (USD)
							<input
								className={input}
								inputMode="decimal"
								value={fee}
								placeholder="0.00"
								onChange={(event) => setFee(event.target.value)}
							/>
						</label>
					</div>
					{!!kept && kept < gross && (
						<p className="tabular-nums">
							Payments {formatAmount(gross)} · processing fee{" "}
							{formatAmount(kept)} · to the bank {formatAmount(gross - kept)}
						</p>
					)}
					{notice && <p role="alert">{notice}</p>}
					<button className={primary} type="submit" disabled={!chosen.length}>
						Record deposit · {formatAmount(Math.max(0, gross - (kept ?? 0)))}
					</button>
				</form>
			)}
			<h2 className="font-semibold">Deposits</h2>
			<Listing
				label="Deposits"
				rows={books.deposits}
				columns={depositColumns}
				id={depositId}
				sort={{ by: "Date", down: true }}
				empty="No deposits yet."
				detail={(batch) => {
					const held = books.receipts.filter(
						(r) =>
							r.depositId === batch.id ||
							batch.reversedReceipts?.includes(r.id),
					);
					const back = held.filter((r) => r.returnId);
					const free = total(
						held.filter((r) => !r.returnId).map((r) => r.amount),
					);
					return (
						<article key={batch.id} className={card}>
							<h2 className="font-semibold">
								{batch.depositedOn} · {batch.reference} ·{" "}
								{formatAmount(batch.totalCents)}
								{batch.reversalId && " · Reversed"}
							</h2>
							{batch.fee > 0 && (
								<p className="tabular-nums">
									Processing fee {formatAmount(batch.fee)} · to the bank{" "}
									{formatAmount(batch.totalCents - batch.fee)}
								</p>
							)}
							{batch.reversalId && (
								<p>
									Reversed on {batch.reversedOn} by {batch.reversedBy} ·{" "}
									{batch.reason}
								</p>
							)}
							<p className="flex flex-wrap gap-3">
								<RecordLink className={link} kind="entry" id={batch.entryId}>
									Journal entry
								</RecordLink>
								{batch.reversalId && (
									<RecordLink
										className={link}
										kind="entry"
										id={batch.reversalId}
									>
										Reversal
									</RecordLink>
								)}
							</p>
							{held.map((r) => (
								<div key={r.id}>
									<p>
										{r.payer.name} · {r.reference} · {formatAmount(r.amount)}{" "}
										{r.returnId && "· Returned"}
									</p>
									{books.access.correct &&
										!batch.reversalId &&
										!r.reversalId && (
											<Returned books={books} row={r} save={save} />
										)}
								</div>
							))}
							{books.access.export && (
								<Pdf type="deposit" title="Print deposit batch" id={batch.id} />
							)}
							{books.access.correct && !batch.reversalId && (
								<Undo
									books={books}
									action="undeposit"
									id={batch.id}
									save={async (input) => {
										const saved = await save(input);
										if (saved)
											setChosen(
												held.filter((r) => !r.reversalId).map((r) => r.id),
											);
										return saved;
									}}
									title="Reverse this deposit"
									button={`Reverse deposit · ${formatAmount(batch.totalCents)}`}
								>
									Use this when the batch was recorded in error, for example
									with a wrong check, date or bank. It takes{" "}
									{formatAmount(batch.totalCents - batch.fee)} back out of the
									bank register and returns {formatAmount(free)} in{" "}
									{held.length - back.length}{" "}
									{held.length - back.length === 1 ? "payment" : "payments"} to
									undeposited, selected for a new batch. What owners owe does
									not change.{" "}
									{back.length > 0 &&
										`The bank movement for ${back.length} returned ${back.length === 1 ? "payment" : "payments"} is reversed too. Those stay returned.`}
								</Undo>
							)}
						</article>
					);
				}}
			/>
		</>
	);
}
