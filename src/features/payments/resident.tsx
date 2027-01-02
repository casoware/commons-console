import { useState } from "react";
import { confirmed } from "../account/confirm";
import { formatAmount, parseAmount } from "../accounting/journal";
import { button, input, primary } from "../accounting/style";
import type { getHomeBilling } from "../billing/billing.functions";
import { card, grid, localMoney, value } from "../billing/controls";
import {
	allocate,
	besides,
	inOrder,
	nextDebit,
	type Part as Open,
	type Order,
	owedNow,
	total,
} from "../billing/model";
import { checkoutSchema, type Method, methodLabel, quote } from "./model";
import {
	type getMethods,
	startCheckout,
	stopAutomatic,
} from "./payments.functions";

type Offers = NonNullable<Awaited<ReturnType<typeof getMethods>>["result"]>;
export type HomeBill = NonNullable<
	Awaited<ReturnType<typeof getHomeBilling>>["result"]
>["rows"][number];
type Part = Open & { key: string; bill: HomeBill };

/** What can still be paid beside a payment under way: installments, late charges. */
const payable = (bills: HomeBill[], order: Order, today: string): Part[] =>
	bills
		.flatMap((bill) =>
			besides<Open>(bill.parts, bill.processing, order, today)
				.filter((part) => part.remaining > 0)
				.map((part) => ({
					...part,
					key: `${bill.id}/${part.position}`,
					bill,
				})),
		)
		.sort((a, b) => a.dueOn.localeCompare(b.dueOn));
/** One payment for everything a home owes, one fund at a time. */
export function PayHome({
	property,
	bills,
	today,
	offers,
	reload,
}: {
	property: string;
	bills: HomeBill[];
	today: string;
	offers?: Offers | null;
	reload: () => Promise<unknown>;
}) {
	const funds = [...new Set(bills.map((bill) => bill.fund.id))];
	return funds.map((fundId) => {
		const own = bills.filter((bill) => bill.fund.id === fundId);
		const parts = payable(own, offers?.policy ?? { order: "oldest" }, today);
		if (!parts.length) return null;
		return (
			<PayFund
				key={fundId}
				title={funds.length > 1 ? `Pay · ${own[0].fund.name}` : "Pay"}
				property={property}
				parts={parts}
				today={today}
				offers={offers}
				reload={reload}
			/>
		);
	});
}

function PayFund({
	title,
	property,
	parts,
	today,
	offers,
	reload,
}: {
	title: string;
	property: string;
	parts: Part[];
	today: string;
	offers?: Offers | null;
	reload: () => Promise<unknown>;
}) {
	const [busy, setBusy] = useState(false);
	const [message, setMessage] = useState("");
	const [changed, setChanged] = useState<Record<string, boolean>>({});
	const [amount, setAmount] = useState<string>();
	const [automatic, setAutomatic] = useState(false);
	const usual = owedNow(parts, today);
	const settings = offers?.methods;
	const policy = offers?.policy;
	const chosen = parts.filter(
		(part) => changed[part.key] ?? usual.includes(part),
	);
	const full = total(chosen.map((part) => part.remaining));
	const cents = amount === undefined ? full : (parseAmount(amount) ?? 0);
	const spread = () => {
		if (!policy || cents <= 0 || cents > full) return null;
		try {
			return allocate(cents, chosen, policy, today).applied;
		} catch {
			return null;
		}
	};
	const applied = cents === full ? null : spread();
	const pays = (part: Part) =>
		applied
			? (applied.find(
					(one) =>
						one.invoiceId === part.invoiceId && one.position === part.position,
				)?.cents ?? 0)
			: part.remaining;
	const ready = cents > 0 && cents <= full && (cents === full || !!applied);
	const methods = (["us_bank_account", "card"] as Method[]).filter(
		(method) => settings?.[method],
	);
	const of = (list: Part[], { invoiceId }: Part) =>
		list.filter((one) => one.invoiceId === invoiceId);
	// An invoice whose next installment is in this payment and has later ones.
	const later = (part: Part) =>
		of(parts, part).filter(
			(one) => !one.late && one.position > part.position && one.dueOn > today,
		);
	const enrol =
		settings?.autopay && amount === undefined
			? chosen.find(
					(part) =>
						!part.late &&
						later(part).length &&
						!part.bill.processing &&
						nextDebit(of(parts, part), today)?.position === part.position &&
						nextDebit(of(parts, part), today)?.cents ===
							total(of(chosen, part).map((one) => one.remaining)) &&
						!offers?.existing.some((row) => row.invoiceId === part.invoiceId),
				)
			: undefined;
	// What is open on one invoice is paid in the order of the association.
	const tick = (part: Part, on: boolean) => {
		setAmount(undefined);
		setAutomatic(false);
		const own = inOrder(of(parts, part), policy ?? { order: "oldest" }, today);
		const at = own.indexOf(part);
		setChanged({
			...changed,
			...Object.fromEntries(
				(on ? own.slice(0, at + 1) : own.slice(at)).map((one) => [one.key, on]),
			),
		});
	};
	async function pay(method: Method, fields: FormData) {
		if (!settings) return;
		const price = quote(settings, method, cents, today);
		const shares = new Map<string, number>();
		for (const part of chosen)
			shares.set(
				part.invoiceId,
				(shares.get(part.invoiceId) ?? 0) + pays(part),
			);
		const parsed = checkoutSchema.safeParse({
			method,
			parts: [...shares].flatMap(([invoiceId, cents]) =>
				cents ? [{ invoiceId, cents }] : [],
			),
			gross: price.gross,
			revision: settings.revision,
			automatic:
				automatic && enrol
					? {
							invoiceId: enrol.invoiceId,
							terms: {
								limit: parseAmount(value(fields, "limit")),
								noticeDays: Number(value(fields, "days")),
								until: value(fields, "through"),
								confirmed: fields.has("consent"),
							},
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
			setMessage(response.error ?? "Check the balance before continuing.");
		} catch {
			setMessage("Check your balance and payment status before trying again.");
		} finally {
			setBusy(false);
			await reload();
		}
	}
	return (
		<form
			className={card}
			onSubmit={(event) => {
				event.preventDefault();
				const method = (
					event.nativeEvent as SubmitEvent
				).submitter?.getAttribute("value") as Method;
				if (methods.includes(method))
					void pay(method, new FormData(event.currentTarget));
			}}
		>
			<h3 className="text-base font-semibold">{title}</h3>
			<fieldset disabled={busy} className="min-w-0 space-y-3">
				<div className="divide-y border-y">
					{parts.map((part) => (
						<label
							key={part.key}
							className="flex items-baseline gap-2 py-1.5 tabular-nums"
						>
							<input
								type="checkbox"
								checked={chosen.includes(part)}
								onChange={(event) => tick(part, event.target.checked)}
							/>
							<span className="min-w-0 flex-1">
								{part.late ? "Late charge" : part.bill.what}{" "}
								<span className="text-muted-foreground">
									{part.bill.number} ·{" "}
									{!part.late && (part.dueOn < today ? "past due " : "due ")}
									{part.dueOn}
								</span>
							</span>
							<span className="text-right">
								{formatAmount(part.remaining)}
								{applied && chosen.includes(part) && (
									<span className="block text-muted-foreground">
										pays {formatAmount(pays(part))}
									</span>
								)}
							</span>
						</label>
					))}
					<p className="flex justify-between py-1.5 font-semibold tabular-nums">
						<span>Total</span>
						<span>{formatAmount(ready ? cents : full)}</span>
					</p>
				</div>
				{!!methods.length && settings && (
					<>
						{policy?.partial && !automatic && (
							<label className="block">
								Pay a different amount (USD)
								<input
									className={input}
									inputMode="decimal"
									value={amount ?? ""}
									placeholder={localMoney(full)}
									onChange={(event) =>
										setAmount(event.target.value || undefined)
									}
								/>
							</label>
						)}
						{enrol && (
							<label className="block">
								<input
									type="checkbox"
									checked={automatic}
									onChange={(event) => setAutomatic(event.target.checked)}
								/>{" "}
								Also pay the later installments of {enrol.bill.number}{" "}
								automatically
							</label>
						)}
						{automatic && enrol && (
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
										min={later(enrol)[0]?.dueOn}
										max={later(enrol).at(-1)?.dueOn}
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
						<label className="block font-medium">
							<input type="checkbox" required /> Confirm payment for {property}
						</label>
						<div className="flex flex-wrap gap-3">
							{methods.map((method) => {
								const price = quote(settings, method, cents, today);
								return (
									<div key={method} className="space-y-1">
										<button
											type="submit"
											value={method}
											className={primary}
											disabled={busy || !ready || (automatic && !!price.fee)}
										>
											Pay {formatAmount(price.gross)}
										</button>
										<p className="text-muted-foreground">
											{methodLabel[method]}
											{price.fee
												? ` · includes ${formatAmount(price.fee)} fee`
												: ""}
										</p>
									</div>
								);
							})}
						</div>
						<p className="text-muted-foreground">
							You continue at Stripe. A bank debit can take several business
							days to clear.
						</p>
					</>
				)}
			</fieldset>
			{message && <p role="status">{message}</p>}
		</form>
	);
}

/** An authorization for later installments, which its owner can end. */
export function Autopay({
	offers,
	invoiceId,
	reload,
}: {
	offers: Offers;
	invoiceId: string;
	reload: () => Promise<unknown>;
}) {
	const [busy, setBusy] = useState(false);
	const [message, setMessage] = useState("");
	const mandate = offers.existing.find((row) => row.invoiceId === invoiceId);
	if (!mandate) return null;
	return (
		<div>
			<p>
				{mandate.active ? "Autopay authorized" : "Authorization pending"} · up
				to {formatAmount(mandate.terms.limit)} per installment through{" "}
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
			{message && <p role="status">{message}</p>}
		</div>
	);
}
