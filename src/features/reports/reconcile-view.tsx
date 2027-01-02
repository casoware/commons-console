import { useQuery } from "@tanstack/react-query";
import { lazy, Suspense, useRef, useState } from "react";
import { Hint } from "#/components/hint";
import { PageHeader } from "#/components/section";
import { fileOf } from "#/features/references/names";
import { idIf, useOpenRecord } from "#/features/references/record";
import { RecordLink, Reference } from "#/features/references/reference";
import { BankPicker, bankFigures, FeedState } from "../accounting/bank-view";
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
import { type Col, Opener, Rows } from "../accounting/rows";
import { button, input, primary } from "../accounting/style";
import type { PageProps } from "../accounting/workspace";
import { total } from "../billing/model";
import { EvidenceField } from "../documents/evidence-field";
import { type BookLine, type StatementInput, signedInput } from "./model";
import { monthEnd } from "./periods";
import {
	getOverview,
	getReport,
	getStart,
	getStatement,
	saveFinancial,
	saveStart,
} from "./reports.functions";
import { SettleImported } from "./settlement-view";
import { Downloads, StatementView } from "./statement-view";

const Pdf = lazy(() => import("../documents/pdf"));
type Start = NonNullable<Awaited<ReturnType<typeof getStart>>["result"]>;
type Overview = NonNullable<Awaited<ReturnType<typeof getOverview>>["result"]>;
type Finished = Overview["history"][number];
type Preview = NonNullable<Awaited<ReturnType<typeof getStatement>>["result"]>;
const sum = (rows: { amount: number }[]) =>
	total(rows.map((row) => row.amount));

/** One bank account against the statement that the bank sent. */
export function Reconcile(props: PageProps) {
	const { figures, scope, at, open } = props;
	const opened = idIf(useOpenRecord(), "REC") ?? "";
	const openRow = useOpenRow();
	const overview = useQuery({
		queryKey: [books, "overview", scope],
		queryFn: () => getOverview(),
		retry: false,
	});
	// A reconciliation that the address names is of one account.
	const named = overview.data?.result?.history.find((row) => row.id === opened);
	const bank =
		figures.banks.find((row) => row.id === named?.bankId) ??
		figures.banks.find((row) => row.code === at.bank) ??
		figures.banks[0];
	const setOpened = (id: string) => openRow(id, { bank: bank?.code });
	const start = useQuery({
		queryKey: [books, "start", scope, bank?.id],
		queryFn: () => getStart({ data: bank?.id ?? "" }),
		enabled: !!bank,
		retry: false,
	});
	const change = useChange();
	const [asking, setAsking] = useState<"start" | "settle">();
	const [reopening, setReopening] = useState<Finished>();
	const saveDialog = useDialogSave();
	if (!bank)
		return (
			<>
				<PageHeader />
				<p>
					No bank account yet.{" "}
					<button
						type="button"
						className="underline"
						onClick={() => open("banks")}
					>
						Set one up
					</button>
				</p>
			</>
		);
	if (overview.isError || start.isError)
		return <Failed error={overview.error ?? start.error} />;
	if (overview.isPending || start.isPending) return loading;
	const data = overview.data.result;
	const from = start.data.result;
	if (!data || !from)
		return <p role="alert">{overview.data.error ?? start.data.error}</p>;
	const own = data.history.filter((row) => row.bankId === bank.id);
	const may = data.access.correct;
	const draft = from.draft?.statement;
	return (
		<>
			<PageHeader detail={<FeedState {...props} />}>
				{may && from.waiting && !draft && (
					<button
						type="button"
						className={button}
						title="Entries that were imported from the earlier books and had cleared before"
						onClick={() => setAsking("settle")}
					>
						Settle imported entries
					</button>
				)}
				{may && !draft && (
					<button
						type="button"
						className={primary}
						onClick={() => setAsking("start")}
					>
						Start with a statement
					</button>
				)}
			</PageHeader>
			<div className="flex flex-wrap items-end gap-x-7 gap-y-3">
				<BankPicker
					banks={figures.banks}
					bank={bank}
					pick={(code) => open("reconcile", { bank: code })}
				/>
				{!draft && (
					<Figures
						items={[
							...bankFigures(bank, may ? open : undefined),
							bank.review > 0 && {
								label: "To review",
								value: (
									<button
										type="button"
										className="underline"
										onClick={() => open("bank", { bank: bank.code })}
									>
										{bank.review}
									</button>
								),
								hint: "Bank lines without an answer. Settle them first.",
							},
						]}
					/>
				)}
			</div>
			<Said change={change} />
			{draft && !named ? (
				<Work
					key={`${bank.id}/${draft.endsOn}`}
					{...props}
					bank={bank}
					draft={draft}
					may={may}
					change={change}
					edit={() => setAsking("start")}
				/>
			) : (
				<Rows
					label="Finished reconciliations"
					rows={own}
					id={(row) => row.id}
					open={opened}
					onOpen={setOpened}
					empty="Not reconciled yet. Start with the statement that the bank sent for the first month in the books."
					columns={[
						{
							title: "Statement",
							value: (row) => row.endsOn,
							grows: true,
							show: (row) => (
								<Opener
									open={opened === row.id}
									onClick={() => setOpened(opened === row.id ? "" : row.id)}
								>
									{row.startsOn} – {row.endsOn}
								</Opener>
							),
						},
						{
							title: "State",
							value: (row) => (row.reopenedAt ? "Reopened" : "Finished"),
							show: (row) =>
								row.reopenedAt ? (
									<span title={row.reason ?? undefined}>Reopened</span>
								) : row.basis ? (
									<span title={row.basis}>Imported entries</span>
								) : (
									"Finished"
								),
						},
						{
							title: "Attached",
							value: (row) => (row.attached ? "Statement" : ""),
							show: (row) =>
								row.attached && (
									<a
										className="underline"
										href={fileOf("documents", row.evidenceId)}
									>
										Statement
									</a>
								),
							wide: true,
						},
						{
							title: "Closing balance",
							value: (row) => row.closing,
							show: (row) => dollars(row.closing),
							amount: true,
						},
					]}
					detail={(row) => (
						<div className="space-y-3 px-1 py-3">
							<Reference id={row.id} />
							{!row.reopenedAt && (
								<div className="flex flex-wrap gap-2">
									{data.access.export && (
										<Downloads
											params={{
												report: "reconciliation",
												from: row.endsOn,
												to: row.endsOn,
												account: bank.code,
											}}
										/>
									)}
									{may && data.access.approve && (
										<button
											type="button"
											className={button}
											onClick={() => setReopening(row)}
										>
											Reopen…
										</button>
									)}
								</div>
							)}
							{row.reopenedAt ? (
								<p>Reopened: {row.reason}</p>
							) : (
								<Report {...props} account={bank.code} day={row.endsOn} />
							)}
						</div>
					)}
				/>
			)}
			{asking === "start" && (
				<StartDialog
					bank={bank}
					from={from}
					draft={draft}
					today={figures.today}
					close={() => setAsking(undefined)}
				/>
			)}
			{asking === "settle" && (
				<SettleImported
					bankId={bank.id}
					name={bank.name}
					evidence={from.evidence}
					today={figures.today}
					close={() => setAsking(undefined)}
				/>
			)}
			{reopening && (
				<FormDialog
					title={`Reopen the reconciliation through ${reopening.endsOn}`}
					submit="Reopen"
					danger
					close={() => setReopening(undefined)}
					save={(fields) =>
						saveDialog(() =>
							saveFinancial({
								data: {
									action: "reopen",
									target: "reconciliation",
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
							Its entries count as not cleared again. The matches with bank
							lines stay.
						</Hint>
						<input name="reason" className={input} required maxLength={240} />
					</label>
				</FormDialog>
			)}
		</>
	);
}

function Report({
	scope,
	account,
	day,
	open,
}: PageProps & { account: string; day: string }) {
	const request = {
		report: "reconciliation" as const,
		from: day,
		to: day,
		account,
	};
	const query = useQuery({
		queryKey: [books, "report", scope, request],
		queryFn: () => getReport({ data: request }),
		retry: false,
	});
	const statement = query.data?.result;
	if (query.isPending) return loading;
	if (!statement)
		return <p role="alert">{query.data?.error ?? "It did not load."}</p>;
	return <StatementView statement={statement} open={open} />;
}

const balanceText = (cents?: number) =>
	cents === undefined
		? ""
		: `${cents < 0 ? "-" : ""}${(Math.abs(cents) / 100).toFixed(2)}`;
/** What the statement says: its last day, its balance, and the file itself. */
function StartDialog({
	bank,
	from,
	draft,
	today,
	close,
}: {
	bank: PageProps["figures"]["banks"][number];
	from: Start;
	draft?: StatementInput;
	today: string;
	close: () => void;
}) {
	const save = useDialogSave();
	const balance = useRef<HTMLInputElement>(null);
	const [read, setRead] = useState("");
	// The file that was just added, shown while its figures are typed.
	const [shown, setShown] = useState<Blob>();
	const startsOn = draft?.startsOn ?? from.startsOn ?? "";
	const suggested = startsOn ? monthEnd(startsOn) : "";
	const [day, setDay] = useState(
		draft?.endsOn ?? (suggested <= today ? suggested : ""),
	);
	// The newest file that knows the balance of that day.
	const known = from.monthEnds.filter((row) => row.day === day).at(-1);
	async function show(file: File) {
		setRead("");
		setShown(
			(await file.slice(0, 5).text()) === "%PDF-"
				? new Blob([file], { type: "application/pdf" })
				: undefined,
		);
	}
	async function prefill(file: Blob) {
		try {
			const [{ pdfText }, { readClosing }] = await Promise.all([
				import("./pdf-text"),
				import("./statement-text"),
			]);
			const found = readClosing(await pdfText(file));
			if (found.day) setDay(found.day);
			if (found.cents !== undefined && balance.current)
				balance.current.value = balanceText(found.cents);
			const what = [
				found.day && "the closing date",
				found.cents !== undefined && "the closing balance",
			].filter(Boolean);
			setRead(
				what.length
					? `Read from the file: ${what.join(" and ")}. Compare with the statement.`
					: "The date and the balance could not be read from the file. Enter them.",
			);
		} catch {
			setRead(
				"The date and the balance could not be read from the file. Enter them.",
			);
		}
	}
	return (
		<FormDialog
			title={`Statement · ${bank.name}`}
			submit={draft ? "Save" : "Start"}
			close={close}
			save={async (fields) => {
				const opening = from.first
					? signedInput(text(fields, "opening").replace(/[$,]/g, ""))
					: from.opening;
				const closing = signedInput(
					text(fields, "closing").replace(/[$,]/g, ""),
				);
				const first = from.first ? text(fields, "from") : startsOn;
				const last = text(fields, "to");
				if (opening === null || closing === null)
					return "Enter balances as dollars, such as 1250.00.";
				if (!first || last < first)
					return `This statement has to end on ${first} or later.`;
				return save(() =>
					saveStart({
						data: {
							bankId: bank.id,
							statement: {
								bankId: bank.id,
								startsOn: first,
								endsOn: last,
								opening,
								closing,
								evidenceId: text(fields, "evidence") || undefined,
								ticked: draft?.ticked,
							},
						},
					}),
				);
			}}
		>
			<EvidenceField
				kind="statement"
				label="Statement of the bank (PDF)"
				name="evidence"
				empty="None"
				options={from.evidence}
				value={draft?.evidenceId}
				className={input}
				onFile={show}
			/>
			{shown && (
				<Suspense fallback={loading}>
					<Pdf
						source={shown}
						name="Statement of the bank"
						height="18rem"
						onReady={() => prefill(shown)}
					/>
				</Suspense>
			)}
			<p role="status" className="empty:hidden">
				{read}
			</p>
			<div className="grid gap-3 sm:grid-cols-2">
				<label>
					Closing date
					<input
						type="date"
						name="to"
						className={input}
						required
						max={today}
						min={from.first ? undefined : startsOn}
						value={day}
						onChange={(event) => setDay(event.target.value)}
					/>
				</label>
				<label>
					Closing balance
					<input
						ref={balance}
						name="closing"
						inputMode="text"
						className={`${input} text-right tabular-nums`}
						required
						defaultValue={balanceText(draft?.closing)}
					/>
				</label>
				{known && (
					<p className="sm:col-span-2">
						The running balance of an imported file is{" "}
						<button
							type="button"
							className="underline"
							title="Fill it in as the closing balance"
							onClick={() => {
								if (balance.current)
									balance.current.value = balanceText(known.cents);
							}}
						>
							{dollars(known.cents)}
						</button>{" "}
						at the end of this day.
					</p>
				)}
				{from.first ? (
					<>
						<label>
							First day
							<Hint>
								The day the books of this account start. The first statement
								begins with the opening balance.
							</Hint>
							<input
								type="date"
								name="from"
								className={input}
								required
								defaultValue={startsOn}
							/>
						</label>
						<label>
							Opening balance
							<input
								name="opening"
								className={`${input} text-right tabular-nums`}
								required
								defaultValue={balanceText(draft?.opening ?? from.opening)}
							/>
						</label>
					</>
				) : (
					<p className="text-muted-foreground sm:col-span-2">
						From {startsOn}, opening with {dollars(from.opening)} as the last
						one closed.
					</p>
				)}
			</div>
		</FormDialog>
	);
}

/** The entries of the account, ticked as the statement shows them. */
function Work({
	bank,
	draft,
	may,
	scope,
	change,
	edit,
	open,
}: PageProps & {
	bank: PageProps["figures"]["banks"][number];
	draft: StatementInput;
	may: boolean;
	change: ReturnType<typeof useChange>;
	edit: () => void;
}) {
	// What is there to tick does not depend on the ticks.
	const plain = { ...draft, ticked: undefined };
	const query = useQuery({
		queryKey: [books, "reconciling", scope, plain],
		queryFn: () => getStatement({ data: plain }),
		retry: false,
	});
	const [ticked, setTicked] = useState(draft.ticked ?? []);
	const [id] = useState(() => crypto.randomUUID());
	const [shown, setShown] = useState(true);
	const [unsaved, setUnsaved] = useState("");
	const pending = useRef(Promise.resolve());
	// Every tick is kept, one after the other, so that the last one counts.
	const tick = (ids: string[]) => {
		setTicked(ids);
		pending.current = pending.current.then(async () => {
			const { error } = await saveStart({
				data: { bankId: bank.id, statement: { ...draft, ticked: ids } },
			}).catch(() => ({ error: "The last ticks are not saved yet." }));
			setUnsaved(error ?? "");
		});
	};
	const discard = () =>
		change.run(
			() => saveStart({ data: { bankId: bank.id, statement: null } }),
			"Put away. Nothing was changed in the books.",
		);
	const view = query.data?.result;
	if (query.isPending) return loading;
	if (!view)
		return (
			<div className="space-y-3">
				<p role="alert">{query.data?.error ?? "It did not load."}</p>
				{may && (
					<div className="flex gap-2">
						<button type="button" className={button} onClick={edit}>
							Change the statement
						</button>
						<button type="button" className={button} onClick={discard}>
							Put it away
						</button>
					</div>
				)}
			</div>
		);
	const { result, undecided } = view;
	const voided = new Set(result.voided?.map((row) => row.id));
	const entries = result.book.filter((row) => !voided.has(row.id));
	const own = new Set(ticked);
	const isCleared = (row: BookLine) => !!row.matched || own.has(row.id);
	const cleared = entries.filter(isCleared);
	const inward = sum(cleared.filter((row) => row.amount > 0));
	const outward = sum(cleared.filter((row) => row.amount < 0));
	const difference = total([draft.closing, -draft.opening, -inward, -outward]);
	const open_ = result.unmatched.length + undecided.length;
	const ready = !difference && !open_ && !result.openingVariance;
	const finish = () =>
		change.run(async () => {
			await pending.current;
			const statement = {
				...draft,
				ticked: entries
					.filter((row) => !row.matched && own.has(row.id))
					.map((row) => row.id),
			};
			// Checked once more, as the books are now.
			const check = await getStatement({ data: statement });
			if (!check.result) return { error: check.error };
			if (!check.result.ready)
				return {
					error:
						"The books or the bank’s lines changed in the meantime. Look at the difference again.",
				};
			return saveFinancial({
				data: {
					action: "reconcile",
					id,
					statement,
					digest: check.result.digest,
				},
			});
		}, `Reconciled through ${draft.endsOn}.`);
	return (
		<>
			<div className="sticky top-(--below-bar) z-10 flex flex-wrap items-end gap-x-7 gap-y-2 border-y bg-background py-2">
				<Figures
					items={[
						{
							label: "Statement",
							value: (
								<button
									type="button"
									className="underline"
									title="Change the statement"
									disabled={!may}
									onClick={edit}
								>
									{draft.startsOn} – {draft.endsOn}
								</button>
							),
						},
						{
							label: "Opening",
							value: dollars(draft.opening),
							alert: !!result.openingVariance,
							hint: result.openingVariance
								? `The last reconciled balance is ${dollars(result.priorBalance)}`
								: undefined,
						},
						{ label: "Cleared in", value: dollars(inward) },
						{ label: "Cleared out", value: dollars(outward) },
						{ label: "Closing", value: dollars(draft.closing) },
						{
							label: "Difference",
							value: dollars(difference),
							alert: !!difference,
							hint: "Closing balance less the opening balance and everything that is cleared",
						},
					]}
				/>
				{may && (
					<div className="ml-auto flex flex-wrap gap-2">
						<button type="button" className={button} onClick={discard}>
							Put it away
						</button>
						<button
							type="button"
							className={primary}
							disabled={!ready || change.busy}
							title={
								ready
									? undefined
									: "The difference has to be zero, and every line of the bank needs an answer"
							}
							onClick={finish}
						>
							Finish
						</button>
					</div>
				)}
			</div>
			{unsaved && <p role="alert">{unsaved}</p>}
			{open_ > 0 && (
				<p className="border-l-4 border-destructive px-3 py-1">
					{open_ === 1
						? "1 line of the bank in these days has no answer yet"
						: `${open_} lines of the bank in these days have no answer yet`}
					, {dollars(sum(result.unmatched))}.{" "}
					<button
						type="button"
						className="underline"
						onClick={() => open("bank", { bank: bank.code })}
					>
						Review them
					</button>
				</p>
			)}
			{view.late > 0 && (
				<p>
					{view.late === 1
						? "1 line of the bank is"
						: `${view.late} lines of the bank are`}{" "}
					dated in a period that is reconciled.{" "}
					<button
						type="button"
						className="underline"
						onClick={() => open("bank", { bank: bank.code })}
					>
						Look at them
					</button>
				</p>
			)}
			<div
				className={
					draft.evidenceId && shown
						? "grid items-start gap-6 xl:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]"
						: ""
				}
			>
				<div className="min-w-0 space-y-5">
					{draft.evidenceId && (
						<button
							type="button"
							className="underline"
							onClick={() => setShown(!shown)}
						>
							{shown ? "Hide the statement" : "Show the statement"}
						</button>
					)}
					{(
						[
							["Money in", entries.filter((row) => row.amount > 0)],
							["Money out", entries.filter((row) => row.amount < 0)],
						] as const
					).map(([title, rows]) => (
						<Entries
							key={title}
							title={title}
							rows={rows}
							view={view}
							cleared={isCleared}
							ticked={ticked}
							tick={may ? tick : undefined}
						/>
					))}
				</div>
				{draft.evidenceId && shown && (
					<Evidence key={draft.evidenceId} id={draft.evidenceId} />
				)}
			</div>
		</>
	);
}

function Entries({
	title,
	rows,
	view,
	cleared,
	ticked,
	tick,
}: {
	title: string;
	rows: BookLine[];
	view: Preview;
	cleared: (row: BookLine) => boolean;
	ticked: string[];
	tick?: (ids: string[]) => void;
}) {
	const elsewhere = new Map(view.elsewhere.map((row) => [row.lineId, row.day]));
	const bankDay = new Map(view.result.bank.map((row) => [row.id, row.day]));
	const done = rows.filter(cleared);
	const columns: Col<BookLine>[] = [
		{
			title: "Date",
			value: (row) => row.day,
			show: (row) => (
				<span className="whitespace-nowrap tabular-nums">{row.day}</span>
			),
		},
		{
			title: "Entry",
			value: (row) => row.about ?? row.reference,
			grows: true,
			show: (row) => (
				<RecordLink
					id={row.entryId}
					className="inline-block min-w-32 py-1 [overflow-wrap:anywhere] hover:underline"
				>
					{row.about ?? row.reference}
				</RecordLink>
			),
		},
		{
			title: "At the bank",
			hint: "The day of the bank’s line that the entry is matched to",
			value: (row) =>
				(row.matched && bankDay.get(row.matched)) ||
				elsewhere.get(row.id) ||
				"",
			show: (row) => (
				<span className="whitespace-nowrap tabular-nums">
					{row.matched
						? bankDay.get(row.matched)
						: elsewhere.has(row.id)
							? `${elsewhere.get(row.id)}, other statement`
							: ticked.includes(row.id)
								? "Ticked"
								: "–"}
				</span>
			),
			wide: true,
		},
		{
			title: "Amount",
			value: (row) => row.amount,
			show: (row) => dollars(row.amount),
			amount: true,
		},
	];
	const ids = new Set(rows.map((row) => row.id));
	return (
		<section className="space-y-1">
			<h2 className="flex flex-wrap items-baseline gap-x-3 text-base font-semibold">
				{title}
				<span className="text-sm font-normal text-muted-foreground tabular-nums">
					{done.length} of {rows.length} cleared, {dollars(sum(done))}
				</span>
			</h2>
			<Rows
				label={title}
				rows={rows}
				id={(row) => row.id}
				columns={columns}
				size={100}
				empty="No entries."
				chosen={
					tick && {
						// A tick from a matched line of the bank stays.
						ids: done.map((row) => row.id),
						change: (next) =>
							tick([
								...ticked.filter((one) => !ids.has(one)),
								...next.filter((one) => {
									const row = rows.find((item) => item.id === one);
									return row && !row.matched && !elsewhere.has(one);
								}),
							]),
						can: (row) => !elsewhere.has(row.id),
						fixed: (row) => !!row.matched,
						name: (row) => row.reference,
					}
				}
			/>
		</section>
	);
}

/** The statement itself, beside the entries. */
function Evidence({ id }: { id: string }) {
	const query = useQuery({
		queryKey: ["statement-file", id],
		queryFn: async () => {
			const response = await fetch(fileOf("documents", id));
			if (!response.ok) throw new Error("You cannot open the statement.");
			// Files are served without their type.
			const file = await response.blob();
			return (await file.slice(0, 5).text()) === "%PDF-"
				? new Blob([file], { type: "application/pdf" })
				: file;
		},
		staleTime: Number.POSITIVE_INFINITY,
		retry: false,
	});
	const link = (
		<a className="underline" href={fileOf("documents", id)}>
			Open the file
		</a>
	);
	return (
		<div className="min-w-0 space-y-2 xl:sticky xl:top-32">
			{query.isError ? (
				<p role="alert">{query.error.message}</p>
			) : query.data?.type === "application/pdf" ? (
				<Suspense fallback={loading}>
					<Pdf source={query.data} name="Statement of the bank" />
				</Suspense>
			) : (
				(query.isPending && loading) || link
			)}
		</div>
	);
}
