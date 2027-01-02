import { useLayoutEffect, useRef, useState } from "react";
import { Actions, Dialog, useClose } from "#/components/dialog";
import { formatAmount, parseAmount } from "../accounting/journal";
import { button, input, primary } from "../accounting/style";
import { approvalProblem } from "./approval";
import { type Command, paidNumber, paymentName } from "./input";
import { encode } from "./intake";
import {
	Amount,
	type Bill,
	type Data,
	dollars,
	field,
	form,
	hint,
	type Save,
	sheet,
	split,
} from "./view";

type Method = "check" | "external";
/** How a vendor was paid last, or else anybody. */
function lastPayment(data: Data, vendorId?: string | null) {
	const paid = data.paid
		.map((row) => row.payment)
		.filter((row) => !row.voidEntryId);
	const own = paid.filter(
		(row) =>
			data.bills.find((bill) => bill.id === row.payableId)?.vendorId ===
			vendorId,
	);
	return own.at(-1) ?? paid.at(-1);
}

/** How it was paid, as last time and with the next check number. */
export function PaidWith({ data, like }: { data: Data; like?: string | null }) {
	const banks = data.banks.filter((bank) => bank.active);
	const last = lastPayment(data, like);
	const [method, setMethod] = useState<Method>(last?.method ?? "check");
	const [bankId, setBank] = useState(
		() =>
			(
				banks.find((bank) => bank.id === last?.bankId) ??
				banks.find((bank) => bank.nextCheck) ??
				banks[0]
			)?.id ?? "",
	);
	const check = method === "check";
	return (
		<>
			<label>
				Method
				<select
					name="method"
					className={input}
					value={method}
					onChange={(event) => setMethod(event.target.value as Method)}
				>
					<option value="check">Check</option>
					<option value="external">Online, card or transfer</option>
				</select>
			</label>
			<label>
				{check ? "Check number" : "Reference (optional)"}
				<input
					key={`${method}/${bankId}`}
					name="reference"
					required={check}
					maxLength={120}
					autoComplete="off"
					defaultValue={
						(check && banks.find((bank) => bank.id === bankId)?.nextCheck) || ""
					}
					className={input}
				/>
			</label>
			<label className={banks.length > 1 ? "" : "sr-only"}>
				Bank account
				<select
					name="bankId"
					className={input}
					value={bankId}
					onChange={(event) => setBank(event.target.value)}
					required
				>
					{banks.map((bank) => (
						<option key={bank.id} value={bank.id}>
							{bank.code} · {bank.name}
						</option>
					))}
				</select>
			</label>
		</>
	);
}
/** What `PaidWith` and the date say. */
export function readPaid(d: FormData) {
	const method: Method =
		field(d, "method") === "external" ? "external" : "check";
	const paidOn = field(d, "paidOn");
	return {
		method,
		paidOn,
		bankId: field(d, "bankId"),
		reference:
			field(d, "reference") || (method === "check" ? "" : `Paid ${paidOn}`),
	};
}

/**
 * A payment that was made already, from the payee, the amount and the date. It
 * pays an open bill, or records the expense and its payment together.
 */
export function CheckEntry({
	data,
	save,
	open: at,
	closed,
}: {
	data: Data;
	save: Save;
	// Whether the page starts with it.
	open?: boolean;
	closed: () => void;
}) {
	const [open, setOpen] = useState(!!at);
	if (!data.access.pay) return null;
	return (
		<>
			<button
				type="button"
				className={button}
				aria-haspopup="dialog"
				title="Record a payment that was made already"
				onClick={() => setOpen(true)}
			>
				Check or payment
			</button>
			{open && (
				<Dialog
					title="Check or payment"
					close={() => {
						setOpen(false);
						closed();
					}}
				>
					<Entry data={data} save={save} />
				</Dialog>
			)}
		</>
	);
}

const noPayment: { method: Method; reference: string } = {
	method: "check",
	reference: "",
};
const owing = (bill: Bill) =>
	bill.state === "approved" || bill.state === "partial";
function Entry({ data, save }: { data: Data; save: Save }) {
	const close = useClose();
	const [paidOn, setPaidOn] = useState(data.today);
	// The same request when the answer got lost, so that it is recorded once.
	const [request, setRequest] = useState(() => crypto.randomUUID());
	const [vendorId, setVendor] = useState("");
	const [chosen, setChosen] = useState<string>();
	// What the fields say, as far as the form has to answer to it.
	const [typed, setTyped] = useState({ amount: "", ...noPayment });
	const [error, setError] = useState("");
	const ref = useRef<HTMLFormElement>(null);
	const first = useRef(request);
	const read = (fields: HTMLFormElement) => {
		const now = new FormData(fields);
		setTyped({ amount: field(now, "amount"), ...readPaid(now) });
	};
	// Another payee or bill fills the fields in.
	// biome-ignore lint/correctness/useExhaustiveDependencies: what fills them
	useLayoutEffect(() => {
		if (ref.current) read(ref.current);
	}, [vendorId, chosen, request]);
	useLayoutEffect(() => {
		if (request === first.current) return;
		// The page lets go of its fields once it has read the records again.
		const payee = ref.current?.querySelector("select");
		const focus = () => {
			if (!payee || payee.matches(":disabled")) return false;
			payee.focus();
			return true;
		};
		if (focus()) return;
		const waiting = requestAnimationFrame(focus);
		return () => cancelAnimationFrame(waiting);
	}, [request]);
	const bills = data.bills.filter(
		(bill) => bill.vendorId === vendorId && bill.kind !== "credit",
	);
	// The bill that waits longest is most likely the one that was paid.
	const open = bills.filter(owing).reverse();
	const bill =
		chosen === "new"
			? undefined
			: (open.find((row) => row.id === chosen) ?? open[0]);
	const last = bills.find(
		(row) => row.state !== "void" && row.state !== "rejected",
	);
	const active = data.funds.filter((row) => row.active);
	const fundId =
		active.find((row) => row.id === last?.fundId)?.id ??
		(active.find((row) => row.kind === "operating") ?? active[0])?.id;
	const cents = parseAmount(typed.amount) ?? 0;
	const refusal =
		vendorId && !bill
			? !data.access.spot
				? "No bill of this vendor is open. An expense without a bill also needs the rights to enter bills and to approve them."
				: approvalProblem(
						{
							cents,
							claimed: false,
							conflict: false,
							prepared: true,
						},
						data.limits,
					)
			: null;
	const number = paidNumber(
		typed.method,
		typed.reference,
		paidOn,
	).toLowerCase();
	const alike =
		!bill && cents
			? bills.find(
					(row) =>
						row.state !== "void" &&
						row.state !== "rejected" &&
						(row.invoiceNumber.trim().toLowerCase() === number ||
							(row.cents === cents &&
								(row.serviceDate === paidOn ||
									["draft", "review", "returned"].includes(row.state)))),
				)
			: undefined;
	const vendors = data.list.filter((row) => row.active);
	return (
		<form
			ref={ref}
			className={sheet}
			// Not on input: that is too early for a list that keeps its own value.
			onChange={(event) => {
				read(event.currentTarget);
			}}
			onSubmit={async (event) => {
				const { submitter } = event.nativeEvent as SubmitEvent;
				const again = submitter?.getAttribute("value") === "next";
				const fields = form(event);
				setError("");
				const file = fields.get("file");
				if (file instanceof File && file.size > 4500000) {
					setError("Choose a file up to 4.5 MB.");
					return;
				}
				const payment = { ...readPaid(fields), cents: dollars(fields) };
				let change: Command;
				if (bill)
					change = {
						action: "pay",
						id: bill.id,
						revision: bill.revision,
						accountingDate: payment.paidOn,
						...payment,
					};
				else
					change = {
						action: "spot",
						requestId: request,
						vendorId,
						description: field(fields, "description"),
						fundId: field(fields, "fundId"),
						accountId: field(fields, "accountId"),
						...payment,
						another: fields.get("another") === "on",
						evidence:
							file instanceof File && file.size
								? { name: file.name, body: await encode(file) }
								: undefined,
					};
				const payee = vendors.find((row) => row.id === vendorId)?.displayName;
				const done = await save(
					change,
					`Recorded: ${payee}, ${formatAmount(payment.cents)}, ${payment.method === "check" ? paymentName("check", payment.reference) : payment.paidOn}.`,
				);
				if (!done) return;
				if (!again) return close();
				setVendor("");
				setChosen(undefined);
				setRequest(crypto.randomUUID());
			}}
		>
			<div key={request} className={split}>
				<label className="sm:col-span-2">
					Payee
					<select
						required
						className={input}
						value={vendorId}
						onChange={(event) => {
							setVendor(event.target.value);
							setChosen(undefined);
						}}
					>
						<option value="" disabled>
							Choose a vendor
						</option>
						{vendors.map((row) => (
							<option key={row.id} value={row.id}>
								{row.displayName}
							</option>
						))}
					</select>
				</label>
				{open.length > 0 && (
					<label className="sm:col-span-2">
						Pays
						<select
							className={input}
							value={bill?.id ?? "new"}
							onChange={(event) => setChosen(event.target.value)}
						>
							{open.map((row) => (
								<option key={row.id} value={row.id}>
									Bill {row.invoiceNumber} ·{" "}
									{formatAmount(row.cents - row.settled)} open
								</option>
							))}
							<option value="new">Something else, without a bill</option>
						</select>
					</label>
				)}
				<Amount
					key={bill?.id ?? "new"}
					value={bill ? bill.cents - bill.settled : null}
				/>
				<label>
					Paid on
					<input
						name="paidOn"
						required
						type="date"
						className={input}
						value={paidOn}
						onChange={(event) => setPaidOn(event.target.value)}
					/>
				</label>
				{/* What follows is filled in once the payee is known. */}
				<PaidWith key={`with/${vendorId}`} data={data} like={vendorId} />
				{!bill && (
					<div key={`for/${vendorId}`} className="contents">
						<label>
							Expense account
							<select
								required
								name="accountId"
								className={input}
								defaultValue={
									data.accounts.find(
										(row) => row.active && row.id === last?.accountId,
									)?.id ?? ""
								}
							>
								<option value="" disabled>
									Choose account
								</option>
								{data.accounts
									.filter((row) => row.active)
									.map((row) => (
										<option key={row.id} value={row.id}>
											{row.code} · {row.name}
										</option>
									))}
							</select>
						</label>
						<label className={active.length > 1 ? "" : "sr-only"}>
							Fund
							<select
								required
								name="fundId"
								className={input}
								defaultValue={fundId}
							>
								{active.map((row) => (
									<option key={row.id} value={row.id}>
										{row.name}
									</option>
								))}
							</select>
						</label>
						<label className="sm:col-span-2">
							Memo
							<input
								required
								name="description"
								className={input}
								maxLength={500}
								placeholder="What it was for"
								defaultValue={last?.description.replace(/\s+/g, " ") ?? ""}
							/>
						</label>
						<label className="sm:col-span-2">
							Receipt or invoice (optional)
							<input type="file" name="file" className={input} />
						</label>
					</div>
				)}
			</div>
			{alike && !refusal && (
				<label>
					<input key={alike.id} type="checkbox" name="another" required />{" "}
					Another payment, not {alike.invoiceNumber} of {alike.serviceDate} over{" "}
					{formatAmount(alike.cents)}
				</label>
			)}
			{refusal && (
				<p className="font-medium">
					{refusal}
					{data.access.draft &&
						" Enter it under “New bill or expense” instead, and record the payment once it is approved."}
				</p>
			)}
			{error && <p role="alert">{error}</p>}
			<p className={hint}>No money moves. This records what was paid.</p>
			<Actions>
				<button
					type="submit"
					value="next"
					className={button}
					disabled={!!refusal}
				>
					Save and next
				</button>
				<button type="submit" className={primary} disabled={!!refusal}>
					Save and close
				</button>
			</Actions>
		</form>
	);
}
