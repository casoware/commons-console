import { type ReactNode, useState } from "react";
import { Actions, DialogButton, useClose } from "#/components/dialog";
import { type Column, Listing } from "#/components/listing";
import { Search, Toolbar } from "#/components/section";
import { Correspondence } from "#/features/correspondence/panel";
import { fileOf } from "#/features/references/names";
import { RecordLink } from "#/features/references/reference";
import { formatAmount } from "../accounting/journal";
import { button, input, primary } from "../accounting/style";
import { Intake } from "./intake";
import {
	Amount,
	acts,
	type Bill,
	card,
	type Data,
	dollars,
	field,
	form,
	hint,
	row,
	type Save,
	sheet,
	split,
} from "./view";

function Payment({ data, save, b }: { data: Data; save: Save; b: Bill }) {
	const close = useClose();
	return (
		<form
			className={sheet}
			onSubmit={async (e) => {
				const d = form(e);
				if (
					await save({
						action: "pay",
						id: b.id,
						revision: b.revision,
						cents: dollars(d),
						method: field(d, "method") === "external" ? "external" : "check",
						bankId: field(d, "bankId"),
						paidOn: field(d, "paidOn"),
						accountingDate: field(d, "accountingDate"),
						reference: field(d, "reference"),
					})
				)
					close();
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
					<input name="reference" required maxLength={120} className={input} />
				</label>
				<Amount />
				<label>
					Paid on
					<input name="paidOn" required type="date" className={input} />
				</label>
				<label>
					Accounting date
					<input name="accountingDate" required type="date" className={input} />
				</label>
			</div>
			<Actions>
				<button className={primary} type="submit">
					Record payment
				</button>
			</Actions>
		</form>
	);
}
const voids = (b: Bill, payment?: unknown) =>
	payment ? "Void payment" : `Void ${b.kind}`;
const danger = `${button} border-destructive text-destructive`;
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
	const close = useClose();
	return (
		<form
			className={sheet}
			onSubmit={async (e) => {
				const d = form(e);
				const base = {
					id: b.id,
					revision: b.revision,
					accountingDate: field(d, "accountingDate"),
					reason: field(d, "reason"),
				};
				if (
					await save(
						payment
							? { action: "voidPayment", ...base, paymentId: payment.id }
							: { action: "void", ...base },
					)
				)
					close();
			}}
		>
			<p>
				{payment ? (
					<>
						Reverses the {formatAmount(payment.cents)} payment{" "}
						{payment.reference} in the bank register. {again(b, payment.cents)}{" "}
						This does not stop a check or recover money already sent.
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
			<Actions>
				<button className={danger} type="submit">
					{voids(b, payment)} ·{" "}
					{formatAmount(payment?.cents ?? (original ? b.cents : open))}
				</button>
			</Actions>
		</form>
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
			<RecordLink className="underline" id={entryId}>
				Reversal
			</RecordLink>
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
	if (why) return <p className="font-medium">{why}</p>;
	return (
		<>
			{data.access.review && (
				<DialogButton
					label="Approve and post"
					title={`Approve ${b.payee} · ${b.invoiceNumber}`}
					className={primary}
				>
					<Approve b={b} save={save} duplicate={duplicate} />
				</DialogButton>
			)}
			<DialogButton label="Return or reject">
				<Decline b={b} save={save} />
			</DialogButton>
		</>
	);
}
function Approve({
	b,
	save,
	duplicate,
}: {
	b: Bill;
	save: Save;
	duplicate: boolean;
}) {
	const close = useClose();
	return (
		<form
			className={sheet}
			onSubmit={async (e) => {
				const d = form(e);
				if (
					await save({
						action: "approve",
						id: b.id,
						revision: b.revision,
						accountingDate: field(d, "accountingDate"),
						confirmed: true,
						reason: field(d, "reason"),
					})
				)
					close();
			}}
		>
			<label>
				Accounting date
				<input type="date" required name="accountingDate" className={input} />
			</label>
			<label>
				{duplicate ? "Why this is a distinct obligation" : "Approval note"}
				<textarea name="reason" className={input} required={duplicate} />
			</label>
			<label>
				<input type="checkbox" required /> I checked the payee, evidence,
				amount, account and fund and have no conflict.
			</label>
			<Actions>
				<button className={primary} type="submit">
					Approve and post {formatAmount(b.cents)}
				</button>
			</Actions>
		</form>
	);
}
function Decline({ b, save }: { b: Bill; save: Save }) {
	const close = useClose();
	return (
		<form
			className={sheet}
			onSubmit={async (e) => {
				const d = form(e);
				if (
					await save({
						action: "review",
						decision:
							field(d, "decision") === "returned" ? "returned" : "rejected",
						reason: field(d, "reason"),
						id: b.id,
						revision: b.revision,
					})
				)
					close();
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
			<Actions>
				<button type="submit" className={primary}>
					Record decision
				</button>
			</Actions>
		</form>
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
		<article className={card}>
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
				<p key={m.other} className={m.likely ? "font-medium" : hint}>
					{m.likely ? "Likely duplicate" : "Similar record"} ·{" "}
					<RecordLink className="underline" id={m.other}>
						{other(m.other) ?? "Another record"}
					</RecordLink>{" "}
					has {m.why}.
				</p>
			))}
			{data.uploads
				.filter((f) => f.payableId === b.id)
				.map((f) => (
					<a
						className="text-primary underline"
						key={f.id}
						href={fileOf("payable-evidence", f.id)}
						download
					>
						{f.name}
					</a>
				))}
			{data.links
				.filter((m) => m.payableId === b.id)
				.map((m) => (
					<RecordLink
						key={m.id}
						className="text-primary underline"
						id={m.threadId}
					>
						Email · {m.subject}
					</RecordLink>
				))}
			{b.entryId && (
				<p className={hint}>
					<RecordLink className="underline" id={b.entryId}>
						Journal entry
					</RecordLink>
				</p>
			)}
			{b.voidEntryId && <Voided data={data} entryId={b.voidEntryId} />}
			{data.paid
				.filter((x) => x.payment.payableId === b.id)
				.map(({ payment: p, clearedOn, accountingDate }) => (
					<div className="border-l-2 pl-3 tabular-nums" key={p.id}>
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
							<RecordLink className="underline" id={p.entryId}>
								Journal entry
							</RecordLink>
						</p>
						{p.voidEntryId ? (
							<Voided data={data} entryId={p.voidEntryId} />
						) : (
							data.access.correct && (
								<DialogButton label="Void payment" className="underline">
									<Void data={data} save={save} b={b} payment={p} />
								</DialogButton>
							)
						)}
					</div>
				))}
			<div className={acts}>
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
				{data.access.draft &&
					(b.state === "draft" || b.state === "returned") && (
						<DialogButton label="Edit draft" wide>
							<Intake data={data} mode="edit" bill={b} save={save} />
						</DialogButton>
					)}
				{data.access.review && b.state === "review" && (
					<Review data={data} b={b} save={save} duplicate={attention} />
				)}
				{data.access.pay && due && (
					<DialogButton
						label="Record a payment"
						hint="Only a payment made outside the application"
						title={`Payment · ${b.payee} · ${b.invoiceNumber}`}
						className={primary}
						wide
					>
						<Payment data={data} b={b} save={save} />
					</DialogButton>
				)}
				{data.access.draft && b.vendorId && due && (
					<DialogButton label="Apply vendor credit" wide>
						<Intake data={data} save={save} mode="credit" bill={b} />
					</DialogButton>
				)}
				{data.access.correct && (due || b.state === "applied") && (
					<DialogButton label={voids(b)}>
						<Void data={data} save={save} b={b} />
					</DialogButton>
				)}
				{data.access.draft && b.state === "void" && b.kind !== "credit" && (
					<DialogButton label={`Enter a corrected ${b.kind}`} wide>
						<Intake
							data={data}
							save={save}
							mode={b.kind === "reimbursement" ? "reimburse" : "vendor"}
							copy={b}
						/>
					</DialogButton>
				)}
			</div>
			{data.access.correct && b.state === "paid" && (
				<p className={hint}>
					To void this {b.kind}, void its payments or credits first.
				</p>
			)}
			<Correspondence kind="payable" id={b.id} />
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
		</article>
	);
}
export const payableStates = [
	"draft",
	"review",
	"returned",
	"rejected",
	"approved",
	"partial",
	"paid",
	"applied",
	"void",
] as const;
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
/**
 * Records a bill, from the heading of the page. A message that it comes from
 * opens it at once.
 */
export function NewBill({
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
	return (
		<DialogButton
			label={reimburse ? "New reimbursement" : "New bill or expense"}
			className={primary}
			wide
			open={!!message}
		>
			<Intake
				data={data}
				save={save}
				mode={reimburse ? "reimburse" : "vendor"}
				message={message}
			/>
		</DialogButton>
	);
}
export function Payables({
	data,
	save,
	rows,
	all,
	reimburse,
	filter,
}: {
	data: Data;
	save: Save;
	rows: Bill[];
	// Also those in another state.
	all: Bill[];
	// Beside the search.
	filter: ReactNode;
	reimburse: boolean;
}) {
	const [name, setName] = useState("");
	const found = rows.filter((b) =>
		[b.payee, b.invoiceNumber].some((v) =>
			v.toLowerCase().includes(name.toLowerCase()),
		),
	);
	return (
		<>
			<Toolbar label="Bills" className="pb-2">
				<Search label="Payee or reference" value={name} onChange={setName} />
				{filter}
			</Toolbar>
			<Listing
				label={reimburse ? "Reimbursements" : "Vendor bills and expenses"}
				rows={found}
				all={all}
				columns={columns}
				id={billId}
				sort={{ by: "Date", down: true }}
				detail={(b) => <Record key={b.id} data={data} save={save} b={b} />}
			/>
		</>
	);
}
