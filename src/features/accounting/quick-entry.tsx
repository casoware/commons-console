import { Link } from "@tanstack/react-router";
import { useEffect, useRef, useState } from "react";
import { Hint } from "#/components/hint";
import { parseAmount, type Quick } from "./journal";
import { submitJournal } from "./journal.functions";
import { AccountOptions, plainAccounts } from "./line-view";
import { dollars, FormDialog, text, useDialogSave } from "./parts";
import { usualFund } from "./review";
import { button, input } from "./style";
import type { PageProps, Setup } from "./workspace";

const quickKinds = {
	fee: "Bank fee",
	interest: "Interest",
	transfer: "Transfer",
};
type Kind = keyof typeof quickKinds;

/** Where a fee or interest goes: as last time, or the account with that name. */
export const usualAccount = (
	kind: "fee" | "interest",
	accounts: Setup["accounts"],
	last: { fee?: string; interest?: string },
) =>
	accounts.find((row) => row.id === last[kind]) ??
	accounts.find(
		(row) =>
			row.kind === (kind === "fee" ? "expense" : "income") &&
			(kind === "fee" ? /bank|service/i : /interest/i).test(row.name),
	);

type Props = Pick<PageProps, "setup" | "figures"> & { bankId?: string };
/** Opens the window for a bank fee, interest or a transfer. */
export function QuickButton(props: Props) {
	const [open, setOpen] = useState(false);
	const { access, banks } = props.figures;
	if (!access.post || !banks.length) return null;
	return (
		<>
			<button
				type="button"
				className={button}
				title="A bank fee, interest or a transfer"
				aria-haspopup="dialog"
				onClick={() => setOpen(true)}
			>
				Quick entry
			</button>
			{open && <QuickEntry {...props} close={() => setOpen(false)} />}
		</>
	);
}

/** An entry from an amount and a date. What is usual is filled in. */
function QuickEntry({
	setup,
	figures,
	bankId,
	close,
}: Props & { close: () => void }) {
	const { banks } = figures;
	const funds = setup.funds.filter((row) => row.active);
	const [kind, setKind] = useState<Kind>("fee");
	const [chosen, setChosen] = useState(
		banks.find((row) => row.id === bankId)?.id ?? banks[0].id,
	);
	const [day, setDay] = useState(figures.today);
	// The same request when the answer got lost, so that it posts once.
	const [request, setRequest] = useState(() => crypto.randomUUID());
	const [said, setSaid] = useState("");
	const save = useDialogSave();
	const amount = useRef<HTMLInputElement>(null);
	const first = useRef(request);
	useEffect(() => {
		if (request !== first.current) amount.current?.focus();
	}, [request]);
	const fundOf = (bank: (typeof banks)[number]) =>
		usualFund(bank.accountId, figures.balances, setup.funds, bank.name) ?? "";
	const bank = banks.find((row) => row.id === chosen) ?? banks[0];
	const other = banks.find((row) => row.id !== bank.id);
	const places = banks.flatMap((row) =>
		funds.map((fund) => ({
			value: `${row.id}/${fund.id}`,
			label: funds.length > 1 ? `${row.name} · ${fund.name}` : row.name,
		})),
	);
	const from = `${bank.id}/${fundOf(bank)}`;
	const to = other
		? `${other.id}/${fundOf(other)}`
		: places.find((row) => row.value !== from)?.value;
	const place = (value: string) => {
		const [bankId, fundId] = value.split("/");
		return { bankId, fundId };
	};
	const wanted = kind === "fee" ? "expense" : "income";
	const accounts = plainAccounts(setup, banks).filter(
		(row) => row.kind === wanted,
	);
	const last = useRef("");
	return (
		<FormDialog
			title="Quick entry"
			submit="Post"
			close={close}
			next={() => {
				setSaid(last.current);
				setRequest(crypto.randomUUID());
			}}
			save={(fields) => {
				const cents = parseAmount(text(fields, "amount").replace(/[$,]/g, ""));
				if (!cents)
					return Promise.resolve("Enter a positive amount, such as 12.50.");
				const base = { requestId: request, accountingDate: day, cents };
				const entry: Quick =
					kind === "transfer"
						? {
								kind,
								...base,
								from: place(text(fields, "from")),
								to: place(text(fields, "to")),
							}
						: {
								kind,
								...base,
								bankId: bank.id,
								fundId: text(fields, "fund") || fundOf(bank),
								accountId: text(fields, "account"),
							};
				last.current = `Posted: ${quickKinds[kind]}, ${dollars(cents)}, ${day}`;
				return save(() => submitJournal({ data: { action: "quick", entry } }));
			}}
		>
			<fieldset className="flex flex-wrap items-center gap-1.5">
				<legend className="sr-only">What it is</legend>
				{(Object.keys(quickKinds) as Kind[])
					.filter((key) => key !== "transfer" || places.length > 1)
					.map((key) => (
						<label
							key={key}
							className="inline-flex min-h-9 items-center gap-2 rounded-full border px-3 has-checked:border-primary has-checked:font-medium"
						>
							<input
								type="radio"
								name="kind"
								checked={kind === key}
								onChange={() => {
									setKind(key);
									setSaid("");
								}}
							/>
							{quickKinds[key]}
						</label>
					))}
				{bank.fed && (
					<Hint>
						The bank feed brings its own fees and interest, and the application
						records them. Enter here what it does not bring.
					</Hint>
				)}
			</fieldset>
			<div key={request} className="grid grid-cols-2 gap-3">
				<label>
					Amount
					<input
						ref={amount}
						name="amount"
						inputMode="decimal"
						required
						autoComplete="off"
						className={`${input} text-right tabular-nums`}
					/>
				</label>
				<label>
					Date
					<input
						type="date"
						required
						className={input}
						value={day}
						onChange={(event) => setDay(event.target.value)}
					/>
				</label>
			</div>
			{kind === "transfer" ? (
				<div key="transfer" className="grid gap-3">
					{(["from", "to"] as const).map((side) => (
						<label key={side} className="min-w-0">
							{side === "from" ? "From" : "To"}
							<select
								name={side}
								className={input}
								defaultValue={side === "from" ? from : to}
							>
								{places.map((row) => (
									<option key={row.value} value={row.value}>
										{row.label}
									</option>
								))}
							</select>
						</label>
					))}
				</div>
			) : (
				<div key={`${kind}/${bank.id}`} className="grid gap-3 sm:grid-cols-2">
					{banks.length > 1 && (
						<label className="min-w-0 sm:col-span-2">
							Bank account
							<select
								className={input}
								value={bank.id}
								onChange={(event) => setChosen(event.target.value)}
							>
								{banks.map((row) => (
									<option key={row.id} value={row.id}>
										{row.code} · {row.name}
									</option>
								))}
							</select>
						</label>
					)}
					<label className="min-w-0">
						{kind === "fee" ? "Expense account" : "Income account"}
						<select
							name="account"
							required
							className={input}
							defaultValue={
								usualAccount(kind, accounts, figures.usual)?.id ?? ""
							}
						>
							<option value="" disabled>
								Choose account
							</option>
							<AccountOptions accounts={accounts} />
						</select>
					</label>
					{funds.length > 1 && (
						<label className="min-w-0">
							Fund
							<select name="fund" className={input} defaultValue={fundOf(bank)}>
								{funds.map((row) => (
									<option key={row.id} value={row.id}>
										{row.name}
									</option>
								))}
							</select>
						</label>
					)}
				</div>
			)}
			{said && <p role="status">{said}</p>}
			{!figures.lacks.length && (
				<p className="text-muted-foreground">
					Paid a vendor?{" "}
					<Link
						to="/app/vendors"
						search={{ view: "payables", pay: true }}
						className="underline"
					>
						Record a check or payment
					</Link>
				</p>
			)}
		</FormDialog>
	);
}
