import { useState } from "react";
import { formatAmount } from "../accounting/journal";
import { button, input, primary } from "../accounting/style";
import { shortAddress } from "../properties/address";
import { card, type Data, dollars, grid, small, text } from "./fields";
import { categories, stated, strategies } from "./history-model";
import { uses } from "./input";
import type { loadArchive } from "./migration.functions";
import { type Act, Agreement, Summary } from "./rehearsal";

type Archive = Awaited<ReturnType<typeof loadArchive>>;
type Run = Archive["runs"][number];
const day = (value: Date | string) =>
	new Date(value).toLocaleString("en-US", {
		dateStyle: "medium",
		timeStyle: "short",
	});

export function Unowned({ homes }: { homes: Data["unowned"] }) {
	if (!homes.length) return null;
	return (
		<details className={card}>
			<summary className="cursor-pointer font-semibold">
				Homes with no current owner · {homes.length}
			</summary>
			<ul className="mt-2 divide-y">
				{homes.map((home) => (
					<li key={home.id} className="py-2">
						<a
							className="text-primary underline"
							href={`/app/properties?property=${home.id}`}
						>
							{home.street}
						</a>{" "}
						<span className={small}>Lot ID {home.lot}</span>
					</li>
				))}
			</ul>
		</details>
	);
}

// Closes the opening: every balance is typed from the outside statements and
// must equal the ledger.
export function Opening({ archive, act }: { archive: Archive; act: Act }) {
	const { opening, basis, balances } = archive;
	const [notice, setNotice] = useState("");
	const [dates, setDates] = useState<Record<string, string>>({});
	if (opening)
		return (
			<section className={card}>
				<h2 className="font-semibold">Opening complete</h2>
				<p>
					{strategies[opening.strategy]} at {opening.cutover} · Declared{" "}
					{day(opening.createdAt)} · {opening.agreement}
				</p>
				{opening.controls
					.filter((c) => c.asOf && c.asOf < opening.cutover)
					.map((c) => (
						<p key={`${c.fund} ${c.account}`}>
							Account {c.account}, fund {c.fund}: accepted with a statement from{" "}
							{c.asOf}, older than the cutover.
						</p>
					))}
			</section>
		);
	if (!basis) return null;
	const asked = balances.filter((b) => stated(basis.strategy, b.kind));
	const older = asked.filter((b) => {
		const from = dates[`${b.fund} ${b.account}`];
		return b.bank && from && from < basis.cutover;
	});
	return (
		<details className={card}>
			<summary className="cursor-pointer font-semibold">
				Declare the opening complete
			</summary>
			<p className="mt-2">
				{strategies[basis.strategy]} at {basis.cutover}. You can import more
				worksheets until you declare the opening complete. After that, no batch
				can post and posted batches can no longer be undone.
			</p>
			{!archive.mayDeclare ? (
				<p>An officer with accounting access declares the opening.</p>
			) : !asked.length ? (
				<p>No balances are posted yet.</p>
			) : (
				<form
					className="mt-3 grid gap-3"
					onSubmit={(event) => {
						event.preventDefault();
						const d = new FormData(event.currentTarget);
						const lines = asked.map((b) => ({
							fund: b.fund,
							account: b.account,
							cents: dollars(text(d, `${b.fund} ${b.account}`)),
							asOf: b.bank ? dates[`${b.fund} ${b.account}`] : undefined,
							// Liabilities, equity and income are entered as they are stated.
							sign: ["asset", "expense"].includes(b.kind) ? 1n : -1n,
						}));
						if (lines.some((l) => l.cents === null))
							return setNotice("Enter every balance in dollars and cents.");
						setNotice("");
						void act({
							kind: "declare",
							...basis,
							agreement: text(d, "agreement"),
							lines: lines.map(({ fund, account, cents, asOf, sign }) => ({
								fund,
								account,
								cents: String((cents ?? 0n) * sign),
								...(asOf ? { asOf } : {}),
							})),
							...(older.length ? { accepted: true as const } : {}),
						});
					}}
				>
					<p className={small}>
						Take these from bank statements, the list of open charges and the
						earlier system's reports. Use a minus sign for a bank account that
						was overdrawn.
					</p>
					{archive.years.length > 0 && (
						<div className="overflow-x-auto">
							<table className="w-full max-w-xl tabular-nums">
								<caption className="text-left">
									Income and expense follow from the history. Compare them with
									the yearly reports of the earlier system.
								</caption>
								<thead>
									<tr className="border-b text-left">
										<th className="py-1 pr-3">Fiscal year ending</th>
										<th className="py-1 pr-3 text-right">Income</th>
										<th className="py-1 text-right">Expense</th>
									</tr>
								</thead>
								<tbody>
									{archive.years.map((year) => (
										<tr key={year.yearEnd} className="border-b">
											<td className="py-1 pr-3">{year.yearEnd}</td>
											<td className="py-1 pr-3 text-right">
												{formatAmount(BigInt(year.income))}
											</td>
											<td className="py-1 text-right">
												{formatAmount(BigInt(year.expense))}
											</td>
										</tr>
									))}
								</tbody>
							</table>
						</div>
					)}
					<div className={`${grid} lg:grid-cols-3`}>
						{asked.map((b) => {
							const id = `${b.fund} ${b.account}`;
							return (
								<div key={id} className="grid content-start gap-2">
									<label>
										{b.account} {b.name} · {b.fund}
										<input
											className={input}
											name={id}
											inputMode="decimal"
											required
										/>
									</label>
									{b.bank && (
										<label>
											Date of that bank statement
											<input
												className={input}
												type="date"
												required
												max={basis.cutover}
												value={dates[id] ?? ""}
												onChange={(e) =>
													setDates({ ...dates, [id]: e.target.value })
												}
											/>
										</label>
									)}
								</div>
							);
						})}
					</div>
					{older.length > 0 && (
						<div className="border-l-4 border-l-warning pl-3">
							<p>
								Older than the cutover of {basis.cutover}:{" "}
								{older.map((b) => `${b.account} ${b.name}`).join(", ")}. Money
								that moved after that statement is not confirmed by the bank.
							</p>
							<label>
								<input type="checkbox" required /> I accept the older balance
							</label>
						</div>
					)}
					<Agreement />
					{notice && <p role="alert">{notice}</p>}
					<button type="submit" className={`${primary} justify-self-start`}>
						Declare complete
					</button>
				</form>
			)}
		</details>
	);
}

export function Batches({
	archive,
	sources,
	act,
}: {
	archive: Archive;
	sources: Data["list"];
	act: Act;
}) {
	const { runs, latest, opening } = archive;
	const names = new Map(sources.map((s) => [s.id, `${s.label} · ${s.name}`]));
	return (
		<section className={card}>
			<h2 className="font-semibold">Import history</h2>
			{!runs.length && <p>Nothing is imported yet.</p>}
			<ul className="divide-y">
				{runs.map((run) => (
					<li key={run.id} className="grid gap-1 py-3">
						<p className="font-medium">
							{run.options.plan.type === "titles"
								? "Roster changes from deeds"
								: uses[run.options.plan.type]}{" "}
							· {day(run.createdAt)}
							{run.undoneAt && (
								<span className="ml-2 rounded-md border px-1.5 py-0.5 text-xs">
									Undone
								</span>
							)}
						</p>
						<p className={small}>
							<a
								className="underline"
								href={`/api/migration-source?id=${run.sourceId}`}
								download
							>
								{names.get(run.sourceId) ?? "Original"}
							</a>{" "}
							· {run.options.agreement}
						</p>
						<Summary totals={run.totals} />
						{run.undoneAt && (
							<p>
								Undone {day(run.undoneAt)} · {run.undoReason}
							</p>
						)}
						{run.id === latest && !(run.financial && opening) && (
							<Undo run={run} act={act} />
						)}
					</li>
				))}
			</ul>
		</section>
	);
}

function Undo({ run, act }: { run: Run; act: Act }) {
	return (
		<details>
			<summary className="cursor-pointer">Undo this batch</summary>
			<form
				className="mt-2 grid gap-2"
				onSubmit={(event) => {
					event.preventDefault();
					void act({
						kind: "undo",
						id: run.id,
						reason: text(new FormData(event.currentTarget), "reason"),
					});
				}}
			>
				<p>
					{run.options.plan.type === "fees"
						? "The entry of each deposit gets its own reversal on the original date. The payments lose their fee and stay as they were."
						: run.financial
							? "Each posting gets its own reversal on the original date. The invoices are voided and stay on record."
							: run.options.plan.type === "titles"
								? "The former owners come back. Sign-in access and automatic payments that ended do not: invite those people again."
								: "The records this batch added are removed."}{" "}
					Undo is refused if anything already depends on them.
				</p>
				<label>
					Reason
					<input className={input} name="reason" required maxLength={200} />
				</label>
				<button type="submit" className={`${button} justify-self-start`}>
					Undo batch
				</button>
			</form>
		</details>
	);
}

export function ArchiveSearch({
	archive,
	search,
	act,
}: {
	archive: Archive;
	search: (query: string) => void;
	act: Act;
}) {
	return (
		<section className={card}>
			<h2 className="font-semibold">Imported records</h2>
			<form
				onSubmit={(e) => {
					e.preventDefault();
					search(text(new FormData(e.currentTarget), "query"));
				}}
				className="flex flex-wrap items-end gap-2"
			>
				<label className="min-w-0 grow">
					Search by address, record ID, person or text
					<input className={input} name="query" maxLength={120} />
				</label>
				<button className={button} type="submit">
					Search
				</button>
			</form>
			{archive.rows.length === 100 && (
				<p className={small}>The first 100 matches. Search to narrow them.</p>
			)}
			{archive.rows.map((r) => (
				<details key={r.id}>
					<summary className="cursor-pointer">
						{[
							r.day,
							Object.hasOwn(categories, r.category)
								? categories[r.category as keyof typeof categories]
								: r.category[0].toUpperCase() + r.category.slice(1),
							r.street && shortAddress(r.street),
							r.label,
							r.cents !== null && formatAmount(r.cents),
							r.category === "request" && (r.resolvedAt ? "Resolved" : "Open"),
							r.undoneAt && "Undone",
						]
							.filter(Boolean)
							.join(" · ")}
					</summary>
					<div className="mt-2 grid gap-2 pl-4">
						{r.details && <p className="whitespace-pre-wrap">{r.details}</p>}
						<p className={small}>
							{[
								r.numbered && `Record ${r.external}`,
								!r.street && r.lot && `Lot ID ${r.lot}`,
								r.person && `Person ${r.person}`,
								`Row ${r.row} of the source`,
							]
								.filter(Boolean)
								.join(" · ")}
						</p>
						{r.attachmentId && (
							<a
								className="underline"
								href={`/api/migration-source?id=${r.attachmentId}`}
							>
								Download supporting file
							</a>
						)}
						{r.category === "request" &&
							!r.undoneAt &&
							(r.resolution ? (
								<p>{r.resolution}</p>
							) : (
								<form
									className="grid gap-2"
									onSubmit={(e) => {
										e.preventDefault();
										void act({
											kind: "resolve",
											id: r.id,
											reason: text(new FormData(e.currentTarget), "reason"),
										});
									}}
								>
									<label>
										Resolution
										<input
											name="reason"
											maxLength={200}
											required
											className={input}
										/>
									</label>
									<button
										className={`${button} justify-self-start`}
										type="submit"
									>
										Resolve request
									</button>
								</form>
							))}
					</div>
				</details>
			))}
		</section>
	);
}
