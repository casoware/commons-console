import { useState } from "react";
import { input, primary } from "../accounting/style";
import { choices, translated } from "./cells";
import {
	type Data,
	DateFormat,
	FieldPicker,
	grid,
	SheetPicker,
	text,
	useTrial,
} from "./fields";
import {
	type AccountColumn,
	accountColumns,
	type Column,
	columns,
	type Exception,
	type Options,
	options as optionsSchema,
	type Result,
	strategies,
} from "./history-model";
import type { DateOrder, From } from "./input";
import { type Act, Agreement, Rehearsal } from "./rehearsal";

type Basis = { strategy: "opening" | "full"; cutover: string } | null;
const first: Column[] = [
	"category",
	"id",
	"date",
	"due",
	"street",
	"payer",
	"label",
	"amount",
	"charge",
];
const posting: Column[] = ["fund", "offset", "debit", "credit"];
const charge: Column[] = [
	"invoice",
	"belongs",
	"open",
	"late",
	"lateAccount",
	"legal",
	"legalAccount",
];
const shares: Column[] = ["late", "lateAccount", "legal", "legalAccount"];
const moves: Column[] = ["bank", "contra", "inflow", "outflow", "fee"];
const receipt: Column[] = ["invoice", "deposit", "fee", "contra"];
const more: Column[] = ["lot", "person", "details", "attachment", "cents"];
const hints: Partial<Record<Column, string>> = {
	category: "Choose what each word means, or one type for every row.",
	id: "Must differ from row to row, for example the invoice number. Without it, a row is known by its place in the file.",
	amount: "For bank rows, money out has a minus sign.",
	invoice:
		"Rows of one home with the same value become one invoice. On a payment, the invoice it pays. A date counts as its year.",
	belongs:
		"If the file says it, the number or period of the invoice that a late fee was charged on. It is kept with the fee, for bringing these balances under the late charge rule.",
	open: "What the earlier system still shows as owed. Payments never reduce the charge below it.",
	bank: "The bank account the money moved in or out of.",
	contra:
		"Choose an account for each category. Use one transfer account for both sides of a transfer. For payments, the account the ledger used when no ledger row matches.",
	inflow: "Only if the file has separate columns for money in and money out.",
	deposit: "If the file says which ledger row holds the payment.",
	fee: "What a card or ACH processor kept. On a payment it is part of the amount. On a bank row it comes on top of what the bank received.",
	lateAccount: "Late fees post here on every basis.",
	legalAccount: "Legal cost posts here on every basis.",
	due: "Used as the date if the file has only a due date.",
	charge: "Everything is an assessment if this is not in the file.",
	offset: "An equity account, for agreed opening balances.",
	debit: "For bank and other balances, for example the checking account.",
	credit: "For full history: the income account, or the account credited.",
	attachment: "The name of a supporting file you added with this export.",
	cents: "Use this only if the file gives whole cents.",
};

// The kind of account a field takes, where only one makes sense.
const only: Record<string, string> = {
	offset: "equity",
	bank: "asset",
	lateAccount: "income",
	legalAccount: "income",
};

export function RecordsForm({
	id,
	data,
	basis,
	prior,
	act,
}: {
	id: string;
	data: Data;
	basis: Basis;
	// The settings of an undone batch of this file, to correct and try again.
	prior?: Options;
	act: Act;
}) {
	const { sheets } = data;
	const before = prior?.plan.type === "records" ? prior.plan : undefined;
	const start = (sheet: number, header?: number) => {
		const { suggested } = sheets[sheet];
		const same = header === undefined || header === suggested.records.header;
		return {
			sheet,
			header: header ?? suggested.records.header,
			mapping: (same ? suggested.records.mapping : {}) as Partial<
				Record<Column, From>
			>,
			rows: [] as Exception[],
		};
	};
	const [table, setTable] = useState(() =>
		before
			? {
					sheet: before.sheet,
					header: before.header,
					mapping: before.mapping,
					rows: before.rows ?? [],
				}
			: start(0),
	);
	const [dates, setDates] = useState<DateOrder>(before?.dates ?? "iso");
	const [several, setSeveral] = useState(before?.several === "first");
	const [billed, setBilled] = useState(before?.billed === true);
	const [payments, setPayments] = useState<string>(before?.payments ?? "");
	const [difference, setDifference] = useState(before?.fees === "difference");
	const [strategy, setStrategy] = useState<string>(prior?.strategy ?? "");
	const [cutover, setCutover] = useState(prior?.cutover ?? "");
	const [agreement, setAgreement] = useState(prior?.agreement ?? "");
	const [notice, setNotice] = useState("");
	const [preview, setPreview] = useState<{
		options: Options;
		result: Result;
	}>();
	const { sheet, header, mapping } = table;
	const trial = useTrial(id, { source: id, sheet, header, dates, mapping });
	const full = (basis?.strategy ?? strategy) === "full";
	// The record types in this sheet, by the words as they are translated now.
	const kind = mapping.category;
	const types = new Set(
		[
			...(typeof kind === "object"
				? [kind.otherwise, ...Object.values(kind.values ?? {})]
				: []),
			...(trial?.result?.fields.category?.words.map((w) => w.value) ?? []),
		].filter((type) => type && type !== "skip"),
	);
	const held = full && payments === "ledger" && types.has("payment");
	const lists: Partial<Record<Column, Record<string, string>>> = {
		category: choices.category,
		charge: choices.charge,
		fund: Object.fromEntries(
			data.funds.map((f) => [f.code, `${f.code} ${f.name}`]),
		),
		...Object.fromEntries(
			translated
				.slice(1)
				.map((field) => [
					field,
					Object.fromEntries(
						data.accounts
							.filter((a) => !a.control && (only[field] ?? a.kind) === a.kind)
							.map((a) => [a.code, `${a.code} ${a.name}`]),
					),
				]),
		),
	};
	async function rehearse(rows = table.rows) {
		const parsed = optionsSchema.safeParse({
			sourceId: id,
			agreement,
			strategy: basis?.strategy ?? strategy,
			cutover: basis?.cutover ?? cutover,
			plan: {
				type: "records",
				sheet,
				header,
				dates,
				mapping,
				...(rows.length ? { rows } : {}),
				...(several ? { several: "first" } : {}),
				...(full && billed && types.has("invoice") ? { billed } : {}),
				...(full && payments && types.has("payment") ? { payments } : {}),
				...(held && difference && mapping.deposit !== undefined
					? { fees: "difference" }
					: {}),
			},
		});
		if (!parsed.success) {
			const field = parsed.error.issues[0]?.path.find(
				(p): p is Column => typeof p === "string" && p in columns,
			);
			return setNotice(
				field
					? `Finish "${columns[field]}".`
					: "Check the strategy, cutover and approval.",
			);
		}
		setNotice("");
		const result = await act({ kind: "rehearse", options: parsed.data });
		setPreview(result ? { options: parsed.data, result } : undefined);
	}
	const picker = (field: Column) => (
		<FieldPicker
			key={field}
			label={columns[field]}
			sheet={sheets[sheet]}
			header={header}
			value={mapping[field]}
			required={field === "category"}
			type={field === "date" || field === "due" ? "date" : undefined}
			options={lists[field]}
			words={field in lists}
			hint={hints[field]}
			check={trial?.result?.fields[field]}
			change={(value) => {
				setPreview(undefined);
				const { [field]: _old, ...rest } = mapping;
				setTable({
					...table,
					mapping: value === undefined ? rest : { ...rest, [field]: value },
				});
			}}
		/>
	);
	// A field belongs to one section, and stays in view while it is in use.
	const placed = new Set<Column>();
	const section = (title: string, fields: Column[], open: boolean) => {
		const shown = fields.filter(
			(field) => !placed.has(field) && (open || mapping[field] !== undefined),
		);
		for (const field of shown) placed.add(field);
		return (
			shown.length > 0 && (
				<>
					<h3 className="font-medium">{title}</h3>
					<div className={`${grid} lg:grid-cols-3`}>{shown.map(picker)}</div>
				</>
			)
		);
	};
	return (
		<div className="grid min-w-0 gap-3">
			<form
				className="grid min-w-0 gap-3"
				onSubmit={(event) => {
					event.preventDefault();
					void rehearse();
				}}
			>
				{basis ? (
					<p>
						{strategies[basis.strategy]} at {basis.cutover}, as in the earlier
						batches.
					</p>
				) : (
					<div className={grid}>
						<label>
							Strategy
							<select
								className={input}
								value={strategy}
								required
								onChange={(e) => {
									setPreview(undefined);
									setStrategy(e.target.value);
								}}
							>
								<option value="">Choose</option>
								{Object.entries(strategies).map(([value, label]) => (
									<option key={value} value={value}>
										{label}
									</option>
								))}
							</select>
						</label>
						<label>
							Cutover, the last day kept in the earlier system
							<input
								className={input}
								type="date"
								value={cutover}
								required
								onChange={(e) => {
									setPreview(undefined);
									setCutover(e.target.value);
								}}
							/>
						</label>
					</div>
				)}
				<SheetPicker
					sheets={sheets}
					index={sheet}
					header={header}
					choose={(index, row) => {
						setPreview(undefined);
						setTable(start(index, row));
					}}
				/>
				<DateFormat
					value={dates}
					change={(value) => {
						setPreview(undefined);
						setDates(value);
					}}
				/>
				{trial?.error && <p role="alert">{trial.error}</p>}
				<div key={`${sheet}-${header}`} className="grid min-w-0 gap-3">
					<div className={`${grid} lg:grid-cols-3`}>{first.map(picker)}</div>
					<h3 className="font-medium">Posting</h3>
					{!data.funds.length && (
						<p>
							Set up funds and accounts in Accounting before you import amounts
							that post.
						</p>
					)}
					<div className={grid}>
						{posting
							.filter(
								(field) =>
									field === "fund" ||
									mapping[field] !== undefined ||
									types.size !== 1 ||
									!(
										types.has("bank") ||
										(types.has("payment") && full && payments === "ledger")
									),
							)
							.map(picker)}
					</div>
					{section("Bank and ledger rows", moves, types.has("bank"))}
					{types.has("bank") &&
						!types.has("invoice") &&
						section("Deposits with late fees or legal cost", shares, true)}
					{section(
						"Charges",
						// On a payment the invoice belongs with the payment.
						charge.filter(
							(field) => types.has("invoice") || !full || field !== "invoice",
						),
						types.has("invoice"),
					)}
					{full && types.has("invoice") && (
						<label>
							<input
								type="checkbox"
								checked={billed}
								onChange={(e) => {
									setPreview(undefined);
									setBilled(e.target.checked);
								}}
							/>{" "}
							The amounts are as billed, and imported payments reduce them
						</label>
					)}
					{section("Payments", receipt, full && types.has("payment"))}
					{full && types.has("payment") && (
						<label>
							Money of these payments
							<select
								className={input}
								value={payments}
								required
								onChange={(e) => {
									setPreview(undefined);
									setPayments(e.target.value);
								}}
							>
								<option value="">Choose</option>
								<option value="ledger">
									Already in the imported ledger. Apply to charges only
								</option>
								<option value="post">
									Not in the ledger. Post each payment to the accounts above
								</option>
							</select>
						</label>
					)}
					{held && mapping.deposit !== undefined && (
						<label>
							<input
								type="checkbox"
								checked={difference}
								onChange={(e) => {
									setPreview(undefined);
									setDifference(e.target.checked);
								}}
							/>{" "}
							If a ledger row is less than the payments that name it, the
							difference is the processing fee
						</label>
					)}
					<details>
						<summary className="cursor-pointer font-medium">
							IDs, details and supporting files
						</summary>
						<div className={`${grid} mt-3 lg:grid-cols-3`}>
							{more.map(picker)}
						</div>
					</details>
				</div>
				<label>
					<input
						type="checkbox"
						checked={several}
						onChange={(e) => {
							setPreview(undefined);
							setSeveral(e.target.checked);
						}}
					/>{" "}
					If a home has several owners and no billing contact, bill the first
					owner listed
				</label>
				<label>
					Approval or reference
					<input
						className={input}
						required
						maxLength={200}
						value={agreement}
						title="For example the minutes or the person who approved this import"
						onChange={(e) => {
							setPreview(undefined);
							setAgreement(e.target.value);
						}}
					/>
				</label>
				{notice && <p role="alert">{notice}</p>}
				<button type="submit" className={`${primary} justify-self-start`}>
					Rehearse batch
				</button>
			</form>
			{preview && (
				<Rehearsal
					key={preview.result.snapshot}
					{...preview}
					act={act}
					done={() => setPreview(undefined)}
					adjust={(row, change) => {
						const rows = [
							...table.rows.filter((r) => r.row !== row),
							...(change ? [change] : []),
						].sort((a, b) => a.row - b.row);
						setTable({ ...table, rows });
						void rehearse(rows);
					}}
				/>
			)}
		</div>
	);
}

export function AccountsForm({
	id,
	sheets,
	act,
}: {
	id: string;
	sheets: Data["sheets"];
	act: Act;
}) {
	const start = (sheet: number, header?: number) => {
		const { suggested } = sheets[sheet];
		const same = header === undefined || header === suggested.accounts.header;
		return {
			sheet,
			header: header ?? suggested.accounts.header,
			mapping: (same ? suggested.accounts.mapping : {}) as Partial<
				Record<AccountColumn, From>
			>,
			rows: [] as Exception[],
		};
	};
	const [table, setTable] = useState(() => start(0));
	const [notice, setNotice] = useState("");
	const [preview, setPreview] = useState<{
		options: Options;
		result: Result;
	}>();
	const { sheet, header, mapping } = table;
	// "kind" means the type of a party elsewhere, so the check calls it account.
	const { kind, ...others } = mapping;
	const trial = useTrial(id, {
		source: id,
		sheet,
		header,
		mapping: { ...others, ...(kind === undefined ? {} : { account: kind }) },
	});
	async function rehearse(agreement: string, rows = table.rows) {
		const parsed = optionsSchema.safeParse({
			sourceId: id,
			agreement,
			plan: {
				type: "accounts",
				sheet,
				header,
				mapping,
				...(rows.length ? { rows } : {}),
			},
		});
		if (!parsed.success)
			return setNotice("Choose the account name and the account type.");
		setNotice("");
		const result = await act({ kind: "rehearse", options: parsed.data });
		setPreview(result ? { options: parsed.data, result } : undefined);
	}
	return (
		<div className="grid min-w-0 gap-3">
			<form
				className="grid min-w-0 gap-3"
				onSubmit={(event) => {
					event.preventDefault();
					void rehearse(text(new FormData(event.currentTarget), "agreement"));
				}}
			>
				<SheetPicker
					sheets={sheets}
					index={sheet}
					header={header}
					choose={(index, row) => {
						setPreview(undefined);
						setTable(start(index, row));
					}}
				/>
				{trial?.error && <p role="alert">{trial.error}</p>}
				<div key={`${sheet}-${header}`} className={grid}>
					{(["name", "kind", "code", "parent"] as const).map((field) => (
						<FieldPicker
							key={field}
							label={accountColumns[field]}
							sheet={sheets[sheet]}
							header={header}
							value={mapping[field]}
							required={field === "name" || field === "kind"}
							options={field === "kind" ? choices.account : undefined}
							words
							hint={
								field === "code"
									? "A code is suggested for accounts without one."
									: field === "parent"
										? "An account that others name as parent is a heading and is left out."
										: undefined
							}
							check={
								trial?.result?.fields[field === "kind" ? "account" : field]
							}
							change={(value) => {
								setPreview(undefined);
								const { [field]: _old, ...rest } = mapping;
								setTable({
									...table,
									mapping:
										value === undefined ? rest : { ...rest, [field]: value },
								});
							}}
						/>
					))}
				</div>
				<Agreement />
				{notice && <p role="alert">{notice}</p>}
				<button type="submit" className={`${primary} justify-self-start`}>
					Rehearse batch
				</button>
			</form>
			{preview && (
				<Rehearsal
					key={preview.result.snapshot}
					{...preview}
					act={act}
					done={() => setPreview(undefined)}
					adjust={(row, change) => {
						const rows = [
							...table.rows.filter((r) => r.row !== row),
							...(change ? [change] : []),
						].sort((a, b) => a.row - b.row);
						setTable({ ...table, rows });
						void rehearse(preview.options.agreement, rows);
					}}
				/>
			)}
		</div>
	);
}

const feeColumns = {
	id: "Record ID of the payment",
	deposit: "Ledger row ID of its deposit",
	fee: "Processing fee (USD)",
};
type FeeColumn = keyof typeof feeColumns;
const feeHints: Record<FeeColumn, string> = {
	id: "As in the payments batch. Leave this empty if that batch had no record IDs, and use the same file.",
	deposit:
		"Which ledger row holds each payment. Without a fee column, what the row is short of its payments is the fee.",
	fee: "Without a ledger row ID, the deposit is found by what it paid and its date.",
};

// Fees of payments that an earlier batch imported.
export function FeesForm({
	id,
	sheets,
	act,
}: {
	id: string;
	sheets: Data["sheets"];
	act: Act;
}) {
	const start = (sheet: number, header?: number) => {
		const { records } = sheets[sheet].suggested;
		const same = header === undefined || header === records.header;
		const { id, deposit, fee } = (same ? records.mapping : {}) as Partial<
			Record<FeeColumn, From>
		>;
		return {
			sheet,
			header: header ?? records.header,
			mapping: {
				...(id === undefined ? {} : { id }),
				...(deposit === undefined ? {} : { deposit }),
				...(fee === undefined ? {} : { fee }),
			} as Partial<Record<FeeColumn, From>>,
			rows: [] as Exception[],
		};
	};
	const [table, setTable] = useState(() => start(0));
	const [notice, setNotice] = useState("");
	const [preview, setPreview] = useState<{
		options: Options;
		result: Result;
	}>();
	const { sheet, header, mapping } = table;
	const trial = useTrial(id, { source: id, sheet, header, mapping });
	async function rehearse(agreement: string, rows = table.rows) {
		if (mapping.fee === undefined && mapping.deposit === undefined)
			return setNotice(
				"Choose the column with the fee, or the one that names the deposit.",
			);
		const parsed = optionsSchema.safeParse({
			sourceId: id,
			agreement,
			plan: {
				type: "fees",
				sheet,
				header,
				mapping,
				...(rows.length ? { rows } : {}),
			},
		});
		if (!parsed.success) return setNotice("Check the selected columns.");
		setNotice("");
		const result = await act({ kind: "rehearse", options: parsed.data });
		setPreview(result ? { options: parsed.data, result } : undefined);
	}
	return (
		<div className="grid min-w-0 gap-3">
			<form
				className="grid min-w-0 gap-3"
				onSubmit={(event) => {
					event.preventDefault();
					void rehearse(text(new FormData(event.currentTarget), "agreement"));
				}}
			>
				<p>
					Payments stay as they are. Each deposit gets one entry with the fee of
					its payments.
				</p>
				<SheetPicker
					sheets={sheets}
					index={sheet}
					header={header}
					choose={(index, row) => {
						setPreview(undefined);
						setTable(start(index, row));
					}}
				/>
				{trial?.error && <p role="alert">{trial.error}</p>}
				<div key={`${sheet}-${header}`} className={grid}>
					{(Object.keys(feeColumns) as FeeColumn[]).map((field) => (
						<FieldPicker
							key={field}
							label={feeColumns[field]}
							sheet={sheets[sheet]}
							header={header}
							value={mapping[field]}
							hint={feeHints[field]}
							check={trial?.result?.fields[field]}
							change={(value) => {
								setPreview(undefined);
								const { [field]: _old, ...rest } = mapping;
								setTable({
									...table,
									mapping:
										value === undefined ? rest : { ...rest, [field]: value },
								});
							}}
						/>
					))}
				</div>
				<Agreement />
				{notice && <p role="alert">{notice}</p>}
				<button type="submit" className={`${primary} justify-self-start`}>
					Rehearse batch
				</button>
			</form>
			{preview && (
				<Rehearsal
					key={preview.result.snapshot}
					{...preview}
					act={act}
					done={() => setPreview(undefined)}
					adjust={(row, change) => {
						const rows = [
							...table.rows.filter((r) => r.row !== row),
							...(change ? [change] : []),
						].sort((a, b) => a.row - b.row);
						setTable({ ...table, rows });
						void rehearse(preview.options.agreement, rows);
					}}
				/>
			)}
		</div>
	);
}
