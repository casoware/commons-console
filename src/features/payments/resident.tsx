import { useState } from "react";
import { confirmed } from "../account/confirm";
import { formatAmount, parseAmount } from "../accounting/journal";
import { button, input, primary } from "../accounting/style";
import { grid, localMoney, value } from "../billing/controls";
import { checkoutSchema, type Method, methodLabel, quote } from "./model";
import {
	type getMethods,
	startCheckout,
	stopAutomatic,
} from "./payments.functions";

type Offers = NonNullable<Awaited<ReturnType<typeof getMethods>>["result"]>;
export function OnlinePayment({
	id,
	property,
	remaining,
	parts,
	offers,
	reload,
}: {
	id: string;
	property: string;
	remaining: number;
	parts: { dueOn: string; remaining: number }[];
	offers: Offers;
	reload: () => Promise<unknown>;
}) {
	const [busy, setBusy] = useState(false);
	const [message, setMessage] = useState("");
	const [amount, setAmount] = useState("");
	const [automatic, setAutomatic] = useState(false);
	const pending = offers.rows.find((r) => r.id === id);
	const settings = offers.methods;
	const mandate = offers.existing.find((m) => m.invoiceId === id);
	if (!pending) return null;
	const payable = Math.max(0, remaining - pending.pending);
	const methods = (["us_bank_account", "card"] as Method[]).filter(
		(m) => settings?.[m],
	);
	const cents = parseAmount(amount || localMoney(payable)) ?? 0;
	const first = parts.find((p) => p.remaining);
	const future = parts.filter(
		(p) => p.remaining && p.dueOn > pending.today && p !== first,
	);
	const canEnroll = !!(
		future.length &&
		settings?.autopay &&
		!mandate &&
		!pending.pending &&
		first
	);
	return (
		<div className="space-y-2">
			{!!pending.pending && (
				<p>
					Processing {formatAmount(pending.pending)} · {formatAmount(payable)}{" "}
					available to pay
				</p>
			)}
			{mandate && (
				<div>
					<p>
						{mandate.active ? "Autopay authorized" : "Authorization pending"} ·
						up to {formatAmount(mandate.terms.limit)} per installment through{" "}
						{mandate.terms.until}
					</p>
					<button
						className={button}
						disabled={busy}
						type="button"
						onClick={async () => {
							setBusy(true);
							try {
								const response = await stopAutomatic({ data: mandate.id });
								setMessage(response.error ?? "Cancelled.");
								await reload();
							} catch {
								setMessage("Check the authorization before trying again.");
							} finally {
								setBusy(false);
							}
						}}
					>
						Cancel autopay
					</button>
				</div>
			)}
			{settings && !!methods.length && payable > 0 && (
				<details>
					<summary className="cursor-pointer font-medium">
						Pay online · {formatAmount(payable)}
					</summary>
					<form
						className="space-y-3 py-2"
						onSubmit={async (event) => {
							event.preventDefault();
							const data = new FormData(event.currentTarget);
							const method = (
								event.nativeEvent as SubmitEvent
							).submitter?.getAttribute("value") as Method;
							if (!methods.includes(method)) return;
							const price = quote(settings, method, cents, pending.today);
							const parsed = checkoutSchema.safeParse({
								method,
								amount: cents,
								gross: price.gross,
								revision: settings.revision,
								invoiceId: id,
								terms: automatic
									? {
											limit: parseAmount(value(data, "limit")),
											noticeDays: Number(value(data, "days")),
											until: value(data, "through"),
											confirmed: data.has("consent"),
										}
									: undefined,
							});
							if (!parsed.success) {
								setMessage("Check the amount and payment terms.");
								return;
							}
							setBusy(true);
							try {
								const response = await confirmed(() =>
									startCheckout({ data: parsed.data }),
								);
								if (response.result) {
									window.location.assign(response.result);
									return;
								}
								setMessage(
									response.error ?? "Check the balance before continuing.",
								);
							} catch {
								setMessage(
									"Check your balance and payment status before trying again.",
								);
							} finally {
								setBusy(false);
								await reload();
							}
						}}
					>
						<label>
							Invoice payment (USD)
							<input
								className={input}
								inputMode="decimal"
								value={amount}
								disabled={automatic}
								placeholder={localMoney(payable)}
								onChange={(e) => setAmount(e.target.value)}
							/>
						</label>
						{canEnroll && first && (
							<label className="block">
								<input
									type="checkbox"
									checked={automatic}
									onChange={(event) => {
										setAutomatic(event.target.checked);
										setAmount(
											event.target.checked ? localMoney(first.remaining) : "",
										);
									}}
								/>{" "}
								Pay the first installment now and authorize future installments
							</label>
						)}
						{automatic && (
							<div className={grid}>
								<label>
									Maximum per debit (USD)
									<input
										name="limit"
										required
										className={input}
										inputMode="decimal"
									/>
								</label>
								<label>
									End date
									<input
										type="date"
										name="through"
										required
										className={input}
										min={future[0]?.dueOn}
										max={future.at(-1)?.dueOn}
									/>
								</label>
								<label>
									Days of advance email notice
									<input
										type="number"
										name="days"
										required
										min="1"
										className={input}
									/>
								</label>
								<label>
									<input name="consent" type="checkbox" required /> I authorize
									Stripe to save my selected method and debit the remaining
									installments on their listed due dates within these limits,
									after advance email notice. I can cancel here before the due
									date.
								</label>
							</div>
						)}
						<p>
							Stripe confirms method and wallet availability. Bank debits can
							take several business days to clear.
						</p>
						<label className="block font-medium">
							<input type="checkbox" required /> Confirm payment for {property}
						</label>
						{methods.map((method) => {
							const price = quote(settings, method, cents, pending.today);
							return (
								<div key={method} className="space-y-1">
									<p>
										{methodLabel[method]} · {formatAmount(cents)} +{" "}
										{formatAmount(price.fee)} fee
									</p>
									<button
										type="submit"
										value={method}
										className={primary}
										disabled={
											busy ||
											!cents ||
											cents > payable ||
											(automatic && !!price.fee)
										}
									>
										Continue to Stripe · {formatAmount(price.gross)}
									</button>
								</div>
							);
						})}
					</form>
				</details>
			)}
			{message && <p role="status">{message}</p>}
		</div>
	);
}
