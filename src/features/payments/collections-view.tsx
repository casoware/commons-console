import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { type Column, Listing } from "#/components/listing";
import { HeldNotice } from "#/features/outbound/limited";
import { formatAmount, roundCents } from "../accounting/journal";
import { button, input, primary } from "../accounting/style";
import { amount, card, grid, type Screen, value } from "../billing/controls";
import {
	chargeKinds,
	type Delivery,
	deliveryMethods,
	deliveryStates,
	reminderChoices,
	total,
} from "../billing/model";
import { collectionAction } from "./model";
import { getCollections, saveCollections } from "./payments.functions";
import { useAction } from "./processor-view";

type Receivable = NonNullable<
	Awaited<ReturnType<typeof getCollections>>["result"]
>["list"][number];
const receivableId = (row: Receivable) => row.id;
const nextDue = (row: Receivable) => row.parts.find((p) => p.remaining);
const columns: Column<Receivable>[] = [
	{ title: "Number", value: (r) => r.number, opens: true },
	{ title: "Home", value: (r) => r.property ?? "" },
	{ title: "Due", value: (r) => nextDue(r)?.dueOn ?? "", wide: true },
	{
		title: "Age",
		value: (r) => r.age,
		show: (r) => nextDue(r)?.bucket ?? "",
		wide: true,
	},
	{
		title: "Follow-up",
		value: (r) =>
			r.excluded
				? `Excluded · ${r.excluded}`
				: r.escalate
					? "Escalation review due"
					: r.fee > 0
						? "Late charge proposed"
						: "",
		wide: true,
	},
	{
		title: "Open",
		value: (r) => r.remaining,
		show: (r) => formatAmount(r.remaining),
		amount: true,
	},
];
export function Collections({ books }: Screen) {
	const query = useQuery({
		queryKey: ["collections"],
		queryFn: () => getCollections(),
		gcTime: 0,
		retry: false,
	});
	const { busy, message, run } = useAction();
	const [from, setFrom] = useState(""),
		[to, setTo] = useState(""),
		[property, setProperty] = useState("");
	const [selected, setSelected] = useState<string[]>([]);
	const data = query.data?.result;
	if (!data)
		return (
			<p role="status">
				{query.isPending ? "Loading aging…" : "Aging unavailable."}
			</p>
		);
	const scopeName = (scope: string) =>
		scope === "association"
			? "Association default"
			: (chargeKinds[scope as keyof typeof chargeKinds] ??
				data.list.find((i) => i.id === scope)?.number ??
				"An earlier invoice");
	const change = (input: unknown) =>
		run(() => saveCollections({ data: collectionAction.parse(input) }));
	const allowed = books.access.correct && books.access.approve;
	const filtered = data.list.filter(
		(r) =>
			(!property || property === r.propertyId) &&
			(!from || r.issued >= from) &&
			(!to || r.issued <= to),
	);
	const billed = total(filtered.map((r) => r.total));
	const open = total(filtered.map((r) => r.remaining));
	const due = filtered
		.filter(
			(r) =>
				r.remaining && r.age > 0 && !r.excluded && r.reminderMode !== "none",
		)
		.map((r) => r.id);
	const chosen = due.filter((id) => selected.includes(id));
	return (
		<fieldset disabled={busy} className="min-w-0 space-y-3">
			<p
				className="sticky top-(--below-bar) bg-background empty:hidden"
				role="status"
			>
				{busy ? "Working…" : message}
			</p>
			<h2 className="font-semibold">
				Aging by installment · {books.access.today}
			</h2>
			<div className={grid}>
				<label>
					Issued from
					<input
						className={input}
						type="date"
						value={from}
						onChange={(e) => setFrom(e.target.value)}
					/>
				</label>
				<label>
					Issued through
					<input
						className={input}
						type="date"
						value={to}
						onChange={(e) => setTo(e.target.value)}
					/>
				</label>
				<label>
					Property
					<select
						className={input}
						value={property}
						onChange={(e) => setProperty(e.target.value)}
					>
						<option value="">All</option>
						{books.homes.map((h) => (
							<option key={h.propertyId} value={h.propertyId}>
								{h.property}
							</option>
						))}
					</select>
				</label>
			</div>
			<p>
				Billed {formatAmount(billed)} · outstanding {formatAmount(open)} ·
				settled{" "}
				{billed
					? roundCents(BigInt(billed - open) * 10000n, BigInt(billed)) / 100
					: 0}
				%
			</p>
			<div className="flex flex-wrap gap-x-8 gap-y-2">
				{["Current", "1–29", "30–59", "60–89", "90–119", "120+"].map(
					(bucket) => (
						<p key={bucket} className="tabular-nums">
							<span className="text-muted-foreground">{bucket}</span>{" "}
							{formatAmount(
								total(
									filtered.flatMap((r) =>
										r.parts
											.filter((p) => p.bucket === bucket)
											.map((p) => p.remaining),
									),
								),
							)}
						</p>
					),
				)}
			</div>
			{books.access.send && (
				<div className="flex flex-wrap items-end gap-3">
					<button
						className={button}
						type="button"
						onClick={() => setSelected(chosen.length ? [] : due)}
					>
						{chosen.length
							? "Clear selection"
							: "Select eligible overdue invoices"}
					</button>
					<p className="py-2">{chosen.length} selected</p>
					<HeldNotice
						separate
						addresses={books.invoices.flatMap((row) =>
							chosen.includes(row.id)
								? (row.snapshot.recipient.email ?? [])
								: [],
						)}
					/>
					<button
						type="button"
						className={button}
						disabled={!chosen.length}
						onClick={() =>
							change({ action: "follow", ids: chosen, method: "email" })
						}
					>
						Email selected
					</button>
					<form
						className="flex flex-wrap items-end gap-3"
						onSubmit={(event) => {
							event.preventDefault();
							void change({
								action: "follow",
								ids: chosen,
								method: "postal",
								sentOn: value(new FormData(event.currentTarget), "date"),
							});
						}}
					>
						<label>
							Actual mailing date
							<input
								name="date"
								type="date"
								required
								className={input}
								max={books.access.today}
							/>
						</label>
						<button className={button} type="submit" disabled={!chosen.length}>
							Record selected paper deliveries
						</button>
					</form>
				</div>
			)}
			<Listing
				local
				label="Receivables"
				rows={filtered}
				columns={columns}
				id={receivableId}
				empty="No invoices in this range."
				pick={
					books.access.send && due.length
						? {
								ids: chosen,
								change: setSelected,
								can: (row) => due.includes(row.id),
								name: (row) => row.number,
							}
						: undefined
				}
				detail={(row) => (
					<article className={card} key={row.id}>
						<h3 className="font-semibold">
							{row.number} · {row.property} · {formatAmount(row.remaining)}
						</h3>
						{row.parts
							.filter((p) => p.remaining)
							.map((p) => (
								<p key={p.dueOn}>
									{p.dueOn} · {p.bucket} · {formatAmount(p.remaining)}
								</p>
							))}
						<p>{reminderChoices[row.reminderMode]}</p>
						{row.excluded && <p>Excluded · {row.excluded}</p>}
						{row.escalate && <p>Escalation review due</p>}
						{row.fee > 0 && (
							<p>
								Proposed late charge {formatAmount(row.fee)} ·{" "}
								{row.selected?.rule?.authority}{" "}
								{allowed && books.access.post && (
									<button
										className={button}
										type="button"
										onClick={() =>
											change({
												action: "assess",
												id: row.id,
												preview: row.preview,
											})
										}
									>
										Approve and issue
									</button>
								)}
							</p>
						)}
						<details>
							<summary>Exceptions and deliveries</summary>
							{allowed && (
								<form
									className={grid}
									onSubmit={(event) => {
										event.preventDefault();
										const fields = new FormData(event.currentTarget);
										void change({
											action: "hold",
											id: row.id,
											kind: value(fields, "kind"),
											reason: value(fields, "reason"),
										});
									}}
								>
									<label>
										Exception
										<select className={input} name="kind">
											<option value="waiver">Waiver</option>
											<option value="plan">Payment plan</option>
											<option value="dispute">Dispute</option>
											<option value="release">Release exception</option>
										</select>
									</label>
									<label>
										Reason or agreement
										<input className={input} name="reason" required />
									</label>
									<button type="submit" className={button}>
										Record exception
									</button>
								</form>
							)}
							{row.log.map((e) => (
								<p key={e.id}>
									{e.day} ·{" "}
									{e.kind === "reminder"
										? `reminder · ${(deliveryMethods[e.reason as Delivery["method"]] ?? e.reason).toLowerCase()} · ${e.delivery ? deliveryStates[e.delivery] : "Not sent"}`
										: `${e.kind} · ${e.reason}`}
								</p>
							))}
							{books.deliveries
								.filter((d) => d.invoiceId === row.id)
								.map((d) => (
									<p key={d.id}>
										{d.sentOn ?? d.createdAt.toISOString().slice(0, 10)} ·{" "}
										{deliveryMethods[d.method]} · {deliveryStates[d.state]}
									</p>
								))}
						</details>
					</article>
				)}
			/>
			{allowed && (
				<details className={card}>
					<summary className="cursor-pointer">
						Collection policy and exceptions
					</summary>
					<form
						className={grid}
						onSubmit={(event) => {
							event.preventDefault();
							const f = new FormData(event.currentTarget);
							const n = (key: string) =>
								value(f, key) ? Number(value(f, key)) : null;
							const money = (key: string) =>
								value(f, key) ? amount(f, key) : null;
							void change({
								action: "rule",
								scope: value(f, "scope"),
								reason: value(f, "reason"),
								rule: f.has("disable")
									? null
									: {
											authority: value(f, "authority"),
											dueDays: n("due"),
											grace: n("grace"),
											flat: money("flat"),
											bps: n("bps"),
											base: value(f, "base"),
											repeatDays: n("repeat"),
											cap: money("cap"),
											accountId: value(f, "account") || null,
											reminder: n("reminder"),
											escalate: n("escalate"),
										},
							});
						}}
					>
						<label>
							Apply to
							<select name="scope" className={input}>
								<option value="association">Association default</option>
								{Object.entries(chargeKinds)
									.filter(([k]) => !["discount", "credit"].includes(k))
									.map(([k, label]) => (
										<option key={k} value={k}>
											{label}
										</option>
									))}
								{data.list.map((row) => (
									<option key={row.id} value={row.id}>
										{row.number} · {row.property}
									</option>
								))}
							</select>
						</label>
						<label>
							Reason
							<input className={input} name="reason" required />
						</label>
						<label>
							Authority reference
							<input className={input} name="authority" />
						</label>
						<label>
							<input type="checkbox" name="disable" /> Disable collection rules
							for this scope
						</label>
						<p className="sm:col-span-2">
							Invoice exceptions take priority over charge type and association
							rules. Use one fee and a maximum. Blank fee fields leave penalties
							off. Aging, reminders and late charges count from the due date on
							the invoice. Grace days are added to that date for late charges.
						</p>
						{Object.entries({
							due: "Days until a late charge invoice is due",
							grace: "Grace days",
							bps: "Rate in basis points",
							repeat: "Repeat charge after days",
							reminder: "Email reminder interval in days",
							escalate: "Escalate after days",
						}).map(([name, label]) => (
							<label key={name}>
								{label}
								<input className={input} type="number" min="0" name={name} />
							</label>
						))}
						<label>
							Flat fee (USD)
							<input name="flat" className={input} inputMode="decimal" />
						</label>
						<label>
							Maximum per invoice (USD)
							<input name="cap" className={input} inputMode="decimal" />
						</label>
						<label>
							Calculation base
							<select className={input} name="base">
								<option value="outstanding">Past due outstanding</option>
								<option value="original">Original overdue installments</option>
							</select>
						</label>
						<label>
							Penalty income
							<select className={input} name="account">
								<option value="">None</option>
								{books.accounts
									.filter((a) => a.active && a.kind === "income")
									.map((a) => (
										<option key={a.id} value={a.id}>
											{a.code} · {a.name}
										</option>
									))}
							</select>
						</label>
						<button type="submit" className={primary}>
							Save rule
						</button>
					</form>
					{data.allRules.map((rule) => (
						<p key={rule.revision}>
							Revision {rule.revision} · {scopeName(rule.scope)} · {rule.reason}{" "}
							·{" "}
							{rule.rule
								? `${rule.rule.authority} · ${rule.rule.grace} grace days · ${rule.rule.flat ? formatAmount(rule.rule.flat) : rule.rule.bps ? `${rule.rule.bps} bp` : "No fees"}`
								: "Disabled"}
						</p>
					))}
				</details>
			)}
			{allowed && (
				<details className={card}>
					<summary className="cursor-pointer">Recurring invoices</summary>
					<form
						className={grid}
						onSubmit={(event) => {
							event.preventDefault();
							const f = new FormData(event.currentTarget);
							void change({
								action: "repeat",
								id: value(f, "id"),
								next: value(f, "next"),
								through: value(f, "through"),
								dueDays: Number(value(f, "days")),
								frequency: value(f, "frequency"),
							});
						}}
					>
						<label>
							Copy issued invoice
							<select required className={input} name="id">
								<option value="">Select individual invoice</option>
								{books.invoices
									.filter(
										(i) =>
											i.entryId &&
											!i.voidEntryId &&
											!i.runId &&
											!i.items.some((v) => v.kind === "penalty"),
									)
									.map((i) => (
										<option key={i.id} value={i.id}>
											{i.displayNumber} · {formatAmount(i.totalCents)}
										</option>
									))}
							</select>
						</label>
						<label>
							Recurrence
							<select name="frequency" className={input}>
								<option value="monthly">Monthly</option>
								<option value="quarterly">Quarterly</option>
								<option value="annually">Annually</option>
							</select>
						</label>
						<label>
							Next issue
							<input className={input} type="date" name="next" required />
						</label>
						<label>
							End date
							<input className={input} type="date" name="through" required />
						</label>
						<label>
							Days until due
							<input
								className={input}
								type="number"
								name="days"
								min="0"
								required
							/>
						</label>
						<button className={primary} type="submit">
							Schedule invoices only
						</button>
					</form>
					{data.schedules.map((s) => (
						<p key={s.id}>
							{data.list.find((i) => i.id === s.invoiceId)?.number} ·{" "}
							{s.frequency} · {s.stoppedAt ? "Stopped" : s.next}{" "}
							{!s.stoppedAt && (
								<button
									type="button"
									className={button}
									onClick={() => change({ action: "stop", id: s.id })}
								>
									Stop recurrence
								</button>
							)}
						</p>
					))}
				</details>
			)}
		</fieldset>
	);
}
