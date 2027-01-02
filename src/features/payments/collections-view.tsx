import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { type Column, Listing } from "#/components/listing";
import { HeldNotice } from "#/features/outbound/limited";
import { formatAmount, roundCents } from "../accounting/journal";
import { button, input, primary } from "../accounting/style";
import { card, grid, link, type Screen, value } from "../billing/controls";
import {
	type Delivery,
	deliveryMethods,
	deliveryStates,
	reminderChoices,
	total,
} from "../billing/model";
import { RecordLink } from "../references/reference";
import { collectionAction, type Hold, holds } from "./model";
import { getCollections, saveCollections } from "./payments.functions";
import { useAction } from "./processor-view";
import { LateCharge } from "./remove-charge";
import { LateRules } from "./rule-form";

const eventText = (kind: string) =>
	kind === "penalty"
		? "Late charge"
		: kind === "recurring"
			? "Recurring invoice"
			: kind === "removal"
				? "Late charge removed"
				: excludedText(kind);

type Receivable = NonNullable<
	Awaited<ReturnType<typeof getCollections>>["result"]
>["list"][number];
const excludedText = (why: string) => holds[why as Hold] ?? why;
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
				? `Excluded · ${excludedText(r.excluded)}`
				: r.escalate
					? "Escalation review due"
					: r.next
						? `Late charge on ${r.next.day}`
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
	const { today } = books.access;
	const [asOf, setAsOf] = useState(today);
	const query = useQuery({
		queryKey: ["collections", asOf],
		queryFn: () => getCollections({ data: asOf }),
		gcTime: 0,
		retry: false,
		placeholderData: (previous) => previous,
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
	const change = (input: unknown) =>
		run(() => saveCollections({ data: collectionAction.parse(input) }));
	// A day that is over can be looked at. What to do counts from today.
	const present = data.day === today;
	const allowed = present && books.access.correct && books.access.approve;
	const send = present && books.access.send;
	const charges = new Map(books.lateCharges.map((row) => [row.id, row]));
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
			<h2 className="font-semibold">Aging by installment</h2>
			<div className={grid}>
				<label>
					As of
					<input
						className={input}
						type="date"
						required
						max={today}
						value={asOf}
						title="What was open at the end of this day, by the day payments were received"
						onChange={(e) => e.target.value && setAsOf(e.target.value)}
					/>
				</label>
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
			{send && (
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
					send && due.length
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
						{row.excluded && <p>Excluded · {excludedText(row.excluded)}</p>}
						{books.lateCharges
							.filter((charge) => charge.id === row.id)
							.map((charge) => (
								<LateCharge key={charge.id} charge={charge} allowed={allowed} />
							))}
						{row.spared && (
							<p>
								A late charge was removed. What was late then gets no other one.
							</p>
						)}
						{row.escalate && <p>Escalation review due</p>}
						{row.next && (
							<p>
								Late charge of {formatAmount(row.next.cents)} on {row.next.day},
								if this stays open
							</p>
						)}
						{row.former && <p>Former owner · no late charges</p>}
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
										<select
											className={input}
											name="kind"
											title="The first three also stop reminders. A late charge that was issued stays until it is removed."
										>
											{Object.entries(holds).map(([id, label]) => (
												<option key={id} value={id}>
													{label}
												</option>
											))}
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
								<div
									key={e.id}
									className="flex flex-wrap items-baseline gap-x-2"
								>
									<p>
										{e.day} ·{" "}
										{e.kind === "reminder"
											? `Reminder · ${(deliveryMethods[e.reason as Delivery["method"]] ?? e.reason).toLowerCase()} · ${e.delivery ? deliveryStates[e.delivery] : "Not sent"}`
											: `${eventText(e.kind)}${e.automatic ? " by the rule" : ""} · ${e.reason}`}
										{e.charge && (
											<>
												{" "}
												·{" "}
												<RecordLink className={link} id={e.charge.id}>
													{e.charge.number}
												</RecordLink>
											</>
										)}
										{e.removed &&
											` · removed on ${e.removed.day} · ${e.removed.reason}`}
									</p>
									{[charges.get(e.charge?.id ?? "")].map(
										(charge) =>
											charge && (
												<LateCharge
													key={charge.id}
													charge={charge}
													allowed={allowed}
												/>
											),
									)}
								</div>
							))}
							{books.deliveries
								.filter((d) => d.invoiceId === row.id)
								.map((d) => (
									<p key={d.id}>
										{d.sentOn ?? d.recordedOn} · {deliveryMethods[d.method]} ·{" "}
										{deliveryStates[d.state]}
									</p>
								))}
						</details>
					</article>
				)}
			/>
			<LateRules books={books} data={data} allowed={allowed} />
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
