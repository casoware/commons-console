import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { DialogButton, DialogForm, SaidContext } from "#/components/dialog";
import { PageHeader } from "#/components/section";
import { formatAmount } from "../accounting/journal";
import { button, input, primary } from "../accounting/style";
import {
	Account,
	amount,
	type Books,
	card,
	grid,
	localMoney,
	type Screen,
	value,
} from "../billing/controls";
import { type Config, methodLabel, paymentAction, summarize } from "./model";
import { getProcessor, saveProcessor } from "./payments.functions";

export function useAction() {
	const cache = useQueryClient();
	const [busy, setBusy] = useState(false);
	const [message, setMessage] = useState("");
	async function run(
		work: () => Promise<{ result: string | null; error: string | null }>,
	) {
		setBusy(true);
		setMessage("");
		try {
			const reply = await work();
			setMessage(reply.error ?? reply.result ?? "Saved.");
			await Promise.all(
				["billing", "receivables", "collections", "processor"].map((name) =>
					cache.invalidateQueries({ queryKey: [name] }),
				),
			);
			return !reply.error;
		} catch {
			setMessage("Check the required fields and refresh before trying again.");
			return false;
		} finally {
			setBusy(false);
		}
	}
	return { busy, run, message };
}

/** What the last change came to, above the page while it scrolls. */
export const Working = ({
	busy,
	message,
}: {
	busy: boolean;
	message: string;
}) => (
	<p
		role="status"
		className="sticky top-(--below-bar) z-10 block border-l-4 border-primary bg-background px-3 py-1.5 empty:hidden"
	>
		{busy ? "Working…" : message}
	</p>
);

function Recovery({
	books,
	kind,
	rule,
}: {
	books: Books;
	kind: string;
	rule: Config["cardRecovery"];
}) {
	const [enabled, setEnabled] = useState(!!rule);
	return (
		<div className={card}>
			<label>
				<input
					type="checkbox"
					name={kind}
					checked={enabled}
					onChange={(event) => setEnabled(event.target.checked)}
				/>{" "}
				Recover a permitted fee from the payer
			</label>
			{enabled && (
				<div className={grid}>
					<label>
						Authority covering every included method
						<input
							name={`${kind}authority`}
							className={input}
							required
							defaultValue={rule?.authority}
						/>
					</label>
					<label>
						Verified pricing reference
						<input
							name={`${kind}pricing`}
							className={input}
							required
							defaultValue={rule?.pricing}
						/>
					</label>
					<label>
						Verified through
						<input
							type="date"
							name={`${kind}through`}
							className={input}
							required
							defaultValue={rule?.through}
						/>
					</label>
					<label>
						Fixed cents
						<input
							type="number"
							name={`${kind}flat`}
							min="0"
							required
							className={input}
							defaultValue={rule?.flat}
						/>
					</label>
					<label>
						Basis points on invoice amount
						<input
							type="number"
							min="0"
							max="10000"
							name={`${kind}bps`}
							required
							className={input}
							defaultValue={rule?.bps}
						/>
					</label>
					<label>
						Maximum (USD)
						<input
							name={`${kind}cap`}
							inputMode="decimal"
							required
							className={input}
							defaultValue={(rule && localMoney(rule.cap)) || ""}
						/>
					</label>
					<Account books={books} name={`${kind}accountId`} />
				</div>
			)}
		</div>
	);
}
export function Processor({ books }: Screen) {
	const query = useQuery({
		queryKey: ["processor"],
		queryFn: () => getProcessor(),
		gcTime: 0,
		retry: false,
	});
	const { busy, message, run } = useAction();
	const data = query.data?.result;
	if (!data)
		return (
			<p role="status">
				{query.isPending
					? "Loading payments…"
					: "Processor history unavailable."}
			</p>
		);
	const config = data.settings;
	const change = (input: unknown) =>
		run(() => saveProcessor({ data: paymentAction.parse(input) }));
	const canSetup =
		books.access.approve && books.access.correct && books.access.post;
	return (
		<SaidContext value={message}>
			<fieldset disabled={busy} className="min-w-0 space-y-3">
				<Working busy={busy} message={message} />
				<PageHeader>
					{data.configured && canSetup && (
						<DialogButton label="Checkout and fee settings" wide>
							<DialogForm
								label="Save payment settings"
								save={(fields) => {
									function rule(name: string) {
										return fields.has(name)
											? {
													authority: value(fields, `${name}authority`),
													pricing: value(fields, `${name}pricing`),
													through: value(fields, `${name}through`),
													flat: Number(value(fields, `${name}flat`)),
													bps: Number(value(fields, `${name}bps`)),
													cap: amount(fields, `${name}cap`),
													accountId: value(fields, `${name}accountId`),
												}
											: null;
									}
									return change({
										action: "configure",
										revision: data.revision,
										settings: {
											card: fields.has("card"),
											us_bank_account: fields.has("us_bank_account"),
											autopay: value(fields, "autopay") || null,
											cardRecovery: rule("cardRecovery"),
											bankRecovery: rule("bankRecovery"),
										},
									});
								}}
							>
								<p>
									Enable methods after checking the merchant account. Leave
									recovery off unless the authority and pricing cover every
									included payment type.
								</p>
								<label>
									<input
										type="checkbox"
										name="card"
										defaultChecked={config?.card}
									/>{" "}
									{methodLabel.card}
								</label>
								<Recovery
									books={books}
									kind="cardRecovery"
									rule={config?.cardRecovery ?? null}
								/>
								<label>
									<input
										type="checkbox"
										name="us_bank_account"
										defaultChecked={config?.us_bank_account}
									/>{" "}
									ACH bank debit
								</label>
								<Recovery
									books={books}
									kind="bankRecovery"
									rule={config?.bankRecovery ?? null}
								/>
								<label className="block">
									Autopay authority reference · blank disables new
									authorizations
									<input
										name="autopay"
										className={input}
										defaultValue={config?.autopay ?? ""}
									/>
								</label>
								<p>
									Saving pauses existing automatic debits. Owners must authorize
									again. Processing jobs recheck your current permissions.
								</p>
							</DialogForm>
						</DialogButton>
					)}
				</PageHeader>
				<p>Stripe · {data.mode ?? "not connected"}</p>
				<h2 className="font-semibold">Payment attempts</h2>
				{!data.attempts.length && <p>No online payments recorded.</p>}
				{data.attempts.map((row) => {
					const parts = data.parts.filter((p) => p.attemptId === row.id);
					const totals = summarize(parts.map((p) => p.movement));
					return (
						<article className={card} key={row.id}>
							<h3 className="font-semibold">
								{books.invoices
									.filter((i) => row.covers.some((p) => p.invoiceId === i.id))
									.map((i) => i.displayNumber)
									.join(", ")}{" "}
								· {row.state} · {row.automatic ? "Automatic · " : ""}
								{methodLabel[row.method]}
							</h3>
							<p>
								{row.covers.length > 1 ? "Invoices" : "Invoice"}{" "}
								{formatAmount(row.amount)} · recovery{" "}
								{formatAmount(row.recovery)} · total{" "}
								{formatAmount(row.recovery + row.amount)}
							</p>
							<p>
								Confirmed gross {formatAmount(totals.gross)} · actual fees{" "}
								{formatAmount(totals.fee)} · net {formatAmount(totals.net)}
							</p>
							{row.adjustment && (
								<section className={card}>
									<h4 className="font-semibold">
										Allocation required ·{" "}
										{row.adjustment.movement.amount < 0
											? "Refund or withdrawal"
											: "Reinstatement"}{" "}
										· {formatAmount(Math.abs(row.adjustment.movement.amount))}
									</h4>
									<p>
										{row.adjustment.movement.type} ·{" "}
										{row.adjustment.movement.id}
									</p>
									<p>
										Previously retained · invoice{" "}
										{formatAmount(row.adjustment.principal)} · payer fee{" "}
										{formatAmount(row.adjustment.recovery)}
									</p>
									{canSetup ? (
										<DialogButton label="Record split" wide>
											<DialogForm
												label="Record split"
												className={grid}
												save={(f) =>
													change({
														action: "split",
														id: row.id,
														movement: row.adjustment?.movement.id,
														revision: row.revision,
														invoiceCents: Number(value(f, "invoice")),
														feeCents: Number(value(f, "fee")),
														reason: value(f, "reason"),
														confirmed: f.has("confirmed"),
													})
												}
											>
												<label>
													Invoice portion in cents
													<input
														name="invoice"
														className={input}
														type="number"
														required
														min={0}
														max={Math.abs(row.adjustment.movement.amount)}
													/>
												</label>
												<label>
													Payer fee portion in cents
													<input
														name="fee"
														className={input}
														type="number"
														required
														min={0}
														max={Math.abs(row.adjustment.movement.amount)}
													/>
												</label>
												<label>
													Evidence or reason
													<input
														name="reason"
														className={input}
														required
														maxLength={200}
													/>
												</label>
												<label>
													<input type="checkbox" required name="confirmed" /> I
													verified this split against the processor record. This
													records an existing adjustment.
												</label>
											</DialogForm>
										</DialogButton>
									) : (
										<p>Requires posting, correction and approval rights.</p>
									)}
								</section>
							)}
							<details>
								<summary className="cursor-pointer">History and payout</summary>
								<p>
									{row.createdAt.toLocaleString()} ·{" "}
									{row.charge ?? "Awaiting confirmation"}
								</p>
								{parts.map((p) => (
									<p key={p.id}>
										{p.movement.type} · {p.id} · {formatAmount(p.movement.net)}{" "}
										·{" "}
										{p.review && (
											<span>
												Reviewed · invoice {formatAmount(p.review.invoiceCents)}{" "}
												· fee {formatAmount(p.review.feeCents)} ·{" "}
												{p.review.reason} ·{" "}
											</span>
										)}
										{data.payouts.find((v) => v.id === p.payoutId)?.remoteId ??
											"Clearing"}
									</p>
								))}
								{data.events
									.filter((e) => e.attemptId === row.id)
									.map((e) => (
										<p key={e.id}>
											{e.kind} · {e.createdAt.toLocaleString()}
										</p>
									))}
							</details>
							{books.access.post && (
								<button
									type="button"
									className={button}
									onClick={() => change({ action: "recheck", id: row.id })}
								>
									Refresh payment status
								</button>
							)}
						</article>
					);
				})}
				<h2 className="font-semibold">Payouts</h2>
				{data.payouts.map((row) => {
					const net = summarize(row.parts).net;
					const missing = row.parts.filter(
						(p) => !data.parts.some((m) => m.id === p.id),
					);
					return (
						<article key={row.id} className={card}>
							<h3>
								{row.arrival} · {row.remoteId} · {row.state} ·{" "}
								{formatAmount(row.amount)}
							</h3>
							<p>
								Components {formatAmount(net)} · difference{" "}
								{formatAmount(row.amount - net)} · {missing.length} unlinked
							</p>
							{row.parts.map((part) => (
								<p key={part.id}>
									{part.type} · {part.id} · {formatAmount(part.net)}
								</p>
							))}
							{row.entryId ? (
								<p>Matched · {row.entryId}</p>
							) : (
								books.access.post && (
									<>
										<button
											type="button"
											className={button}
											onClick={() => change({ action: "review", id: row.id })}
										>
											Refresh payout
										</button>
										{row.state === "paid" &&
											!missing.length &&
											net === row.amount && (
												<DialogButton
													label="Post and match payout"
													className={primary}
												>
													<DialogForm
														label="Post and match payout"
														save={(f) =>
															change({
																action: "match",
																payoutId: row.id,
																bankLineId: value(f, "line"),
															})
														}
													>
														<label>
															Matching bank deposit
															<select name="line" required className={input}>
																<option value="">Select deposit</option>
																{data.bank
																	.filter(
																		(b) =>
																			b.cents === row.amount &&
																			!data.payouts.some(
																				(p) => p.bankLineId === b.id,
																			),
																	)
																	.map((line) => (
																		<option key={line.id} value={line.id}>
																			{line.occurredOn} · {line.description} ·{" "}
																			{formatAmount(line.cents)}
																		</option>
																	))}
															</select>
														</label>
													</DialogForm>
												</DialogButton>
											)}
									</>
								)
							)}
						</article>
					);
				})}
				<details>
					<summary>Recent verified events</summary>
					{data.events.map((e) => (
						<p key={e.id}>
							{e.createdAt.toLocaleString()} · {e.kind} ·{" "}
							{e.processedAt ? "Reviewed" : "Pending review"}
						</p>
					))}
				</details>
			</fieldset>
		</SaidContext>
	);
}
