import { useState } from "react";
import { Hint } from "#/components/hint";
import { PageHeader, Toolbar } from "#/components/section";
import { idIf, useOpenRecord } from "#/features/references/record";
import { Reference } from "#/features/references/reference";
import { ChartGrid } from "./chart-grid";
import {
	dollars,
	Figures,
	FormDialog,
	Said,
	text,
	useChange,
	useDialogSave,
} from "./parts";
import { type Col, Opener, Rows } from "./rows";
import {
	accountKinds,
	changeSchema,
	fundKinds,
	normalSide,
	type SetupChange,
} from "./setup";
import { saveSetup } from "./setup.functions";
import { StillMissing } from "./setup-steps";
import { button, input, primary } from "./style";
import type { PageProps } from "./workspace";

const codes =
	"Check the fields. A code takes letters, digits, dots and hyphens, and starts with a letter or digit.";
/** Checks what was typed and saves it. Says what is wrong. */
export function useSetupSave() {
	const save = useDialogSave();
	return (change: Record<string, unknown>) => {
		const parsed = changeSchema.safeParse(change);
		return parsed.success
			? save(() => saveSetup({ data: parsed.data as SetupChange }))
			: Promise.resolve(codes);
	};
}

type Ledger = {
	id: string;
	code: string;
	name: string;
	kind: string;
	active: boolean;
	revision: number;
};
/** The chart of accounts, or the funds. */
export function Chart(props: PageProps & { entity: "account" | "fund" }) {
	const { setup, figures, entity, open } = props;
	const change = useChange();
	// The whole list as a table to fill in, empty or as most begin.
	const [grid, setGrid] = useState<"edit" | "starter">();
	const save = useSetupSave();
	// One that an address names is marked in the list.
	const named = idIf(useOpenRecord(), "ACCT", "FUND");
	const [words, setWords] = useState("");
	const [retired, setRetired] = useState(false);
	const [editing, setEditing] = useState<Ledger | "new">();
	const account = entity === "account";
	const kinds: Record<string, string> = account ? accountKinds : fundKinds;
	const rows: Ledger[] = account ? setup.accounts : setup.funds;
	const marked = rows.find((row) => row.id === named);
	const order = Object.keys(kinds);
	const cents = new Map<string, number>();
	for (const row of figures.balances) {
		const kind = setup.accounts.find((a) => a.id === row.accountId)?.kind;
		if (!kind) continue;
		if (account)
			cents.set(
				row.accountId,
				(cents.get(row.accountId) ?? 0) + row.cents * normalSide(kind),
			);
		// What a fund has: what it owns less what it owes.
		else if (kind === "asset" || kind === "liability")
			cents.set(row.fundId, (cents.get(row.fundId) ?? 0) + row.cents);
	}
	const columns: Col<Ledger>[] = [
		{ title: "Code", value: (r) => r.code },
		{
			title: "Name",
			value: (r) => r.name,
			grows: true,
			show: (r) =>
				setup.settings.editable ? (
					<Opener open={false} onClick={() => setEditing(r)}>
						{r.name}
					</Opener>
				) : (
					r.name
				),
		},
		{
			title: "Type",
			value: (r) => order.indexOf(r.kind),
			show: (r) => <span className="whitespace-nowrap">{kinds[r.kind]}</span>,
			wide: true,
		},
		{
			title: "Balance",
			hint: account
				? "Today, in the direction that is usual for the type"
				: "What the fund owns less what it owes, today",
			value: (r) => cents.get(r.id) ?? 0,
			show: (r) => (
				<button
					type="button"
					className="hover:underline"
					title="Show the entries"
					onClick={() =>
						open(
							"transactions",
							account ? { account: r.code } : { fund: r.code },
						)
					}
				>
					{dollars(cents.get(r.id) ?? 0)}
				</button>
			),
			amount: true,
		},
	];
	const listed = rows
		.filter((row) => row.active || retired || row.id === named)
		.filter((row) =>
			`${row.code} ${row.name} ${kinds[row.kind]}`
				.toLowerCase()
				.includes(words.trim().toLowerCase()),
		);
	const gone = rows.filter((row) => !row.active).length;
	const current = editing === "new" ? undefined : editing;
	if (grid)
		return (
			<>
				<PageHeader />
				<ChartGrid
					setup={setup}
					figures={figures}
					entity={entity}
					starter={grid === "starter"}
					change={change}
					close={(saved) => {
						setGrid(undefined);
						// A new chart goes on with the accounts to post to.
						if (saved && grid === "starter") open("posting", { show: "fill" });
					}}
				/>
			</>
		);
	return (
		<>
			<PageHeader detail={marked && <Reference id={marked.id} />}>
				{setup.settings.editable && (
					<>
						{rows.length > 0 && (
							<button
								type="button"
								className={button}
								title="Change several at once, and add more"
								onClick={() => setGrid("edit")}
							>
								Edit as a table
							</button>
						)}
						<button
							type="button"
							className={rows.length ? primary : button}
							onClick={() => setEditing("new")}
						>
							{account ? "New account" : "New fund"}
						</button>
						{!rows.length && (
							<button
								type="button"
								className={primary}
								onClick={() => setGrid("starter")}
							>
								{account
									? "Start with a standard chart"
									: "Add operating and reserve"}
							</button>
						)}
					</>
				)}
			</PageHeader>
			<StillMissing {...props} />
			<Said change={change} />
			{!account && (
				<Figures
					items={[
						{
							label: "All funds together",
							value: dollars([...cents.values()].reduce((a, b) => a + b, 0)),
						},
					]}
				/>
			)}
			{rows.length > 8 && (
				<Toolbar label="Filter" className="pb-2">
					<input
						type="search"
						className="field min-h-9 w-56"
						aria-label="Search"
						placeholder="Search"
						value={words}
						onChange={(event) => setWords(event.target.value)}
					/>
					{gone > 0 && (
						<label className="flex items-center gap-2">
							<input
								type="checkbox"
								checked={retired}
								onChange={(event) => setRetired(event.target.checked)}
							/>
							Show retired · {gone}
						</label>
					)}
				</Toolbar>
			)}
			<Rows
				label={account ? "Accounts" : "Funds"}
				rows={listed}
				id={(row) => row.id}
				open={named}
				columns={columns}
				size={200}
				empty={
					words
						? "Nothing matches."
						: account
							? "No accounts yet. The standard chart has what most associations use, to change before it is saved."
							: "No funds yet. Most associations have an operating and a reserve fund."
				}
			/>
			{editing && (
				<FormDialog
					title={
						current
							? `${current.code} · ${current.name}`
							: account
								? "New account"
								: "New fund"
					}
					submit={current ? "Save" : account ? "Add account" : "Add fund"}
					close={() => setEditing(undefined)}
					save={(fields) => {
						const names = {
							code: text(fields, "code"),
							name: text(fields, "name"),
						};
						return save(
							current
								? {
										operation: "edit",
										entity,
										id: current.id,
										revision: current.revision,
										active: !fields.has("retired"),
										...names,
									}
								: { operation: entity, kind: text(fields, "kind"), ...names },
						);
					}}
				>
					<div className="grid grid-cols-[7rem_1fr] gap-3">
						<label>
							Code
							<input
								name="code"
								required
								maxLength={20}
								className={input}
								defaultValue={current?.code}
							/>
						</label>
						<label>
							Name
							<input
								name="name"
								required
								maxLength={120}
								className={input}
								defaultValue={current?.name}
							/>
						</label>
					</div>
					{current ? (
						<label className="flex items-center gap-2">
							<input
								type="checkbox"
								name="retired"
								defaultChecked={!current.active}
							/>
							Retired
							<Hint>
								A retired one takes no new entries. What was posted stays in the
								books and in every report.
							</Hint>
						</label>
					) : (
						<label className="block">
							Type
							<select name="kind" required defaultValue="" className={input}>
								<option disabled value="">
									Choose
								</option>
								{Object.entries(kinds).map(([key, label]) => (
									<option key={key} value={key}>
										{label}
									</option>
								))}
							</select>
						</label>
					)}
					{current && <Reference id={current.id} />}
				</FormDialog>
			)}
		</>
	);
}
