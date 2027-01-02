import { useQueryClient } from "@tanstack/react-query";
import { type FormEvent, useState } from "react";
import { toast } from "sonner";
import { formatAmount, parseAmount } from "#/features/accounting/journal";
import { button, input, primary } from "#/features/accounting/style";
import { fileOf } from "#/features/references/names";
import { HeldNotice } from "../outbound/limited";
import { type getBilling, saveBilling } from "./billing.functions";
import {
	type Delivery,
	deliveryMethods,
	deliveryStates,
	issueAction,
} from "./model";

export type Books = NonNullable<
	Awaited<ReturnType<typeof getBilling>>["result"]
>;
export type Screen = {
	books: Books;
	save: (input: unknown) => Promise<boolean>;
	deliver: (data: Delivery) => Promise<boolean>;
};
/** Reads again what shows a payment or a charge, wherever that is open. */
export function useRereadMoney() {
	const cache = useQueryClient();
	return () =>
		Promise.all(
			["billing", "receivables", "collections", "property-money"].map((key) =>
				cache.invalidateQueries({ queryKey: [key] }),
			),
		);
}
/** Saves from a dialog: what is wrong, or nothing and the page read again. */
export function useBillingChange(saved: (message: string) => void) {
	const reread = useRereadMoney();
	return async (input: unknown) => {
		const parsed = issueAction.safeParse(input);
		if (!parsed.success)
			return "Check the required fields, dates, amounts and approval details.";
		const { result, error } = await saveBilling({ data: parsed.data });
		if (error !== null) return error;
		saved(result);
		await reread();
	};
}
/** Saves from a page that has no line of its own for what was done. */
export function useToastSave() {
	const reread = useRereadMoney();
	return async (input: unknown) => {
		const parsed = issueAction.safeParse(input);
		if (!parsed.success) return false;
		const { result, error } = await saveBilling({ data: parsed.data });
		if (error) toast.error(error);
		else toast.success(result);
		await reread();
		return !error;
	};
}
/** The day money came, and the day it is in the books when that is another. */
export const daysOf = (received: string, posted: string) =>
	received === posted ? received : `${received}, posted ${posted}`;
export const link = "font-medium text-primary underline underline-offset-2";
export const card = "surface min-w-0 space-y-3 [overflow-wrap:anywhere]";
export const grid = "grid gap-3 sm:grid-cols-2";
export function value(fields: FormData, key: string) {
	return String(fields.get(key) ?? "").trim();
}
export function amount(fields: FormData, key: string) {
	return parseAmount(value(fields, key)) ?? -1;
}
export function dates(fields: FormData) {
	return value(fields, "due").split(/[,\s]+/);
}
export function localMoney(cents: number) {
	return formatAmount(cents).replace(/[$,]/g, "");
}
export function Pdf({
	type,
	id,
	title,
}: {
	type: string;
	id: string;
	title: string;
}) {
	return (
		<a
			target="_blank"
			rel="noreferrer"
			href={fileOf("billing", id, { type })}
			className={link}
		>
			{title}
		</a>
	);
}
export function Fund({
	books,
	defaultValue = "",
}: {
	books: Books;
	defaultValue?: string;
}) {
	return (
		<label>
			Fund
			<select
				required
				name="fundId"
				className={input}
				defaultValue={defaultValue}
			>
				<option value="">Select fund</option>
				{books.funds
					.filter((f) => f.active)
					.map((f) => (
						<option key={f.id} value={f.id}>
							{f.code} · {f.name}
						</option>
					))}
			</select>
		</label>
	);
}
export function Account({
	books,
	name = "accountId",
	kind = "income",
	defaultValue = "",
}: {
	books: Books;
	name?: string;
	kind?: "income" | "offset" | "bank";
	defaultValue?: string;
}) {
	return (
		<label>
			{kind === "income"
				? "Income account"
				: kind === "bank"
					? "Refund bank"
					: "Offset account"}
			<select
				required
				className={input}
				name={name}
				defaultValue={defaultValue}
			>
				<option value="">Select account</option>
				{books.accounts
					.filter(
						(a) =>
							a.active &&
							(kind === "income"
								? a.kind === "income"
								: kind === "bank"
									? books.banks.some((b) => b.accountId === a.id)
									: a.kind === "income" || a.kind === "expense"),
					)
					.map((a) => (
						<option key={a.id} value={a.id}>
							{a.code} · {a.name}
						</option>
					))}
			</select>
		</label>
	);
}

export function DeliveryControls({
	books,
	deliver,
	target,
	id,
	email,
	address,
	atHome,
}: {
	books: Books;
	deliver: Screen["deliver"];
	target: Delivery["target"];
	id: string;
	email?: string | null;
	address?: string | null;
	atHome?: boolean;
}) {
	const [request, setRequest] = useState(() => crypto.randomUUID());
	const attempts = books.deliveries.filter(
		(row) => (target === "invoice" ? row.invoiceId : row.receiptId) === id,
	);
	const latest = attempts.find((row) => row.method === "email")?.state;
	const uncertain = latest === "uncertain";
	async function record(
		event: FormEvent<HTMLFormElement>,
		method: Delivery["method"],
	) {
		event.preventDefault();
		const form = event.currentTarget;
		const fields = new FormData(form);
		if (
			await deliver({
				target,
				targetId: id,
				id: request,
				method,
				reviewed: fields.has("reviewed"),
				sentOn: value(fields, "sentOn") || undefined,
			})
		) {
			setRequest(crypto.randomUUID());
			form.reset();
		}
	}
	return (
		<details>
			<summary className="cursor-pointer font-medium">
				Delivery · {attempts.length} attempts
			</summary>
			<div className="mt-2 space-y-3">
				{attempts.map((row) => (
					<p key={row.id}>
						{row.sentOn ?? row.recordedOn} · {deliveryMethods[row.method]} ·{" "}
						{row.destination} · {deliveryStates[row.state]}
					</p>
				))}
				{books.access.send && (
					<>
						{email && latest !== "queued" && latest !== "restricted" && (
							<form
								className="space-y-2"
								onSubmit={(event) => record(event, "email")}
							>
								<p>Email to {email}</p>
								<HeldNotice addresses={[email]} />
								{uncertain && (
									<label className="flex items-center gap-2">
										<input type="checkbox" required name="reviewed" /> I
										reviewed the uncertain delivery before resending.
									</label>
								)}
								<button type="submit" className={button}>
									{attempts.some((row) => row.method === "email")
										? "Resend email"
										: "Send email"}
								</button>
							</form>
						)}
						{address && (
							<form
								className="flex flex-wrap items-end gap-2"
								onSubmit={(event) => record(event, "postal")}
							>
								<p className="w-full whitespace-pre-line">
									{atHome && "Home address · "}
									{address}
								</p>
								<label>
									Mailed on
									<input
										name="sentOn"
										type="date"
										required
										max={books.access.today}
										className={input}
									/>
								</label>
								<button type="submit" className={button}>
									Record postal delivery
								</button>
							</form>
						)}
						{!address && !email && <p>No delivery address on file.</p>}
					</>
				)}
			</div>
		</details>
	);
}
export function Correction({
	action,
	id,
	save,
}: {
	action: "void" | "reverse";
	id: string;
	save: Screen["save"];
}) {
	return (
		<details>
			<summary className="cursor-pointer font-medium">
				{action === "void" ? "Void invoice" : "Reverse"}
			</summary>
			<form
				className="mt-2 flex flex-wrap items-end gap-2"
				onSubmit={(event) => {
					event.preventDefault();
					const fields = new FormData(event.currentTarget);
					void save({
						action,
						id,
						reason: value(fields, "reason"),
						accountingDate: value(fields, "date"),
					});
				}}
			>
				<label>
					Accounting date
					<input name="date" type="date" required className={input} />
				</label>
				<label className="min-w-0">
					Reason
					<input name="reason" required maxLength={120} className={input} />
				</label>
				<button type="submit" className={primary}>
					Post reversal
				</button>
			</form>
		</details>
	);
}
