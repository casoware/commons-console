import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { DialogButton, DialogForm, SaidContext } from "#/components/dialog";
import { type Column, Listing } from "#/components/listing";
import { Filter, PageHeader, Toolbar } from "#/components/section";
import { DateSelector } from "#/components/ui/date-selector";
import { formatAmount, roundCents } from "../accounting/journal";
import { button, input } from "../accounting/style";
import { card, grid, link, type Screen, value } from "../billing/controls";
import {
	type Delivery,
	deliveryMethods,
	deliveryStates,
	reminderChoices,
	total,
} from "../billing/model";
import { Remind, remindedOn } from "../billing/remind";
import { RecordLink } from "../references/reference";
import type { Range } from "../reports/periods";
import { excludedText, HoldButton } from "./hold";
import { buckets, collectionAction, holds, lastReminder } from "./model";
import { getCollections, saveCollections } from "./payments.functions";
import { useAction, Working } from "./processor-view";
import { LateLines } from "./remove-charge";
import { LateRules } from "./rule-form";

const eventText = (kind: string) =>
	kind === "recurring" ? "Recurring invoice" : excludedText(kind);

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
				? `Excluded · ${excludedText(r.excluded)}`
				: r.escalate
					? "Escalation review due"
					: r.next
						? `Late charge on ${r.next.day}`
						: "",
		wide: true,
	},
	{
		title: "Reminded",
		hint: "When the last reminder went out",
		value: (r) => lastReminder(r.log)?.at.getTime() ?? 0,
		show: (r) => {
			const last = lastReminder(r.log);
			return last ? remindedOn(last) : "";
		},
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
	const [issued, setIssued] = useState<Range>();
	const [property, setProperty] = useState("");
	const [selected, setSelected] = useState<string[]>([]);
	const [method, setMethod] = useState<Delivery["method"]>();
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
	const filtered = data.list.filter(
		(r) =>
			(!property || property === r.propertyId) &&
			(!issued || (r.issued >= issued.from && r.issued <= issued.to)),
	);
	const first = data.list.map((r) => r.issued).sort()[0];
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
		<SaidContext value={message}>
			<fieldset disabled={busy} className="min-w-0 space-y-3">
				<Working busy={busy} message={message} />
				<PageHeader>
					{allowed && (
						<DialogButton label="Repeat an invoice" wide>
							<Repeat books={books} change={change} />
						</DialogButton>
					)}
				</PageHeader>
				<Toolbar label="Aging">
					<div
						className="flex items-center gap-2"
						title="What was open at the end of this day, by the day payments were received"
					>
						As of
						<DateSelector
							asOf
							value={{ from: asOf, to: asOf }}
							last={today}
							onChange={(range) => range && setAsOf(range.to)}
							today={today}
							fiscal={data.fiscal}
							first={first}
						/>
					</div>
					<div className="flex items-center gap-2">
						Issued
						<DateSelector
							label="Issued"
							any="At any time"
							value={issued}
							onChange={setIssued}
							today={today}
							fiscal={data.fiscal}
							first={first}
						/>
					</div>
					<Filter
						label="Property"
						value={property}
						onChange={setProperty}
						choices={[
							{ id: "", label: "All" },
							...books.homes.map((h) => ({
								id: h.propertyId,
								label: h.property,
							})),
						]}
					/>
					{send && due.length > 0 && (
						<button
							className={button}
							type="button"
							onClick={() => setSelected(chosen.length ? [] : due)}
						>
							{chosen.length
								? "Clear selection"
								: `Select ${due.length} overdue`}
						</button>
					)}
				</Toolbar>
				<p>
					Billed {formatAmount(billed)} · outstanding {formatAmount(open)} ·
					settled{" "}
					{billed
						? roundCents(BigInt(billed - open) * 10000n, BigInt(billed)) / 100
						: 0}
					%
				</p>
				<div className="flex flex-wrap gap-x-8 gap-y-2">
					{buckets.map((bucket) => (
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
					))}
				</div>
				{chosen.length > 0 && (
					<div className="sticky top-(--below-bar) z-10 flex flex-wrap items-center gap-2 border-l-4 border-primary bg-background px-3 py-1.5">
						<span className="mr-auto font-medium">
							{chosen.length} selected
						</span>
						<button
							type="button"
							className={button}
							onClick={() => setMethod("email")}
						>
							Email a reminder
						</button>
						<button
							type="button"
							className={button}
							onClick={() => setMethod("postal")}
						>
							Record paper reminders
						</button>
					</div>
				)}
				{method && (
					<Remind
						method={method}
						rows={filtered
							.filter((row) => chosen.includes(row.id))
							.map((row) => ({
								id: row.id,
								number: row.number,
								home: row.property,
								remaining: row.remaining,
								email: books.invoices.find((one) => one.id === row.id)?.snapshot
									.recipient.email,
								reminded: lastReminder(row.log),
							}))}
						today={today}
						close={() => setMethod(undefined)}
						done={() => setSelected([])}
					/>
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
									<p key={p.position}>
										{p.late && "Late charge "}
										{p.dueOn} · {p.bucket} · {formatAmount(p.remaining)}
									</p>
								))}
							<p>{reminderChoices[row.reminderMode]}</p>
							{row.excluded && <p>Excluded · {excludedText(row.excluded)}</p>}
							<LateLines
								lines={row.charges}
								standing={books.lateCharges}
								allowed={allowed}
							/>
							{row.spared && (
								<p>
									A late charge was removed. What was late then gets no other
									one.
								</p>
							)}
							{row.escalate && <p>Escalation review due</p>}
							{row.next && (
								<p>
									Late charge of {formatAmount(row.next.cents)} on{" "}
									{row.next.day}, if this stays open
								</p>
							)}
							{row.former && <p>Former owner · no late charges</p>}
							{allowed && (
								<p>
									<HoldButton
										id={row.id}
										number={row.number}
										held={!!row.excluded && row.excluded in holds}
									/>
								</p>
							)}
							<details>
								<summary>Exceptions and deliveries</summary>
								{row.log.map((e) => (
									<div
										key={e.id}
										className="flex flex-wrap items-baseline gap-x-2"
									>
										<p>
											{e.day} ·{" "}
											{e.kind === "reminder"
												? `Reminder · ${(deliveryMethods[e.reason as Delivery["method"]] ?? e.reason).toLowerCase()} · ${e.delivery ? deliveryStates[e.delivery] : "Not sent"}`
												: `${eventText(e.kind)} · ${e.reason}`}
											{e.invoice && (
												<>
													{" "}
													·{" "}
													<RecordLink className={link} id={e.invoice.id}>
														{e.invoice.number}
													</RecordLink>
												</>
											)}
										</p>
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
				{allowed && data.schedules.length > 0 && (
					<section className={card}>
						<h2 className="font-semibold">Recurring invoices</h2>
						{data.schedules.map((s) => (
							<p key={s.id} className="flex flex-wrap items-center gap-3">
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
					</section>
				)}
			</fieldset>
		</SaidContext>
	);
}
/** Issues a copy of an invoice again and again. */
function Repeat({
	books,
	change,
}: {
	books: Screen["books"];
	change: (input: unknown) => Promise<boolean>;
}) {
	return (
		<DialogForm
			label="Schedule invoices only"
			className={grid}
			save={(f) =>
				change({
					action: "repeat",
					id: value(f, "id"),
					next: value(f, "next"),
					through: value(f, "through"),
					dueDays: Number(value(f, "days")),
					frequency: value(f, "frequency"),
				})
			}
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
				<input className={input} type="number" name="days" min="0" required />
			</label>
		</DialogForm>
	);
}
