import { useQuery } from "@tanstack/react-query";
import {
	createFileRoute,
	useLocation,
	useNavigate,
} from "@tanstack/react-router";
import { type FormEvent, useEffect, useState } from "react";
import { type Column, Listing } from "#/components/listing";
import { PageHeader, Section, useWaiting } from "#/components/section";
import { FinanceView } from "#/features/accounting/finance-view";
import { Journal } from "#/features/accounting/journal-view";
import {
	accountKinds,
	changeSchema,
	fundKinds,
	purposeKeys,
	purposes,
} from "#/features/accounting/setup";
import { getSetup, saveSetup } from "#/features/accounting/setup.functions";
import {
	button,
	input,
	list,
	panel,
	primary,
} from "#/features/accounting/style";
import { Reports } from "#/features/reports/view";

export const Route = createFileRoute("/app/accounting")({
	component: Accounting,
	staticData: { section: true },
	validateSearch: (
		params: Record<string, unknown>,
	): {
		entry?: string;
		register?: string;
		section?: Name;
		show?: string;
	} => ({
		entry: typeof params.entry === "string" ? params.entry : undefined,
		register: typeof params.register === "string" ? params.register : undefined,
		// Earlier links named only the entry or the bank, or `review=1`.
		section:
			names.find((name) => name === params.section) ??
			(params.entry
				? "journal"
				: params.register
					? "registers"
					: params.review === 1
						? "review"
						: undefined),
		// What is picked within a section: a report, a state of the bank lines.
		show:
			typeof params.show === "string" ? params.show.slice(0, 80) : undefined,
	}),
});

type Setup = Awaited<ReturnType<typeof getSetup>>;
type Submit = (
	e: FormEvent<HTMLFormElement>,
	operation: Record<string, unknown>,
) => void;
type EditorProps = { setup: Setup; submit: Submit };
const names = [
	"review",
	"reconcile",
	"statements",
	"journal",
	"registers",
	"budgets",
	"reports",
	"close",
	"account",
	"fund",
	"map",
	"period",
] as const;
type Name = (typeof names)[number];
function Accounting() {
	const { user, access } = Route.useRouteContext();
	const search = Route.useSearch();
	const navigate = useNavigate();
	const record = useLocation({ select: (at) => at.state.record });
	const entryId = record ?? search.entry ?? "";
	const [busy, setBusy] = useState(false);
	const [message, setMessage] = useState("");
	const [error, setError] = useState("");
	const query = useQuery({
		queryKey: ["accounting-setup", user.id],
		queryFn: () => getSetup(),
		retry: false,
		gcTime: 0,
	});
	const setup = query.data;
	// The books open on what needs attention. Before there are accounts, on
	// setting them up.
	const section =
		search.section ?? (!setup || setup.accounts.length ? "review" : "account");
	const open = (section: Name, record?: string) =>
		void navigate({
			to: "/app/accounting",
			search: { section },
			state: { record },
		});
	// biome-ignore lint/correctness/useExhaustiveDependencies: what was said belongs to the section that was open
	useEffect(() => {
		setMessage("");
		setError("");
	}, [section]);
	const waiting = useWaiting();
	const submit: Submit = async (event, operation) => {
		event.preventDefault();
		setError("");
		setMessage("");
		const form = event.currentTarget;
		const parsed = changeSchema.safeParse({
			...Object.fromEntries(new FormData(form)),
			...operation,
		});
		if (!parsed.success) {
			setError(
				"Check the fields. Use letters, digits, dots or hyphens in the code, starting with a letter or digit.",
			);
			return;
		}
		setBusy(true);
		try {
			const result = await saveSetup({ data: parsed.data });
			if (result.error) {
				setError(result.error);
				return;
			}
			if (parsed.data.operation !== "map") form.reset();
			setMessage("Saved.");
			await query.refetch();
		} catch {
			setError("Could not confirm this change. Refresh before trying again.");
		} finally {
			setBusy(false);
		}
	};
	return (
		<Section
			at={section}
			counts={{ statements: waiting }}
			countLabel="bank lines to match"
		>
			<div className="space-y-4">
				<PageHeader
					detail={
						setup &&
						section !== "journal" &&
						!setup.settings.editable &&
						"Read only"
					}
				/>
				{query.isPending ? (
					<p role="status">Loading accounts…</p>
				) : query.isError || !setup ? (
					<p role="alert">
						{query.error?.message ?? "The accounts did not load. Try again."}
					</p>
				) : (
					<fieldset disabled={busy} className="min-w-0 space-y-4 text-sm">
						{(section === "review" ||
							section === "reports" ||
							section === "reconcile" ||
							section === "close") && (
							<Reports
								key={section}
								setup={setup}
								scope={user.id + "/" + access.officeId}
								tab={section}
								show={search.show}
								journal={(id) => open("journal", id)}
								navigate={open}
							/>
						)}
						{section === "journal" && (
							<Journal
								key={entryId}
								setup={setup}
								userId={user.id}
								entryId={entryId}
							/>
						)}
						{(section === "registers" ||
							section === "budgets" ||
							section === "statements") && (
							<FinanceView
								initialBank={search.register}
								setup={setup}
								userId={user.id}
								tab={section}
								show={search.show}
								openJournal={(id) => open("journal", id)}
							/>
						)}
						<div className="sticky top-(--below-bar) z-10 rounded-lg bg-background">
							{error && (
								<p role="alert" className="border-l-4 border-destructive p-2">
									{error}
								</p>
							)}
							<p role="status" className="empty:hidden p-2">
								{busy ? "Saving…" : message}
							</p>
						</div>
						{(section === "account" || section === "fund") && (
							<Chart
								key={section}
								entity={section}
								setup={setup}
								submit={submit}
							/>
						)}
						{section === "map" && <Mappings setup={setup} submit={submit} />}
						{section === "period" && <Periods setup={setup} submit={submit} />}
					</fieldset>
				)}
			</div>
		</Section>
	);
}

function Labels({ row }: { row?: { code: string; name: string } }) {
	return (
		<>
			<label className="w-32 max-w-full">
				Code
				<input
					required
					className={input}
					name="code"
					defaultValue={row?.code}
					maxLength={20}
				/>
			</label>
			<label className="min-w-40 flex-1">
				Name
				<input
					required
					className={input}
					name="name"
					defaultValue={row?.name}
					maxLength={120}
				/>
			</label>
		</>
	);
}

type Ledger = (Setup["accounts"] | Setup["funds"])[number];
const ledgerId = (row: Ledger) => row.id;
const plural = { account: "accounts", fund: "funds" };
const ledgerColumns = (kinds: Record<string, string>): Column<Ledger>[] => [
	{ title: "Code", value: (r) => r.code },
	{ title: "Name", value: (r) => r.name, opens: true },
	{ title: "Type", value: (r) => kinds[r.kind], wide: true },
	{
		title: "State",
		value: (r) => (r.active ? "Active" : "Retired"),
		wide: true,
	},
];
const chart = {
	account: ledgerColumns(accountKinds),
	fund: ledgerColumns(fundKinds),
};
function Chart({
	entity,
	setup,
	submit,
}: EditorProps & { entity: "account" | "fund" }) {
	const [filter, setFilter] = useState("");
	const rows: Ledger[] = entity === "account" ? setup.accounts : setup.funds;
	const kinds: Record<string, string> =
		entity === "account" ? accountKinds : fundKinds;
	const matches = rows.filter((row) =>
		`${row.code} ${row.name} ${kinds[row.kind]}`
			.toLowerCase()
			.includes(filter.trim().toLowerCase()),
	);
	return (
		<>
			{setup.settings.editable && (
				<form
					className={panel}
					onSubmit={(event) => submit(event, { operation: entity })}
				>
					<Labels />
					<label className="min-w-0">
						Type
						<select name="kind" required defaultValue="" className={input}>
							<option disabled value="">
								Choose type
							</option>
							{Object.entries(kinds).map(([key, label]) => (
								<option key={key} value={key}>
									{label}
								</option>
							))}
						</select>
					</label>
					<button type="submit" className={primary}>
						Add {entity}
					</button>
				</form>
			)}
			{rows.length > 0 && (
				<label className="block max-w-sm">
					Filter {plural[entity]}
					<input
						type="search"
						className={input}
						value={filter}
						onChange={(e) => setFilter(e.target.value)}
					/>
				</label>
			)}
			<Listing
				label={plural[entity]}
				rows={matches}
				columns={chart[entity]}
				id={ledgerId}
				empty={`No ${filter ? "matching " : ""}${plural[entity]}.`}
				detail={(row) =>
					setup.settings.editable ? (
						<form
							className="flex flex-wrap items-end gap-3"
							key={row.id + row.revision}
							onSubmit={(event) =>
								submit(event, {
									operation: "edit",
									entity,
									id: row.id,
									revision: row.revision,
									active: new FormData(event.currentTarget).has("active"),
								})
							}
						>
							<Labels row={row} />
							<label className="flex items-center gap-2 py-2">
								<input
									type="checkbox"
									name="active"
									defaultChecked={row.active}
								/>{" "}
								Active
							</label>
							<span className="py-2">{kinds[row.kind]}</span>
							<button type="submit" className={primary}>
								Save
							</button>
						</form>
					) : (
						<p>
							{row.code} · {row.name} · {kinds[row.kind]}
							{!row.active && " · Retired"}
						</p>
					)
				}
			/>
		</>
	);
}

function Mappings({ setup, submit }: EditorProps) {
	const [selected, setSelected] = useState("");
	const funds = setup.funds.filter((row) => row.active);
	const fundId = funds.find((fund) => fund.id === selected)?.id ?? funds[0]?.id;
	if (!fundId) return <p>Add an active fund to configure posting mappings.</p>;
	return (
		<>
			<label className="block max-w-sm">
				Fund
				<select
					className={input}
					value={fundId}
					onChange={(e) => setSelected(e.target.value)}
				>
					{funds.map((fund) => (
						<option key={fund.id} value={fund.id}>
							{fund.code} · {fund.name}
						</option>
					))}
				</select>
			</label>
			<p>
				Each posting requires its mapped accounts. Funds can share a cash
				account.
			</p>
			<div className={list}>
				{purposeKeys.map((purpose) => {
					const [label, kind] = purposes[purpose];
					const mapping = setup.mappings.find(
						(row) => row.fundId === fundId && row.purpose === purpose,
					);
					const choices = setup.accounts.filter(
						(row) => row.active && row.kind === kind,
					);
					return (
						<form
							key={`${fundId}-${purpose}-${mapping?.revision}`}
							className="flex flex-wrap items-end gap-2 p-3"
							onSubmit={(event) =>
								submit(event, {
									operation: "map",
									purpose,
									fundId,
									accountId:
										new FormData(event.currentTarget).get("accountId") || null,
									revision: mapping?.revision ?? 0,
								})
							}
						>
							<label className="min-w-0 flex-1">
								{label} · {accountKinds[kind]}
								<select
									className={input}
									name="accountId"
									disabled={!setup.settings.editable}
									defaultValue={mapping?.accountId ?? ""}
								>
									<option value="">
										{choices.length
											? "Unmapped"
											: "No active accounts of this type"}
									</option>
									{choices.map((row) => (
										<option value={row.id} key={row.id}>
											{row.code} · {row.name}
										</option>
									))}
								</select>
							</label>
							{setup.settings.editable && (
								<button
									type="submit"
									disabled={!choices.length}
									aria-label={`Save ${label}`}
									className={button}
								>
									Save
								</button>
							)}
						</form>
					);
				})}
			</div>
		</>
	);
}

function Periods({ setup, submit }: EditorProps) {
	const { month, day, editable } = setup.settings;
	return (
		<>
			{month && day ? (
				<>
					<p>
						Fiscal year ends{" "}
						{new Intl.DateTimeFormat("en-US", {
							month: "long",
							day: "numeric",
							timeZone: "UTC",
						}).format(Date.UTC(2001, month - 1, day))}
						. Periods include both dates.
					</p>
					{editable && (
						<form
							className={panel}
							onSubmit={(e) => submit(e, { operation: "period" })}
						>
							<label>
								Starts
								<input type="date" required className={input} name="startsOn" />
							</label>
							<label>
								Ends
								<input type="date" required className={input} name="endsOn" />
							</label>
							<button type="submit" className={primary}>
								Add period
							</button>
						</form>
					)}
				</>
			) : (
				<p>
					Confirm the fiscal year end in association settings before adding
					periods.
				</p>
			)}
			{setup.periods.length ? (
				<ul className={list}>
					{setup.periods.map((period) => (
						<li
							className="flex flex-wrap justify-between gap-2 p-3 tabular-nums"
							key={period.id}
						>
							<strong>
								{period.startsOn} – {period.endsOn}
							</strong>{" "}
							<span>Year ending {period.yearEnd}</span>
							<span>{period.locked ? "Locked" : "Open"}</span>
						</li>
					))}
				</ul>
			) : (
				<p>No fiscal periods.</p>
			)}
		</>
	);
}
