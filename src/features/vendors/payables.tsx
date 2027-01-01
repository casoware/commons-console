import { Link } from "@tanstack/react-router";
import { useState } from "react";
import { type Column, Listing } from "#/components/listing";
import { Correspondence, recordUrl } from "#/features/correspondence/panel";
import { formatAmount } from "../accounting/journal";
import { button, input, primary } from "../accounting/style";
import { threadLink } from "../mail/address";
import { Intake } from "./intake";
import {
	Amount,
	type Bill,
	card,
	type Data,
	dollars,
	field,
	form,
	hint,
	row,
	type Save,
	split,
} from "./view";

function Payment({ data, save, b }: { data: Data; save: Save; b: Bill }) {
	return (
		<details>
			<summary className="cursor-pointer font-semibold">
				Record a completed payment
			</summary>
			<form
				className="mt-3 grid min-w-0 gap-3"
				onSubmit={(e) => {
					const d = form(e);
					void save({
						action: "pay",
						id: b.id,
						revision: b.revision,
						cents: dollars(d),
						method: field(d, "method") === "external" ? "external" : "check",
						bankId: field(d, "bankId"),
						paidOn: field(d, "paidOn"),
						accountingDate: field(d, "accountingDate"),
						reference: field(d, "reference"),
					});
				}}
			>
				<p>
					Record only payments made outside the application. No funds will move.
				</p>
				<div className={split}>
					<label>
						Method
						<select name="method" className={input} defaultValue="" required>
							<option value="" disabled>
								Choose
							</option>
							<option value="check">Check</option>
							<option value="external">External bank payment</option>
						</select>
					</label>
					<label>
						Bank
						<select name="bankId" className={input} defaultValue="" required>
							<option value="" disabled>
								Choose
							</option>
							{data.banks
								.filter((bank) => bank.active)
								.map((bank) => (
									<option key={bank.id} value={bank.id}>
										{bank.code} · {bank.name}
									</option>
								))}
						</select>
					</label>
					<label>
						Check number or bank reference
						<input
							name="reference"
							required
							maxLength={120}
							className={input}
						/>
					</label>
					<Amount />
					<label>
						Paid on
						<input name="paidOn" required type="date" className={input} />
					</label>
					<label>
						Accounting date
						<input
							name="accountingDate"
							required
							type="date"
							className={input}
						/>
					</label>
				</div>
				<button className={primary} type="submit">
					Record payment
				</button>
			</form>
		</details>
	);
}
// Spells out the whole effect, so the button confirms something specific.
function Void({
	data,
	save,
	b,
	payment,
}: {
	data: Data;
	save: Save;
	b: Bill;
	payment?: Data["paid"][number]["payment"];
}) {
	const original = data.bills.find(
		(v) => v.id === data.credits.find((c) => c.payableId === b.id)?.originalId,
	);
	const open = b.cents - b.settled;
	const again = (bill: Bill, cents: number) =>
		bill.state === "void"
			? `${bill.invoiceNumber} is already void, so nothing becomes owed on it. Its remaining ${formatAmount(cents)} of expense is removed too.`
			: `${bill.invoiceNumber} goes from ${formatAmount(bill.cents - bill.settled)} to ${formatAmount(bill.cents - bill.settled + cents)} owed.`;
	const label = payment ? "Void payment" : `Void ${b.kind}`;
	return (
		<details>
			<summary className="cursor-pointer">{label}</summary>
			<form
				className="mt-3 grid min-w-0 gap-3"
				onSubmit={(e) => {
					const d = form(e);
					const base = {
						id: b.id,
						revision: b.revision,
						accountingDate: field(d, "accountingDate"),
						reason: field(d, "reason"),
					};
					void save(
						payment
							? { action: "voidPayment", ...base, paymentId: payment.id }
							: { action: "void", ...base },
					);
				}}
			>
				<p>
					{payment ? (
						<>
							Reverses the {formatAmount(payment.cents)} payment{" "}
							{payment.reference} in the bank register.{" "}
							{again(b, payment.cents)} This does not stop a check or recover
							money already sent.
						</>
					) : original ? (
						<>
							Reverses the {formatAmount(b.cents)} credit {b.invoiceNumber}.{" "}
							{again(original, b.cents)}
						</>
					) : (
						<>
							Reverses the {formatAmount(open)} still owed to {b.payee} and the
							matching expense.{" "}
							{b.settled > 0 &&
								`The ${formatAmount(b.settled)} already paid or credited stays recorded. `}
							Nothing more will be owed on {b.invoiceNumber}.
						</>
					)}{" "}
					The original record stays visible as voided.
				</p>
				<div className={split}>
					<label>
						Accounting date in an open period
						<input
							name="accountingDate"
							required
							type="date"
							className={input}
							defaultValue={data.today}
						/>
					</label>
					<label>
						Reason
						<input name="reason" required maxLength={120} className={input} />
					</label>
				</div>
				<button className={primary} type="submit">
					{label} ·{" "}
					{formatAmount(payment?.cents ?? (original ? b.cents : open))}
				</button>
			</form>
		</details>
	);
}
function Voided({ data, entryId }: { data: Data; entryId: string }) {
	const entry = data.voids.find((v) => v.entryId === entryId);
	if (!entry) return null;
	return (
		<p>
			Voided {formatAmount(entry.cents)} on {entry.accountingDate} by{" "}
			{entry.actor}
			{entry.office && ` · ${entry.office}`} · {entry.reason} ·{" "}
			<a className="underline" href={recordUrl("entry", entryId)}>
				Reversal
			</a>
		</p>
	);
}
function Review({
	data,
	b,
	save,
	duplicate,
}: {
	data: Data;
	b: Bill;
	save: Save;
	duplicate: boolean;
}) {
	const why = data.undecidable.find((row) => row.id === b.id)?.why;
	if (why) return <p className="rounded-md border p-2">{why}</p>;
	return (
		<>
			{data.access.review && (
				<details>
					<summary className="cursor-pointer font-semibold">
						Approve and post
					</summary>
					<form
						className="mt-3 grid gap-3"
						onSubmit={(e) => {
							const d = form(e);
							void save({
								action: "approve",
								id: b.id,
								revision: b.revision,
								accountingDate: field(d, "accountingDate"),
								confirmed: true,
								reason: field(d, "reason"),
							});
						}}
					>
						<label>
							Accounting date
							<input
								type="date"
								required
								name="accountingDate"
								className={input}
							/>
						</label>
						<label>
							{duplicate
								? "Why this is a distinct obligation"
								: "Approval note"}
							<textarea name="reason" className={input} required={duplicate} />
						</label>
						<label>
							<input type="checkbox" required /> I checked the payee, evidence,
							amount, account and fund and have no conflict.
						</label>
						<button className={primary} type="submit">
							Approve and post {formatAmount(b.cents)}
						</button>
					</form>
				</details>
			)}
			<details>
				<summary className="cursor-pointer">Return or reject</summary>
				<form
					className="mt-3 grid gap-3"
					onSubmit={(e) => {
						const d = form(e);
						void save({
							action: "review",
							decision:
								field(d, "decision") === "returned" ? "returned" : "rejected",
							reason: field(d, "reason"),
							id: b.id,
							revision: b.revision,
						});
					}}
				>
					<label>
						Decision
						<select className={input} name="decision" required defaultValue="">
							<option value="" disabled>
								Choose
							</option>
							<option value="returned">Return for details</option>
							<option value="rejected">Reject</option>
						</select>
					</label>
					<label>
						Reason
						<textarea name="reason" className={input} required />
					</label>
					<button type="submit" className={button}>
						Record decision
					</button>
				</form>
			</details>
		</>
	);
}

export function Record({ data, b, save }: { data: Data; b: Bill; save: Save }) {
	const account = data.accounts.find((a) => a.id === b.accountId);
	const fund = data.funds.find((f) => f.id === b.fundId);
	const matches = data.attention.filter((m) => m.id === b.id);
	const attention = matches.some((m) => m.likely);
	const other = (id: string) => {
		const bill = data.bills.find((v) => v.id === id);
		return bill && `${bill.payee} ${bill.invoiceNumber} (${bill.serviceDate})`;
	};
	const due = b.state === "approved" || b.state === "partial";
	const original = data.credits.find((c) => c.payableId === b.id);
	return (
		<article className={card} id={`payable-${b.id}`}>
			<header className={row}>
				<div className="mr-auto">
					<h3 className="font-semibold">
						{b.payee} · {b.invoiceNumber}
					</h3>
					<p>
						{b.kind} · {b.state}
					</p>
				</div>
				<div className="text-right tabular-nums">
					<strong>{formatAmount(b.cents)}</strong>
					{due && <p>{formatAmount(b.cents - b.settled)} open</p>}
				</div>
			</header>
			<p>{b.description}</p>
			<Correspondence kind="payable" id={b.id} />
			<p>
				Service {b.serviceDate} {b.dueDate ? ` · Due ${b.dueDate}` : ""}
			</p>
			<p>
				{account?.code} · {account?.name} / {fund?.code} · {fund?.name}
			</p>
			{original && (
				<p>
					Credit against{" "}
					{data.bills.find((v) => v.id === original.originalId)?.invoiceNumber}
				</p>
			)}
			{matches.map((m) => (
				<p
					key={m.other}
					className={m.likely ? "rounded-md border p-2 font-medium" : hint}
				>
					{m.likely ? "Likely duplicate" : "Similar record"} ·{" "}
					<a className="underline" href={recordUrl("payable", m.other)}>
						{other(m.other) ?? "Another record"}
					</a>{" "}
					has {m.why}.
				</p>
			))}
			{data.uploads
				.filter((f) => f.payableId === b.id)
				.map((f) => (
					<a
						className="text-primary underline"
						key={f.id}
						href={`/api/payable-evidence?id=${f.id}`}
						download
					>
						{f.name}
					</a>
				))}
			{data.links
				.filter((m) => m.payableId === b.id)
				.map((m) => (
					<Link
						key={m.id}
						className="text-primary underline"
						{...threadLink(m.threadId)}
					>
						Email · {m.subject}
					</Link>
				))}
			{b.entryId && (
				<p className={hint}>
					Journal {b.entryId}{" "}
					<button
						type="button"
						className="underline"
						onClick={() => navigator.clipboard.writeText(b.entryId ?? "")}
					>
						Copy ID
					</button>
				</p>
			)}
			{b.voidEntryId && <Voided data={data} entryId={b.voidEntryId} />}
			{data.paid
				.filter((x) => x.payment.payableId === b.id)
				.map(({ payment: p, clearedOn, accountingDate }) => (
					<div className="rounded-lg border p-2 tabular-nums" key={p.id}>
						<p>
							{p.paidOn} · {p.method} · {p.reference} · {formatAmount(p.cents)}
						</p>
						<p>
							{data.banks.find((x) => x.id === p.bankId)?.name} ·{" "}
							{p.voidEntryId
								? "Voided"
								: clearedOn
									? `Cleared ${clearedOn}`
									: "Outstanding"}{" "}
							· Posted {accountingDate}
						</p>
						<p className={hint}>
							<a className="underline" href={recordUrl("entry", p.entryId)}>
								Journal {p.entryId}
							</a>
						</p>
						{p.voidEntryId ? (
							<Voided data={data} entryId={p.voidEntryId} />
						) : (
							data.access.correct && (
								<Void data={data} save={save} b={b} payment={p} />
							)
						)}
					</div>
				))}
			<details>
				<summary className="cursor-pointer">History</summary>
				{data.events
					.filter((e) => e.payableId === b.id)
					.map((e) => (
						<p key={e.id} className="mt-2">
							{e.createdAt.toLocaleString()} · {e.actor}{" "}
							{e.office ? `· ${e.office}` : ""} · {e.action.replace("-", " ")}{" "}
							{e.reason}
						</p>
					))}
			</details>
			{data.access.draft && (b.state === "draft" || b.state === "returned") && (
				<details>
					<summary className="cursor-pointer">Edit draft</summary>
					<Intake
						key={b.revision}
						data={data}
						mode="edit"
						bill={b}
						save={save}
					/>
				</details>
			)}
			{data.access.draft && b.state === "draft" && (
				<button
					type="button"
					className={primary}
					onClick={() =>
						save({ action: "submit", id: b.id, revision: b.revision })
					}
				>
					Submit for review
				</button>
			)}
			{data.access.review && b.state === "review" && (
				<Review data={data} b={b} save={save} duplicate={attention} />
			)}
			{data.access.pay && due && <Payment data={data} b={b} save={save} />}
			{data.access.draft && b.vendorId && due && (
				<details>
					<summary className="cursor-pointer">Apply vendor credit</summary>
					<Intake data={data} save={save} mode="credit" bill={b} />
				</details>
			)}
			{data.access.correct && (due || b.state === "applied") && (
				<Void data={data} save={save} b={b} />
			)}
			{data.access.correct && b.state === "paid" && (
				<p className={hint}>
					To void this {b.kind}, void its payments or credits first.
				</p>
			)}
			{data.access.draft && b.state === "void" && b.kind !== "credit" && (
				<details>
					<summary className="cursor-pointer">
						Enter a corrected {b.kind}
					</summary>
					<Intake
						data={data}
						save={save}
						mode={b.kind === "reimbursement" ? "reimburse" : "vendor"}
						copy={b}
					/>
				</details>
			)}
		</article>
	);
}
const billId = (b: Bill) => b.id;
const columns: Column<Bill>[] = [
	{ title: "Date", value: (b) => b.serviceDate },
	{ title: "Payee", value: (b) => b.payee, opens: true },
	{ title: "Number", value: (b) => b.invoiceNumber, wide: true },
	{ title: "Due", value: (b) => b.dueDate ?? "", wide: true },
	{
		title: "Status",
		value: (b) => b.state,
		show: (b) => <span className="capitalize">{b.state}</span>,
	},
	{
		title: "Amount",
		value: (b) => b.cents,
		show: (b) => formatAmount(b.cents),
		amount: true,
	},
];
export function Payables({
	data,
	save,
	reimburse,
	message,
}: {
	data: Data;
	save: Save;
	reimburse: boolean;
	message?: string;
}) {
	const [state, setState] = useState("");
	const [name, setName] = useState("");
	const rows = data.bills.filter(
		(b) =>
			reimburse === (b.kind === "reimbursement") &&
			(!state || state === b.state) &&
			[b.payee, b.invoiceNumber].some((v) =>
				v.toLowerCase().includes(name.toLowerCase()),
			),
	);
	return (
		<>
			{data.access.draft && (
				<details className={card} open={message ? true : undefined}>
					<summary className="cursor-pointer font-semibold">
						{reimburse ? "New reimbursement" : "New vendor bill or expense"}
					</summary>
					<Intake
						data={data}
						save={save}
						mode={reimburse ? "reimburse" : "vendor"}
						message={message}
					/>
				</details>
			)}
			<div className={split}>
				<label>
					Payee or reference
					<input
						type="search"
						value={name}
						onChange={(e) => setName(e.target.value)}
						className={input}
					/>
				</label>
				<label>
					Status
					<select
						className={input}
						value={state}
						onChange={(e) => setState(e.target.value)}
					>
						<option value="">All</option>
						{[
							"draft",
							"review",
							"returned",
							"rejected",
							"approved",
							"partial",
							"paid",
							"applied",
							"void",
						].map((x) => (
							<option key={x}>{x}</option>
						))}
					</select>
				</label>
			</div>
			<Listing
				label={reimburse ? "Reimbursements" : "Vendor bills and expenses"}
				rows={rows}
				columns={columns}
				id={billId}
				sort={{ by: "Date", down: true }}
				detail={(b) => (
					<Record key={b.id + b.revision} data={data} save={save} b={b} />
				)}
			/>
		</>
	);
}
