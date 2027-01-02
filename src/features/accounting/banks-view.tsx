import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { Dialog } from "#/components/dialog";
import { Hint } from "#/components/hint";
import { PageHeader } from "#/components/section";
import { fileOf } from "#/features/references/names";
import { FeedSetup, moment } from "./feed-view";
import type { Finance } from "./finance";
import { getFinance, saveFinance } from "./finance.functions";
import { ImportLines } from "./import-view";
import {
	books,
	dollars,
	Failed,
	FormDialog,
	loading,
	Said,
	text,
	useChange,
	useDialogSave,
} from "./parts";
import { Rows } from "./rows";
import { StillMissing } from "./setup-steps";
import { input, primary } from "./style";
import type { Figures, PageProps } from "./workspace";

type Bank = Figures["banks"][number];
const outcomes = {
	new: "new",
	existing: "already held",
	advanced: "now posted",
	review: "possible copies",
};
const sources = { csv: "CSV file", ofx: "OFX file", feed: "Bank feed" };

/** The bank accounts, where their lines come from, and what came when. */
export function Banks(props: PageProps) {
	const { setup, figures, scope, at, open } = props;
	const query = useQuery({
		queryKey: [books, "finance", scope],
		queryFn: () => getFinance(),
		retry: false,
	});
	const [editing, setEditing] = useState<Bank | "new">();
	// The bank pages link to the import of an account.
	const [importing, setImporting] = useState(() =>
		at.show === "import" && figures.access.correct
			? figures.banks.find((bank) => bank.code === at.bank)
			: undefined,
	);
	const save = useDialogSave();
	const change = useChange();
	const may = figures.access.correct;
	const free = setup.accounts.filter(
		(row) =>
			row.active &&
			row.kind === "asset" &&
			!figures.banks.some((bank) => bank.accountId === row.id),
	);
	const current = editing === "new" ? undefined : editing;
	return (
		<>
			<PageHeader>
				{may && (
					<button
						type="button"
						className={primary}
						onClick={() => setEditing("new")}
					>
						New bank account
					</button>
				)}
			</PageHeader>
			<StillMissing {...props} />
			<Rows
				label="Bank accounts"
				rows={figures.banks}
				id={(row) => row.id}
				empty="No bank accounts yet. Add one for each account at the bank."
				columns={[
					{
						title: "Account",
						value: (row) => row.code,
						grows: true,
						show: (row) => (
							<div className="py-1">
								<span className="font-medium">
									{row.code} · {row.name}
								</span>
								<div className="text-xs text-muted-foreground">
									{[
										row.kind === "checking" ? "Checking" : "Savings",
										row.institution,
										row.lastDigits && `ends in ${row.lastDigits}`,
									]
										.filter(Boolean)
										.join(" · ")}
								</div>
							</div>
						),
					},
					{
						title: "Lines come from",
						value: (row) => (row.fed ? "Bank feed" : "Files or by hand"),
						wide: true,
					},
					{
						title: "Newest line",
						value: (row) => row.lastLine ?? "–",
						wide: true,
					},
					{
						title: "In the books",
						value: (row) => row.balance,
						show: (row) => dollars(row.balance),
						amount: true,
					},
					{
						title: "Actions",
						value: () => "",
						fixed: true,
						show: (row) =>
							may && (
								<div className="flex flex-wrap justify-end gap-x-3 whitespace-nowrap max-sm:flex-col">
									<button
										type="button"
										className="min-h-8 underline"
										onClick={() => setEditing(row)}
									>
										Edit
									</button>
									<button
										type="button"
										className="min-h-8 underline"
										title="For a bank that offers its lines as a CSV or OFX file. A PDF statement belongs to a reconciliation."
										onClick={() => setImporting(row)}
									>
										Import lines from a file
									</button>
								</div>
							),
					},
				]}
			/>
			{may && figures.banks.length > 0 && (
				<label className="flex items-center gap-2 text-sm">
					<input
						type="checkbox"
						checked={figures.matching.active}
						disabled={change.busy || !figures.access.post}
						onChange={(event) =>
							void change.run(
								() =>
									saveFinance({
										data: { action: "matching", active: event.target.checked },
									}),
								event.target.checked
									? "On. What was clear is matched."
									: "Off. Every line waits for a person.",
							)
						}
					/>
					Match clear lines automatically
					<Hint>
						Clear matches are made as soon as lines or entries arrive. Fees and
						interest of the bank, and lines with a rule that says so, are
						recorded. Each can be undone under Bank, Done. Turned off, every
						line waits until somebody accepts it.
					</Hint>
				</label>
			)}
			<Said change={change} />
			{query.isError ? (
				<Failed error={query.error} />
			) : query.isPending ? (
				loading
			) : (
				<>
					{may && <FeedSetup {...props} data={query.data} />}
					<History
						data={query.data}
						banks={figures.banks}
						zone={figures.zone}
						may={figures.access.export}
					/>
				</>
			)}
			{importing && query.data && (
				<Dialog
					wide
					title={`Import lines · ${importing.name}`}
					close={() => setImporting(undefined)}
				>
					<ImportLines
						bankId={importing.id}
						imports={query.data.imports}
						close={() => setImporting(undefined)}
					/>
				</Dialog>
			)}
			{editing && (
				<FormDialog
					title={current ? current.name : "New bank account"}
					submit={current ? "Save" : "Add bank account"}
					disabled={!current && !free.length}
					close={() => setEditing(undefined)}
					save={(fields) => {
						const identity = {
							institution: text(fields, "institution") || null,
							lastDigits: text(fields, "digits") || null,
						};
						return save(() =>
							saveFinance({
								data: current
									? { action: "identify", bankId: current.id, ...identity }
									: {
											action: "bank",
											accountId: text(fields, "account"),
											kind:
												text(fields, "kind") === "savings"
													? "savings"
													: "checking",
											zeroOpeningOn: text(fields, "opened") || undefined,
											...identity,
										},
							}),
						);
					}}
				>
					{!current &&
						(free.length ? (
							<>
								<label className="block">
									Account in the books
									<select
										name="account"
										required
										className={input}
										defaultValue=""
									>
										<option value="" disabled>
											Choose
										</option>
										{free.map((row) => (
											<option key={row.id} value={row.id}>
												{row.code} · {row.name}
											</option>
										))}
									</select>
								</label>
								<label className="block">
									Type
									<select name="kind" className={input}>
										<option value="checking">Checking</option>
										<option value="savings">Savings</option>
									</select>
								</label>
							</>
						) : (
							<p>
								Every asset account is a bank account already.{" "}
								<button
									type="button"
									className="underline"
									onClick={() => open("accounts")}
								>
									Add one to the chart of accounts
								</button>{" "}
								first.
							</p>
						))}
					<div className="grid grid-cols-[1fr_8rem] gap-3">
						<label>
							Bank
							<input
								name="institution"
								maxLength={120}
								className={input}
								defaultValue={current?.institution ?? ""}
							/>
						</label>
						<label>
							Last digits
							<input
								name="digits"
								inputMode="numeric"
								pattern="[0-9]{3,4}"
								title="The last three or four digits of the account number"
								className={input}
								defaultValue={current?.lastDigits ?? ""}
							/>
						</label>
					</div>
					{!current && (
						<label className="block">
							Opened with nothing in it on
							<Hint>
								Only for a new account at the bank. For any other, leave this
								empty and post an opening balance under Transactions.
							</Hint>
							<input type="date" name="opened" className={input} />
						</label>
					)}
				</FormDialog>
			)}
		</>
	);
}

/** What was read, and when. */
function History({
	data,
	banks,
	zone,
	may,
}: {
	data: Finance;
	banks: Bank[];
	zone: string;
	may: boolean;
}) {
	const rows = data.imports;
	if (!rows.length) return null;
	return (
		<section className="space-y-2">
			<h2 className="text-base font-semibold">What arrived</h2>
			<Rows
				label="What arrived"
				size={20}
				rows={rows}
				id={(row) => row.id}
				empty=""
				columns={[
					{
						title: "When",
						value: (row) => row.createdAt.toISOString(),
						show: (row) => moment(row.createdAt, zone),
					},
					{
						title: "Account",
						value: (row) =>
							banks.find((bank) => bank.id === row.bankId)?.name ?? "",
						grows: true,
					},
					{ title: "From", value: (row) => sources[row.format], wide: true },
					{
						title: "Lines",
						value: (row) => row.rowCount,
						amount: true,
						show: (row) => {
							const counts: Partial<Record<keyof typeof outcomes, number>> = {};
							for (const { importId, outcome } of data.observations)
								if (importId === row.id)
									counts[outcome] = (counts[outcome] ?? 0) + 1;
							const said = (
								Object.entries(counts) as [keyof typeof outcomes, number][]
							)
								.map(([key, n]) => `${n} ${outcomes[key]}`)
								.join(", ");
							return <span title={said}>{said || row.rowCount}</span>;
						},
					},
					{
						title: "Net",
						value: (row) => row.totalCents,
						show: (row) => dollars(row.totalCents),
						amount: true,
						wide: true,
					},
					{
						title: "File",
						value: () => "",
						fixed: true,
						wide: true,
						show: (row) =>
							may &&
							row.format !== "feed" && (
								<a href={fileOf("statements", row.id)} className="underline">
									Original
								</a>
							),
					},
				]}
			/>
		</section>
	);
}
