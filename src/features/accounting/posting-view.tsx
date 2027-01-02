import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { PageHeader, Toolbar } from "#/components/section";
import { RecordLink } from "#/features/references/reference";
import { useSetupSave } from "./chart-view";
import { books, Failed, FormDialog, loading, text } from "./parts";
import {
	needed,
	type PostingEvent,
	postingEvents,
	postingGaps,
} from "./posting";
import { accountKinds, type Purpose, purposes } from "./setup";
import { getPosting } from "./setup.functions";
import { input } from "./style";
import type { PageProps } from "./workspace";

/** What the application posts by itself, and the accounts it uses for it. */
export function Posting({ setup, figures, scope, open }: PageProps) {
	const query = useQuery({
		queryKey: [books, "posting", scope],
		queryFn: () => getPosting(),
		retry: false,
	});
	const [chosen, setChosen] = useState("");
	const [editing, setEditing] = useState<Purpose>();
	const save = useSetupSave();
	const funds = setup.funds.filter((fund) => fund.active);
	const fund = funds.find((row) => row.id === chosen) ?? funds[0];
	if (!fund)
		return (
			<>
				<PageHeader />
				<p>
					Add a fund first.{" "}
					<button
						type="button"
						className="underline"
						onClick={() => open("funds")}
					>
						Funds
					</button>
				</p>
			</>
		);
	const mapping = (purpose: Purpose) =>
		setup.mappings.find(
			(row) => row.fundId === fund.id && row.purpose === purpose,
		);
	const account = (purpose: Purpose) =>
		setup.accounts.find((row) => row.id === mapping(purpose)?.accountId);
	const online = query.data?.online ?? false;
	const uses = figures.uses[fund.id];
	const side = (event: PostingEvent, sides: PostingEvent["debit"]) =>
		sides.map((one) => {
			if (typeof one !== "string")
				return (
					<div key={one.from} className="min-h-8 py-1.5 text-muted-foreground">
						{one.from}
					</div>
				);
			const now = account(one);
			const missing = !now && needed(event, one, uses, online);
			const label = now
				? `${now.code} · ${now.name}`
				: missing
					? "Choose account"
					: "Not set, not needed yet";
			return setup.settings.editable ? (
				<button
					key={one}
					type="button"
					title={`${purposes[one][0]}. Choose another account.`}
					className={`block min-h-8 text-left underline decoration-dotted underline-offset-4 ${now ? "" : missing ? "font-semibold text-destructive" : "text-muted-foreground"}`}
					onClick={() => setEditing(one)}
				>
					{label}
				</button>
			) : (
				<div
					key={one}
					className={`min-h-8 py-1.5 ${now ? "" : missing ? "text-destructive" : "text-muted-foreground"}`}
				>
					{missing ? "Not chosen" : label}
				</div>
			);
		});
	const gaps = postingGaps(
		setup.mappings.filter((row) => row.fundId === fund.id),
		uses,
		online,
	).size;
	const current = editing && mapping(editing);
	const users = postingEvents.filter((event) =>
		[...event.debit, ...event.credit].includes(editing ?? "cash"),
	);
	return (
		<>
			<PageHeader
				detail={
					gaps > 0 && (
						<span className="text-destructive">
							{gaps === 1
								? "One account is missing. What needs it cannot be posted."
								: `${gaps} accounts are missing. What needs them cannot be posted.`}
						</span>
					)
				}
			/>
			{funds.length > 1 && (
				<Toolbar label="Fund" className="pb-2">
					<label className="flex items-center gap-2">
						Fund
						<select
							className="field min-h-9"
							value={fund.id}
							onChange={(event) => setChosen(event.target.value)}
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
			{query.isError ? (
				<Failed error={query.error} />
			) : query.isPending ? (
				loading
			) : (
				<div className="overflow-x-auto">
					<table className="rows w-full text-sm">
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
									(event) => event.needs !== "transfers" || funds.length > 1,
								)
								.map((event) => {
									const example = query.data.examples.find(
										(row) => row.event === event.id && row.fundId === fund.id,
									);
									return (
										<tr key={event.id} className="align-top">
											<td className="w-2/5">
												<div className="py-1">
													<strong className="font-medium">{event.title}</strong>
													<div className="text-muted-foreground">
														{event.what}
														{event.online &&
															!online &&
															" Only for payments online, which are not set up."}
													</div>
												</div>
											</td>
											<td>{side(event, event.debit)}</td>
											<td>{side(event, event.credit)}</td>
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
			)}
			{editing && (
				<FormDialog
					title={`${purposes[editing][0]} · ${fund.name}`}
					submit="Save"
					close={() => setEditing(undefined)}
					save={(fields) =>
						save({
							operation: "map",
							purpose: editing,
							fundId: fund.id,
							accountId: text(fields, "account") || null,
							revision: current?.revision ?? 0,
						})
					}
				>
					<label className="block">
						Account
						<select
							name="account"
							className={input}
							defaultValue={current?.accountId ?? ""}
						>
							<option value="">Not chosen</option>
							{setup.accounts
								.filter(
									(row) =>
										row.active &&
										row.kind === purposes[editing][1] &&
										(editing === "cash" ||
											!figures.banks.some((bank) => bank.accountId === row.id)),
								)
								.map((row) => (
									<option key={row.id} value={row.id}>
										{row.code} · {row.name}
									</option>
								))}
						</select>
					</label>
					<p className="text-muted-foreground">
						Any active account of the type{" "}
						{accountKinds[purposes[editing][1]].toLowerCase()} fits, except a
						bank account. Used for{" "}
						{users.map((event) => event.title.toLowerCase()).join(", ")}.
					</p>
					<p className="text-muted-foreground">
						This counts for entries from now on. Posted entries keep their
						account, so move a balance that is left in the old one with an entry
						of its own.
					</p>
				</FormDialog>
			)}
		</>
	);
}
