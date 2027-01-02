import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { Hint } from "#/components/hint";
import { PageHeader, Toolbar } from "#/components/section";
import { total } from "#/features/billing/model";
import { RecordLink } from "#/features/references/reference";
import { books, Failed, loading, Said, useChange } from "./parts";
import {
	obviousAccount,
	type PostingEvent,
	postingEvents,
	postingPurposes,
} from "./posting";
import { accountKinds, type Purpose, purposes } from "./setup";
import { getPosting, saveSetup } from "./setup.functions";
import { lacking, StillMissing } from "./setup-steps";
import { button, primary } from "./style";
import type { PageProps } from "./workspace";

const cellOf = (fundId: string, purpose: Purpose) => `${fundId}/${purpose}`;
const usedFor = (purpose: Purpose) =>
	postingEvents
		.filter((event) => [...event.debit, ...event.credit].includes(purpose))
		.map((event) => event.title)
		.join(", ");

/** What the application posts by itself, and the accounts it uses for it. */
export function Posting(props: PageProps) {
	const { setup, figures, scope, at, open } = props;
	const query = useQuery({
		queryKey: [books, "posting", scope],
		queryFn: () => getPosting(),
		retry: false,
	});
	const change = useChange();
	const online = query.data?.online ?? false;
	const gaps = new Map(
		lacking(props, online).map((row) => [row.fund.id, row.gaps]),
	);
	const funds = setup.funds.filter((fund) => fund.active);
	const mapping = (fundId: string, purpose: Purpose) =>
		setup.mappings.find(
			(row) => row.fundId === fundId && row.purpose === purpose,
		);
	/** The obvious account for everything that is missing. */
	const fitting = () =>
		Object.fromEntries(
			funds.flatMap((fund) =>
				[...(gaps.get(fund.id) ?? [])].flatMap((purpose) => {
					const id = obviousAccount(
						purpose,
						setup.accounts,
						setup.mappings,
						figures.banks,
					);
					return id ? [[cellOf(fund.id, purpose), id]] : [];
				}),
			),
		);
	// What was chosen and is not saved. A new chart comes here to be filled in.
	const [typed, setTyped] = useState<Record<string, string>>(() =>
		at.show === "fill" && setup.settings.editable ? fitting() : {},
	);
	const [shown, setShown] = useState("");
	if (!funds.length || !setup.accounts.length)
		return (
			<>
				<PageHeader />
				<StillMissing {...props} />
				<p>
					Add accounts and a fund first.{" "}
					<button
						type="button"
						className="underline"
						onClick={() => open(setup.accounts.length ? "funds" : "accounts")}
					>
						{setup.accounts.length ? "Funds" : "Chart of accounts"}
					</button>
				</p>
			</>
		);
	const editable = setup.settings.editable;
	const value = (fundId: string, purpose: Purpose) =>
		typed[cellOf(fundId, purpose)] ?? mapping(fundId, purpose)?.accountId ?? "";
	const maps = funds.flatMap((fund) =>
		postingPurposes.flatMap((purpose) => {
			const now = mapping(fund.id, purpose);
			const next = typed[cellOf(fund.id, purpose)];
			return next === undefined || next === (now?.accountId ?? "")
				? []
				: [
						{
							fundId: fund.id,
							purpose,
							accountId: next || null,
							revision: now?.revision ?? 0,
						},
					];
		}),
	);
	const missing = total(
		funds.map(
			(fund) =>
				[...(gaps.get(fund.id) ?? [])].filter(
					(purpose) => !value(fund.id, purpose),
				).length,
		),
	);
	const proposed = fitting();
	const fund = funds.find((row) => row.id === shown) ?? funds[0];
	const name = (accountId: string) => {
		const row = setup.accounts.find((one) => one.id === accountId);
		return row ? `${row.code} · ${row.name}` : "";
	};
	const side = (sides: PostingEvent["debit"]) =>
		sides.map((one) =>
			typeof one !== "string" ? (
				<div key={one.from} className="text-muted-foreground">
					{one.from}
				</div>
			) : (
				<div key={one}>
					{name(mapping(fund.id, one)?.accountId ?? "") || (
						<span className="text-muted-foreground">
							{purposes[one][0]}: not chosen
						</span>
					)}
				</div>
			),
		);
	return (
		<>
			<PageHeader
				detail={
					missing > 0 && (
						<span className="text-destructive">
							{missing === 1
								? "One account is missing. What needs it cannot be posted."
								: `${missing} accounts are missing. What needs them cannot be posted.`}
						</span>
					)
				}
			>
				{editable &&
					Object.keys(proposed).some((key) => typed[key] === undefined) && (
						<button
							type="button"
							className={button}
							title="Chooses the account that is the obvious one. Nothing is saved yet."
							onClick={() => setTyped({ ...proposed, ...typed })}
						>
							Fill in what fits
						</button>
					)}
			</PageHeader>
			<StillMissing {...props} />
			{query.isError ? (
				<Failed error={query.error} />
			) : query.isPending ? (
				loading
			) : (
				<>
					<form
						className="space-y-3"
						onSubmit={async (event) => {
							event.preventDefault();
							const done = await change.run(
								() => saveSetup({ data: { operation: "map", maps } }),
								"Saved. This counts for entries from now on.",
							);
							if (done) setTyped({});
						}}
					>
						{maps.length > 0 && (
							<div className="sticky top-(--below-bar) z-10 flex flex-wrap items-center gap-2 border-y bg-background py-2">
								<span className="mr-auto">
									{maps.length === 1
										? "1 account chosen, not saved yet"
										: `${maps.length} accounts chosen, not saved yet`}
								</span>
								<button
									type="button"
									className={button}
									onClick={() => setTyped({})}
								>
									Discard
								</button>
								<button
									type="submit"
									className={primary}
									disabled={change.busy}
								>
									Save all
								</button>
							</div>
						)}
						<Said change={change} />
						<div className="overflow-x-auto">
							<table
								aria-label="Accounts for automatic posting"
								className="rows w-full text-sm"
							>
								<thead>
									<tr>
										<th>
											Account for
											<Hint>
												Any active account of the type fits, except a bank
												account. Funds can share one. Posted entries keep their
												account, so move a balance that is left in an old one
												with an entry of its own.
											</Hint>
										</th>
										{funds.map((row) => (
											<th key={row.id}>{row.name}</th>
										))}
									</tr>
								</thead>
								<tbody>
									{postingPurposes
										.filter(
											(purpose) => purpose !== "balance" || funds.length > 1,
										)
										.map((purpose) => (
											<tr key={purpose}>
												<td className="min-w-40">
													<div className="py-1">
														{purposes[purpose][0]}
														<div className="text-xs text-muted-foreground">
															{accountKinds[purposes[purpose][1]]} ·{" "}
															{usedFor(purpose)}
														</div>
													</div>
												</td>
												{funds.map((row) => {
													const now = value(row.id, purpose);
													const lacks = !now && gaps.get(row.id)?.has(purpose);
													return (
														<td key={row.id} className="min-w-48">
															{editable ? (
																<select
																	aria-label={`${purposes[purpose][0]}, ${row.name}`}
																	className={`field min-h-9 w-full ${lacks ? "border-destructive" : now ? "" : "text-muted-foreground"}`}
																	value={now}
																	onChange={(event) =>
																		setTyped({
																			...typed,
																			[cellOf(row.id, purpose)]:
																				event.target.value,
																		})
																	}
																>
																	<option value="">
																		{lacks
																			? "Choose account"
																			: "Not needed yet"}
																	</option>
																	{setup.accounts
																		.filter(
																			(one) =>
																				one.active &&
																				one.kind === purposes[purpose][1] &&
																				!figures.banks.some(
																					(bank) => bank.accountId === one.id,
																				),
																		)
																		.map((one) => (
																			<option key={one.id} value={one.id}>
																				{one.code} · {one.name}
																			</option>
																		))}
																</select>
															) : (
																name(now) || (
																	<span
																		className={
																			lacks
																				? "text-destructive"
																				: "text-muted-foreground"
																		}
																	>
																		{lacks ? "Not chosen" : "Not needed yet"}
																	</span>
																)
															)}
														</td>
													);
												})}
											</tr>
										))}
								</tbody>
							</table>
						</div>
					</form>
					<section className="space-y-2 pt-4">
						<h2 className="text-base font-semibold">What is posted</h2>
						{funds.length > 1 && (
							<Toolbar label="Fund" className="pb-2">
								<label className="flex items-center gap-2">
									Fund
									<select
										className="field min-h-9"
										value={fund.id}
										onChange={(event) => setShown(event.target.value)}
									>
										{funds.map((row) => (
											<option key={row.id} value={row.id}>
												{row.code} · {row.name}
											</option>
										))}
									</select>
								</label>
							</Toolbar>
						)}
						<div className="overflow-x-auto">
							<table
								aria-label="What is posted"
								className="rows w-full text-sm"
							>
								<thead>
									<tr>
										<th>What happens</th>
										<th>Debit</th>
										<th>Credit</th>
										<th className="max-md:hidden">Example</th>
									</tr>
								</thead>
								<tbody>
									{postingEvents
										.filter(
											(event) =>
												event.needs !== "transfers" || funds.length > 1,
										)
										.map((event) => {
											const example = query.data.examples.find(
												(row) =>
													row.event === event.id && row.fundId === fund.id,
											);
											return (
												<tr key={event.id} className="align-top">
													<td className="w-2/5">
														<div className="py-1">
															<strong className="font-medium">
																{event.title}
															</strong>
															<div className="text-muted-foreground">
																{event.what}
																{event.online &&
																	!online &&
																	" Only for payments online, which are not set up."}
															</div>
														</div>
													</td>
													<td className="py-1.5">{side(event.debit)}</td>
													<td className="py-1.5">{side(event.credit)}</td>
													<td className="max-md:hidden">
														{example ? (
															<RecordLink
																id={example.entryId}
																className="underline"
																title="Open the newest entry of this kind"
															>
																{example.reference}
															</RecordLink>
														) : (
															<span className="text-muted-foreground">
																None yet
															</span>
														)}
													</td>
												</tr>
											);
										})}
								</tbody>
							</table>
						</div>
					</section>
				</>
			)}
		</>
	);
}
