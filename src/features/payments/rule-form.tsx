import { useState } from "react";
import { formatAmount } from "../accounting/journal";
import { FormDialog, text } from "../accounting/parts";
import { button, input } from "../accounting/style";
import {
	amount,
	type Books,
	card,
	grid,
	localMoney,
	useRereadMoney,
} from "../billing/controls";
import { chargeKinds } from "../billing/model";
import { collectionAction, type Rule } from "./model";
import { type getCollections, saveCollections } from "./payments.functions";

type Data = NonNullable<Awaited<ReturnType<typeof getCollections>>["result"]>;
const repeats = (rule: Rule) =>
	rule.monthly ? "month" : rule.repeatDays ? "days" : "";
const days = (n: number) => (n === 1 ? "1 day" : `${n} days`);

/** What a rule does, in words. */
function summary(rule: Rule | null) {
	if (!rule) return "Off";
	const fee = rule.flat
		? formatAmount(rule.flat)
		: rule.bps
			? `${rule.bps / 100}% of ${rule.base === "original" ? "the installment" : "what is open"}`
			: "";
	return [
		fee ? `Late charge of ${fee} after ${days(rule.grace)}` : "No late charges",
		fee && rule.monthly && "again each month",
		fee && rule.repeatDays && `again every ${days(rule.repeatDays)}`,
		fee && rule.cap && `at most ${formatAmount(rule.cap)} an invoice`,
		fee && `from ${rule.from}`,
		fee && rule.imported && "also on imported balances",
		rule.reminder && `reminder every ${days(rule.reminder)}`,
		rule.escalate !== null && `escalation after ${days(rule.escalate)}`,
		rule.note,
	]
		.filter(Boolean)
		.join(" · ");
}

/** The rules in force, which the application applies by itself. */
export function LateRules({
	books,
	data,
	allowed,
}: {
	books: Books;
	data: Data;
	allowed: boolean;
}) {
	const [scope, setScope] = useState<string>();
	const name = (id: string) =>
		id === "association"
			? "All invoices"
			: (chargeKinds[id as keyof typeof chargeKinds] ??
				data.list.find((row) => row.id === id)?.number ??
				"An earlier invoice");
	// The newest rule of each scope comes first.
	const current = data.allRules.filter(
		(rule, index, all) =>
			all.findIndex((other) => other.scope === rule.scope) === index,
	);
	const earlier = data.allRules.filter((rule) => !current.includes(rule));
	return (
		<section className={card}>
			<div className="flex flex-wrap items-center justify-between gap-2">
				<h2 className="font-semibold">Late charges and reminders</h2>
				{allowed && (
					<button
						type="button"
						className={button}
						onClick={() => setScope("association")}
					>
						{current.length ? "Change" : "Set up"}
					</button>
				)}
			</div>
			{current.length ? (
				current.map((rule) => (
					<p key={rule.revision}>
						<strong>{name(rule.scope)}</strong> · {summary(rule.rule)}
					</p>
				))
			) : (
				<p>Off. Nothing is charged.</p>
			)}
			{earlier.length > 0 && (
				<details>
					<summary>Earlier rules</summary>
					{earlier.map((rule) => (
						<p key={rule.revision}>
							{name(rule.scope)} · {summary(rule.rule)}
						</p>
					))}
				</details>
			)}
			{scope && (
				<RuleForm
					key={scope}
					books={books}
					data={data}
					name={name}
					scope={scope}
					setScope={setScope}
					current={current.find((rule) => rule.scope === scope)?.rule ?? null}
				/>
			)}
		</section>
	);
}

function RuleForm({
	books,
	data,
	name,
	scope,
	setScope,
	current,
}: {
	books: Books;
	data: Data;
	name: (scope: string) => string;
	scope: string;
	setScope: (scope?: string) => void;
	current: Rule | null;
}) {
	const reread = useRereadMoney();
	const { today } = books.access;
	const [fee, setFee] = useState(
		current?.flat ? "flat" : current?.bps ? "percent" : "",
	);
	const [grace, setGrace] = useState(current ? String(current.grace) : "");
	const [repeat, setRepeat] = useState(current ? repeats(current) : "");
	const [from, setFrom] = useState("");
	// Other days must not charge for the past by themselves.
	const moved =
		!current ||
		String(current.grace) !== grace ||
		repeats(current) !== repeat ||
		!(current.flat || current.bps);
	const number = (fields: FormData, key: string) =>
		text(fields, key) ? Number(text(fields, key)) : null;
	const count = (key: string, label: string, value?: number | null) => (
		<label>
			{label}
			<input
				className={input}
				type="number"
				min="0"
				name={key}
				defaultValue={value ?? ""}
			/>
		</label>
	);
	return (
		<FormDialog
			title="Late charges and reminders"
			submit="Save"
			wide
			close={() => setScope()}
			save={async (fields) => {
				const off = fields.has("off");
				const note = text(fields, "note");
				const parsed = collectionAction.safeParse({
					action: "rule",
					scope,
					reason: note,
					rule: off
						? null
						: {
								...(note ? { note } : {}),
								from: from || (moved ? today : current?.from),
								dueDays: number(fields, "due"),
								grace: Number(grace || 0),
								flat: fee === "flat" ? amount(fields, "flat") : null,
								bps:
									fee === "percent"
										? Math.round(Number(text(fields, "percent")) * 100)
										: null,
								base: text(fields, "base") || "outstanding",
								monthly: repeat === "month",
								repeatDays: repeat === "days" ? number(fields, "repeat") : null,
								cap: text(fields, "cap") ? amount(fields, "cap") : null,
								accountId: text(fields, "account") || null,
								imported: fields.has("imported"),
								reminder: number(fields, "reminder"),
								escalate: number(fields, "escalate"),
							},
				});
				if (!parsed.success) return "Check the amounts, days and account.";
				const { error } = await saveCollections({ data: parsed.data });
				if (!error) await reread();
				return error;
			}}
		>
			<div className={grid}>
				<label>
					Apply to
					<select
						className={input}
						value={scope}
						title="A rule for one invoice comes before one for a charge type, and that before the one for all invoices."
						onChange={(event) => setScope(event.target.value)}
					>
						<option value="association">{name("association")}</option>
						{Object.entries(chargeKinds)
							.filter(([id]) => !["discount", "credit", "penalty"].includes(id))
							.map(([id, label]) => (
								<option key={id} value={id}>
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
					Late charge
					<select
						className={input}
						value={fee}
						title="Charged by the application, with no further approval"
						onChange={(event) => setFee(event.target.value)}
					>
						<option value="">None</option>
						<option value="flat">A fixed amount</option>
						<option value="percent">A percentage</option>
					</select>
				</label>
				{fee === "flat" && (
					<label>
						Amount (USD)
						<input
							name="flat"
							className={input}
							inputMode="decimal"
							required
							defaultValue={current?.flat ? localMoney(current.flat) : ""}
						/>
					</label>
				)}
				{fee === "percent" && (
					<>
						<label>
							Percent
							<input
								name="percent"
								className={input}
								type="number"
								min="0.01"
								max="100"
								step="0.01"
								required
								defaultValue={current?.bps ? current.bps / 100 : ""}
							/>
						</label>
						<label>
							Of
							<select
								className={input}
								name="base"
								defaultValue={current?.base}
							>
								<option value="outstanding">
									What was open when the grace ended
								</option>
								<option value="original">The whole installment</option>
							</select>
						</label>
					</>
				)}
				{fee && (
					<>
						<label>
							Grace days
							<input
								className={input}
								type="number"
								min="0"
								required
								value={grace}
								title="A payment received up to this many days after the due date is on time."
								onChange={(event) => setGrace(event.target.value)}
							/>
						</label>
						<label>
							Charge
							<select
								className={input}
								value={repeat}
								onChange={(event) => setRepeat(event.target.value)}
							>
								<option value="">Once</option>
								<option value="month">Every month while it is open</option>
								<option value="days">
									Every so many days while it is open
								</option>
							</select>
						</label>
						{repeat === "days" && (
							<label>
								Days between charges
								<input
									className={input}
									type="number"
									min="1"
									name="repeat"
									required
									defaultValue={current?.repeatDays ?? ""}
								/>
							</label>
						)}
						<label>
							Maximum per invoice (USD, optional)
							<input
								name="cap"
								className={input}
								inputMode="decimal"
								defaultValue={current?.cap ? localMoney(current.cap) : ""}
							/>
						</label>
						<label>
							Income account
							<select
								className={input}
								name="account"
								required
								defaultValue={current?.accountId ?? ""}
							>
								<option value="">Choose account</option>
								{books.accounts
									.filter((a) => a.active && a.kind === "income")
									.map((a) => (
										<option key={a.id} value={a.id}>
											{a.code} · {a.name}
										</option>
									))}
							</select>
						</label>
						{count("due", "Days to pay a late charge", current?.dueDays)}
						<label>
							Start on
							<input
								className={input}
								type="date"
								required
								value={from || (moved ? today : (current?.from ?? today))}
								title="Nothing is charged for a day before this one, even where an invoice was late then."
								onChange={(event) => setFrom(event.target.value)}
							/>
						</label>
						<label>
							<input
								type="checkbox"
								name="imported"
								defaultChecked={current?.imported}
							/>{" "}
							Also on balances imported from earlier records
						</label>
					</>
				)}
				{count("reminder", "Email a reminder every (days)", current?.reminder)}
				{count("escalate", "Escalate after (days)", current?.escalate)}
				<label className="sm:col-span-2">
					Note (optional)
					<input
						name="note"
						className={input}
						maxLength={300}
						defaultValue={current?.note}
					/>
				</label>
				{scope !== "association" && (
					<label className="sm:col-span-2">
						<input type="checkbox" name="off" /> No late charges or reminders
						here, whatever applies to all invoices
					</label>
				)}
			</div>
		</FormDialog>
	);
}
