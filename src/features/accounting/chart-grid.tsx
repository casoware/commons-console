import { type KeyboardEvent, useState } from "react";
import { type Change, Said } from "./parts";
import {
	accountKinds,
	bankKinds,
	changeSchema,
	fundKinds,
	type SetupChange,
} from "./setup";
import { saveSetup } from "./setup.functions";
import { starterAccounts, starterFunds } from "./starter";
import { button, primary } from "./style";
import type { PageProps } from "./workspace";

type Entity = "account" | "fund";
type Row = {
	key: string;
	// A record that is there already, as it was read.
	known?: { id: string; revision: number };
	code: string;
	name: string;
	kind: string;
	active: boolean;
	bank: string;
};
const same = (a: Row, b?: Row) =>
	!!b &&
	a.code.trim() === b.code &&
	a.name.trim() === b.name &&
	a.active === b.active &&
	a.bank === b.bank;
const blank = (): Row => ({
	key: crypto.randomUUID(),
	code: "",
	name: "",
	kind: "",
	active: true,
	bank: "",
});
const filled = (row: Row) =>
	!!(row.known || row.code.trim() || row.name.trim());
/** Enter goes down the column, as in a sheet. */
export function down(event: KeyboardEvent<HTMLElement>) {
	if (event.key !== "Enter" || !(event.target instanceof HTMLInputElement))
		return;
	event.preventDefault();
	const cell = event.target.closest("td");
	const next = cell?.parentElement?.nextElementSibling;
	next?.children[cell?.cellIndex ?? 0]
		?.querySelector<HTMLElement>("input,select")
		?.focus();
}

/**
 * The chart of accounts or the funds as a table to fill in, saved together. With
 * `starter` it begins with what most associations use, and with the funds too
 * if there are none.
 */
export function ChartGrid({
	setup,
	figures,
	entity,
	starter,
	change,
	close,
}: Pick<PageProps, "setup" | "figures"> & {
	entity: Entity;
	starter: boolean;
	change: Change;
	// Whether something was saved.
	close: (saved: boolean) => void;
}) {
	const known = (kind: Entity): Row[] =>
		(kind === "account" ? setup.accounts : setup.funds).map((row) => ({
			key: row.id,
			known: { id: row.id, revision: row.revision },
			code: row.code,
			name: row.name,
			kind: row.kind,
			active: row.active,
			bank: figures.banks.find((bank) => bank.accountId === row.id)?.kind ?? "",
		}));
	// As it was when the table opened. The server refuses a change to a record
	// that somebody else changed meanwhile.
	const [before] = useState(() => ({
		account: known("account"),
		fund: known("fund"),
	}));
	const [rows, setRows] = useState(() => {
		const start = (kind: Entity): Row[] =>
			starter && !before[kind].length
				? (kind === "account" ? starterAccounts : starterFunds).map((row) => ({
						...blank(),
						bank: "",
						...row,
					}))
				: before[kind];
		return {
			account: entity === "account" ? start("account") : [],
			fund:
				entity === "fund" || (starter && !before.fund.length)
					? start("fund")
					: [],
		};
	});
	const [error, setError] = useState("");
	const changed = (kind: Entity) =>
		rows[kind].filter(
			(row) =>
				filled(row) &&
				!same(
					row,
					before[kind].find((one) => one.key === row.key),
				),
		);
	const counts = (["fund", "account"] as const).flatMap((kind) => {
		const count = changed(kind).length;
		return count ? [`${count} ${kind}${count === 1 ? "" : "s"}`] : [];
	});
	const set = (kind: Entity, key: string, value: Partial<Row>) => {
		setError("");
		setRows({
			...rows,
			[kind]: rows[kind].map((row) =>
				row.key === key ? { ...row, ...value } : row,
			),
		});
	};
	const save = async () => {
		const ready = (kind: Entity) =>
			changed(kind).map((row) => ({
				code: row.code,
				name: row.name,
				kind: row.kind,
				active: row.active,
				record: row.known,
			}));
		const input = {
			operation: "chart",
			funds: ready("fund"),
			accounts: ready("account").map((row, index) => {
				const { bank, key } = changed("account")[index];
				const held = before.account.find((one) => one.key === key)?.bank;
				return { ...row, ...(bank && !held ? { bank } : {}) };
			}),
		};
		const parsed = changeSchema.safeParse(input);
		if (!parsed.success) {
			const [list, index] = parsed.error.issues[0]?.path ?? [];
			const row =
				(list === "funds" || list === "accounts") && typeof index === "number"
					? input[list][index]
					: undefined;
			setError(
				`${row ? `Check the row “${[row.code, row.name].filter(Boolean).join(" · ")}”. ` : ""}Every row needs a code, a name and a type. A code takes letters, digits, dots and hyphens.`,
			);
			return;
		}
		const done = await change.run(
			() => saveSetup({ data: parsed.data as SetupChange }),
			"Saved.",
		);
		if (done) close(true);
	};
	const table = (kind: Entity) => {
		const account = kind === "account";
		const kinds: Record<string, string> = account ? accountKinds : fundKinds;
		const label = account ? "Accounts" : "Funds";
		return (
			<section key={kind} className="space-y-2">
				{rows.fund.length > 0 && rows.account.length > 0 && (
					<h2 className="text-base font-semibold">{label}</h2>
				)}
				<div className="overflow-x-auto">
					<table
						aria-label={label}
						className="rows w-full min-w-[38rem] text-sm"
						onKeyDown={down}
					>
						<thead>
							<tr>
								<th className="w-28">Code</th>
								<th>Name</th>
								<th className="w-56">Type</th>
								{account && (
									<th
										className="w-36"
										title="An account at the bank gets a register, bank lines and reconciliations"
									>
										At the bank
									</th>
								)}
								<th className="w-20">{before[kind].length ? "Retired" : ""}</th>
							</tr>
						</thead>
						<tbody>
							{rows[kind].map((row, index) => {
								const name = row.name || row.code || `row ${index + 1}`;
								const field = "field my-0.5 min-h-9 w-full";
								const held = before.account.find(
									(one) => one.key === row.key,
								)?.bank;
								return (
									<tr key={row.key}>
										<td>
											<input
												aria-label={`Code, ${name}`}
												className={field}
												maxLength={20}
												value={row.code}
												onChange={(event) =>
													set(kind, row.key, { code: event.target.value })
												}
											/>
										</td>
										<td>
											<input
												aria-label={`Name, ${name}`}
												className={`${field} min-w-44`}
												maxLength={120}
												value={row.name}
												onChange={(event) =>
													set(kind, row.key, { name: event.target.value })
												}
											/>
										</td>
										<td>
											{row.known ? (
												kinds[row.kind]
											) : (
												<select
													aria-label={`Type, ${name}`}
													className={field}
													value={row.kind}
													onChange={(event) =>
														set(kind, row.key, {
															kind: event.target.value,
															bank: "",
														})
													}
												>
													<option value="" disabled>
														Choose
													</option>
													{Object.entries(kinds).map(([key, text]) => (
														<option key={key} value={key}>
															{text}
														</option>
													))}
												</select>
											)}
										</td>
										{account && (
											<td>
												{held
													? bankKinds[held as keyof typeof bankKinds]
													: row.kind === "asset" &&
														row.active && (
															<select
																aria-label={`At the bank, ${name}`}
																className={field}
																value={row.bank}
																onChange={(event) =>
																	set(kind, row.key, {
																		bank: event.target.value,
																	})
																}
															>
																<option value="">No</option>
																{Object.entries(bankKinds).map(
																	([key, text]) => (
																		<option key={key} value={key}>
																			{text}
																		</option>
																	),
																)}
															</select>
														)}
											</td>
										)}
										<td className="text-center">
											{row.known ? (
												<input
													type="checkbox"
													aria-label={`Retired, ${name}`}
													checked={!row.active}
													onChange={(event) =>
														set(kind, row.key, {
															active: !event.target.checked,
														})
													}
												/>
											) : (
												<button
													type="button"
													className="icon-button"
													aria-label={`Leave out ${name}`}
													title="Leave out"
													onClick={() =>
														setRows({
															...rows,
															[kind]: rows[kind].filter(
																(one) => one.key !== row.key,
															),
														})
													}
												>
													×
												</button>
											)}
										</td>
									</tr>
								);
							})}
						</tbody>
					</table>
				</div>
				<button
					type="button"
					className="text-sm underline"
					onClick={() => setRows({ ...rows, [kind]: [...rows[kind], blank()] })}
				>
					{account ? "Add an account" : "Add a fund"}
				</button>
			</section>
		);
	};
	return (
		<>
			<div className="sticky top-(--below-bar) z-10 flex flex-wrap items-center gap-2 border-y bg-background py-2">
				<span className="mr-auto">
					{counts.length
						? `${counts.join(" and ")} ${starter ? "to add" : "changed"}`
						: "Nothing changed yet"}
				</span>
				<button type="button" className={button} onClick={() => close(false)}>
					{counts.length ? "Discard" : "Close"}
				</button>
				<button
					type="button"
					className={primary}
					disabled={!counts.length || change.busy}
					onClick={save}
				>
					Save all
				</button>
			</div>
			{error && (
				<p role="alert" className="border-l-4 border-destructive px-3 py-1">
					{error}
				</p>
			)}
			<Said change={change} />
			{(entity === "account"
				? (["fund", "account"] as const)
				: ["fund" as const]
			)
				.filter((kind) => kind === entity || rows[kind].length > 0)
				.map(table)}
		</>
	);
}
