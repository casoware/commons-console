import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { Hint } from "#/components/hint";
import { PageHeader } from "#/components/section";
import { nameOf as referenceOf } from "#/features/references/names";
import { idIf, useOpenRecord } from "#/features/references/record";
import { Reference } from "#/features/references/reference";
import { fiscalYear, yearFrom } from "../accounting/fiscal";
import { useOpenRow } from "../accounting/open-row";
import {
	books,
	dollars,
	Failed,
	Figures,
	FormDialog,
	loading,
	Said,
	text,
	useChange,
	useDialogSave,
} from "../accounting/parts";
import { Opener, Rows } from "../accounting/rows";
import { button, input, primary } from "../accounting/style";
import type { PageProps } from "../accounting/workspace";
import type { Command, Totals } from "./model";
import { monthEnd } from "./periods";
import { getOverview, getPeriod, saveFinancial } from "./reports.functions";
import { Downloads, OwnersPdf, Packet } from "./statement-view";

type Overview = NonNullable<Awaited<ReturnType<typeof getOverview>>["result"]>;
type Archive = Overview["archive"][number];
type Period = { kind: "month" | "year"; endsOn: string };

const month = new Intl.DateTimeFormat("en-US", {
	month: "long",
	year: "numeric",
	timeZone: "UTC",
});
const nameOf = ({ kind, endsOn }: Period) =>
	kind === "month"
		? month.format(new Date(endsOn))
		: `Fiscal year ending ${endsOn}`;
const totalsOf = (totals: Totals) => [
	{ label: "Assets", value: dollars(totals.assets) },
	{ label: "Liabilities", value: dollars(totals.liabilities) },
	{ label: "Fund balances", value: dollars(totals.equity) },
	{ label: "Cash at bank", value: dollars(totals.cash) },
	{ label: "Income", value: dollars(totals.income) },
	{ label: "Expenses", value: dollars(totals.expenses) },
];

/** Closed months and years, with the statements that were kept of each. */
export function Close(props: PageProps) {
	const { scope, setup, figures } = props;
	const query = useQuery({
		queryKey: [books, "overview", scope],
		queryFn: () => getOverview(),
		retry: false,
	});
	const change = useChange();
	const opened = idIf(useOpenRecord(), "CLOSE") ?? "";
	const setOpened = useOpenRow();
	const [closing, setClosing] = useState(false);
	const [reopening, setReopening] = useState<Archive>();
	const saveDialog = useDialogSave();
	if (query.isError) return <Failed error={query.error} />;
	if (query.isPending) return loading;
	const data = query.data.result;
	if (!data) return <p role="alert">{query.data.error}</p>;
	const may = data.access.correct && data.access.approve;
	const closed = (period: Period) =>
		data.archive.some(
			(row) =>
				!row.reopened && row.kind === period.kind && row.to === period.endsOn,
		);
	const first = setup.periods.at(-1)?.startsOn ?? figures.today;
	// Everything that is over and not closed, the newest first.
	const months: Period[] = [];
	for (let back = 1; back < 240; back++) {
		const endsOn = monthEnd(figures.today, -back);
		if (endsOn < first) break;
		months.push({ kind: "month", endsOn });
	}
	const years: Period[] = [];
	const current = fiscalYear(figures.today, setup.settings).endsOn;
	for (let back = 1; back < 50; back++) {
		const endsOn = yearFrom(current, -back, setup.settings);
		if (endsOn < first) break;
		years.push({ kind: "year", endsOn });
	}
	const save = (input: Command, done: string) =>
		change.run(() => saveFinancial({ data: input }), done);
	const state = (row: Archive) =>
		row.reopened
			? ""
			: row.withdrawn
				? "Withdrawn"
				: row.published
					? "Published"
					: row.approved
						? "Approved"
						: "Not shared";
	return (
		<>
			<PageHeader>
				{may && (
					<button
						type="button"
						className={primary}
						onClick={() => setClosing(true)}
					>
						Close a period
					</button>
				)}
			</PageHeader>
			<Said change={change} />
			<Rows
				label="Closed periods"
				rows={data.archive}
				id={(row) => row.id}
				open={opened}
				onOpen={setOpened}
				empty="Nothing is closed yet. Closing keeps the statements of a month or a year and stops entries in it."
				columns={[
					{
						title: "Period",
						value: (row) => row.to,
						grows: true,
						show: (row) => (
							<Opener
								open={opened === row.id}
								onClick={() => setOpened(opened === row.id ? "" : row.id)}
							>
								{nameOf({ kind: row.kind, endsOn: row.to })}
							</Opener>
						),
					},
					{
						title: "State",
						value: (row) =>
							row.reopened
								? "Reopened"
								: row.outdated
									? "Out of date"
									: "Closed",
						show: (row) =>
							row.reopened ? (
								"Reopened"
							) : row.outdated ? (
								<span className="text-destructive">Out of date</span>
							) : (
								"Closed"
							),
					},
					{
						title: "Statements for owners",
						hint: "What owners get once it is approved and published. None of it names a person.",
						value: state,
						wide: true,
					},
					{
						title: "Result",
						value: (row) => row.summary.income - row.summary.expenses,
						show: (row) => dollars(row.summary.income - row.summary.expenses),
						amount: true,
					},
				]}
				detail={(row) => {
					const archive = referenceOf(row.id);
					return (
						<div className="space-y-4 px-1 py-3">
							<Reference id={row.id} />
							<Figures items={totalsOf(row.summary)} />
							{row.reason && <p>Reopened: {row.reason}</p>}
							{row.outdated && (
								<p className="flex flex-wrap items-center gap-x-3 gap-y-2 text-destructive">
									{row.later
										? `${row.later === 1 ? "1 entry" : `${row.later} entries`} dated by ${row.to} ${row.later === 1 ? "was" : "were"} recorded after it was closed, so its statements no longer match the books.`
										: "Its statements were kept in an earlier form."}
									<Act
										may={may}
										label="Bring up to date"
										run={() => {
											const id = crypto.randomUUID();
											return change.run(
												() =>
													saveFinancial({
														data: { action: "renew", id, closing: row.id },
													}),
												(answer) => {
													setOpened(id);
													return answer.result ?? undefined;
												},
											);
										}}
									/>
								</p>
							)}
							<div className="flex flex-wrap items-center gap-2">
								{archive && row.available && row.kept && data.access.export && (
									<Downloads params={{ archive }} />
								)}
								{archive &&
									row.available &&
									row.shareable &&
									data.access.export && (
										<OwnersPdf archive={archive}>PDF for owners</OwnersPdf>
									)}
								{!row.reopened &&
									!row.withdrawn &&
									!row.approved &&
									row.shareable && (
										<Act
											may={data.access.approve}
											label="Approve for owners"
											run={() =>
												save(
													{ action: "approve", id: row.id },
													"Approved. It can be published now.",
												)
											}
										/>
									)}
								{!row.reopened &&
									!row.withdrawn &&
									row.approved &&
									!row.published && (
										<Act
											may={data.access.publish}
											label="Publish to owners"
											run={() =>
												save(
													{ action: "publish", id: row.id },
													"Owners can open the statements now.",
												)
											}
										/>
									)}
								{!row.reopened && !row.withdrawn && row.published && (
									<Act
										may={data.access.publish}
										label="Withdraw from owners"
										run={() =>
											save(
												{ action: "withdraw", id: row.id },
												"Owners do not see it any more.",
											)
										}
									/>
								)}
								{!row.reopened && (
									<Act
										may={may}
										label="Reopen…"
										run={() => setReopening(row)}
									/>
								)}
							</div>
							{row.available && row.kept && (
								<Packet id={row.id} scope={scope} />
							)}
						</div>
					);
				}}
			/>
			{closing && (
				<CloseDialog
					months={months.filter((one) => !closed(one))}
					years={years.filter((one) => !closed(one))}
					scope={scope}
					close={() => setClosing(false)}
				/>
			)}
			{reopening && (
				<FormDialog
					title={`Reopen ${nameOf({ kind: reopening.kind, endsOn: reopening.to })}`}
					submit="Reopen"
					danger
					close={() => setReopening(undefined)}
					save={(fields) =>
						saveDialog(() =>
							saveFinancial({
								data: {
									action: "reopen",
									target: "period",
									id: reopening.id,
									reason: text(fields, "reason"),
								},
							}),
						)
					}
				>
					<label className="block">
						Reason
						<Hint>
							Entries can be dated in it again. Its statements stay on file, and
							owners stop seeing them.
						</Hint>
						<input name="reason" className={input} required maxLength={240} />
					</label>
				</FormDialog>
			)}
		</>
	);
}
const Act = ({
	may,
	label,
	run,
}: {
	may: boolean;
	label: string;
	run: () => void;
}) =>
	may && (
		<button type="button" className={button} onClick={run}>
			{label}
		</button>
	);

function CloseDialog({
	months,
	years,
	scope,
	close,
}: {
	months: Period[];
	years: Period[];
	scope: string;
	close: () => void;
}) {
	const all = [...months, ...years];
	const key = ({ kind, endsOn }: Period) => `${kind}/${endsOn}`;
	const [chosen, setChosen] = useState(all[0] && key(all[0]));
	const period = all.find((one) => key(one) === chosen);
	const [id] = useState(() => crypto.randomUUID());
	const save = useDialogSave();
	const preview = useQuery({
		queryKey: [books, "closing", scope, period],
		queryFn: () => (period ? getPeriod({ data: period }) : null),
		enabled: !!period,
		retry: false,
	});
	const ready = preview.data?.result;
	const findings = ready?.snapshot.reports.exceptions.length ?? 0;
	const option = (one: Period) => (
		<option key={key(one)} value={key(one)}>
			{nameOf(one)}
		</option>
	);
	return (
		<FormDialog
			title="Close a period"
			submit={period ? `Close ${nameOf(period)}` : "Close"}
			disabled={!ready || preview.isFetching}
			close={close}
			save={() =>
				save(() =>
					period && ready
						? saveFinancial({
								data: { action: "close", id, period, digest: ready.digest },
							})
						: Promise.resolve({ error: "Choose a period." }),
				)
			}
		>
			{period ? (
				<>
					<label className="block">
						Period
						<Hint>
							Entries cannot be dated in a closed period. Its statements are
							kept as they are now.
						</Hint>
						<select
							className={input}
							value={chosen}
							onChange={(event) => setChosen(event.target.value)}
						>
							<optgroup label="Months">{months.map(option)}</optgroup>
							{years.length > 0 && (
								<optgroup label="Fiscal years">{years.map(option)}</optgroup>
							)}
						</select>
					</label>
					{preview.data?.error && <p role="alert">{preview.data.error}</p>}
					{ready ? (
						<>
							<Figures items={totalsOf(ready.snapshot.totals)} />
							{findings > 0 && (
								<p>
									{findings === 1 ? "1 thing is" : `${findings} things are`}{" "}
									still open in the books through this day. It can be closed all
									the same.
								</p>
							)}
						</>
					) : (
						preview.isPending && loading
					)}
				</>
			) : (
				<p>Every month and year that is over is closed.</p>
			)}
		</FormDialog>
	);
}
