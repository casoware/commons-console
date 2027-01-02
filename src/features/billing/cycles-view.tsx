import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { type Column, Listing } from "#/components/listing";
import { PageHeader } from "#/components/section";
import { fileOf, nameOf } from "#/features/references/names";
import { formatAmount } from "../accounting/journal";
import { FormDialog, text } from "../accounting/parts";
import { button, input } from "../accounting/style";
import { getCycle, getCycles, saveCycle } from "./billing.functions";
import { card, grid, link } from "./controls";
import {
	type CycleAction,
	type CycleKind,
	type CycleSettings,
	cycleAction,
	cycleKinds,
	defaultMessages,
	type ItemState,
	itemStates,
	longDay,
	messageLimit,
} from "./cycle";

type Data = NonNullable<Awaited<ReturnType<typeof getCycles>>["result"]>;
type Cycle = Data["cycles"][number];
type Preview = NonNullable<Data["next"]["statement"]>;
type Home = NonNullable<Awaited<ReturnType<typeof getCycle>>["result"]>[number];

const useCycles = () =>
	useQuery({
		queryKey: ["billing-cycles"],
		queryFn: () => getCycles(),
		retry: false,
		gcTime: 0,
		refetchInterval: 30000,
	});
/** Saves a change: what is wrong, or nothing and the page read again. */
function useCycleChange(said: (message: string) => void) {
	const cache = useQueryClient();
	return async (data: unknown) => {
		const parsed = cycleAction.safeParse(data);
		if (!parsed.success) return "Check the fields.";
		const { result, error } = await saveCycle({ data: parsed.data });
		if (error !== null) return error;
		said(result);
		await Promise.all(
			["billing-cycles", "billing-cycle", "billing", "collections"].map((key) =>
				cache.invalidateQueries({ queryKey: [key] }),
			),
		);
	};
}
const days = (n: number) => (n === 1 ? "1 day" : `${n} days`);
const onDay = (on: CycleSettings["on"]) =>
	on === "due" ? "on each due date" : `on day ${on} of each month`;
/** What the settings do, in words. */
function summary(settings: CycleSettings) {
	return [
		settings.lead &&
			`Reminder ${days(settings.lead)} before a due date, by email${settings.post ? " and post" : ""}`,
		settings.on &&
			`Statement ${onDay(settings.on)} to ${settings.homes === "all" ? "every home" : "homes that owe something"}`,
		settings.again && `printing asked for again after ${days(settings.again)}`,
	]
		.filter(Boolean)
		.join(" · ");
}

const cycleId = (row: Cycle) => row.id;
const held = (row: Cycle) => row.held;
const columns: Column<Cycle>[] = [
	{ title: "Day", value: (r) => r.day, opens: true },
	{
		title: "What",
		value: (r) => cycleKinds[r.kind],
		show: (r) =>
			r.madeOn ? cycleKinds[r.kind] : `${cycleKinds[r.kind]}, skipped`,
	},
	{ title: "Emailed", value: (r) => r.emailed, amount: true },
	{
		title: "To print",
		value: (r) => r.print,
		amount: true,
	},
	{
		title: "Mailed on",
		value: (r) => r.mailedOn ?? "",
		show: (r) => (r.mailedOn ? `${r.mailedOn} (${r.mailed})` : ""),
		wide: true,
	},
	{
		title: "Late charges",
		value: (r) => r.lateCents,
		show: (r) =>
			r.lateCount ? `${r.lateCount} · ${formatAmount(r.lateCents)}` : "",
		amount: true,
		wide: true,
	},
	{
		title: "Held",
		hint: "Not sent, because mail is limited to allowed addresses",
		value: held,
		amount: true,
		wide: true,
	},
	{
		title: "Not delivered",
		value: (r) => r.failed + r.unreachable,
		amount: true,
		wide: true,
	},
];

/** What goes out by itself: the next statements and reminders, and the past ones. */
export function Cycles() {
	const query = useCycles();
	const [message, setMessage] = useState("");
	const [asked, setAsked] = useState<
		| { action: "run" | "skip"; kind: CycleKind; next: Preview }
		| { action: "mailed"; cycle: Cycle }
	>();
	const change = useCycleChange(setMessage);
	const data = query.data?.result;
	if (!data)
		return (
			<p role={query.isPending ? "status" : "alert"}>
				{query.isPending
					? "Loading cycles…"
					: (query.data?.error ?? "Cycles did not load.")}
			</p>
		);
	const { access, settings, next } = data;
	const act = async (input: CycleAction) => {
		setMessage("");
		const problem = await change(input);
		if (problem) setMessage(problem);
	};
	return (
		<>
			<PageHeader />
			<p role="status" className="empty:hidden">
				{message}
			</p>
			{(["reminder", "statement"] as const).map((kind) => {
				const one = next[kind];
				return (
					one && (
						<Next
							key={kind}
							kind={kind}
							next={one}
							today={access.today}
							ask={
								access.send
									? (action) => setAsked({ action, kind, next: one })
									: undefined
							}
						/>
					)
				);
			})}
			{!next.reminder && !next.statement && (
				<p>
					{settings.on || settings.lead
						? "Nothing is due ahead."
						: "Off. Nothing goes out until the cycle is set up in Billing settings."}
				</p>
			)}
			<h2 className="font-semibold">Went out</h2>
			<Listing
				label="Billing cycles"
				rows={data.cycles}
				columns={columns}
				id={cycleId}
				empty="No statements or reminders yet."
				detail={(row) => (
					<Detail
						row={row}
						today={access.today}
						send={access.send}
						act={act}
						mailed={() => setAsked({ action: "mailed", cycle: row })}
					/>
				)}
			/>
			{asked?.action === "mailed" && (
				<FormDialog
					title="Record as mailed"
					submit="Record"
					close={() => setAsked(undefined)}
					save={(fields) =>
						change({
							action: "mailed",
							id: asked.cycle.id,
							on: text(fields, "on"),
						})
					}
				>
					<label className="block">
						Mailed on
						<input
							className={input}
							type="date"
							name="on"
							required
							min={asked.cycle.madeOn ?? undefined}
							max={access.today}
							defaultValue={access.today}
						/>
					</label>
				</FormDialog>
			)}
			{asked && asked.action !== "mailed" && (
				<FormDialog
					title={
						asked.action === "run"
							? `Run now: ${cycleKinds[asked.kind].toLowerCase()} for ${asked.next.day}`
							: `Skip: ${cycleKinds[asked.kind].toLowerCase()} for ${asked.next.day}`
					}
					submit={asked.action === "run" ? "Run now" : "Skip"}
					close={() => setAsked(undefined)}
					save={(fields) =>
						change({
							action: asked.action,
							kind: asked.kind,
							day: asked.next.day,
							reason: text(fields, "reason"),
						})
					}
				>
					<p>
						{asked.action === "run"
							? "They go out today and not again on their day."
							: "Nothing goes out for this day. The one after it does."}
					</p>
					<label className="block">
						Reason
						<input className={input} name="reason" required maxLength={300} />
					</label>
				</FormDialog>
			)}
		</>
	);
}

const counted = (homes: Preview["homes"], ...states: ItemState[]) =>
	homes.filter((home) => states.includes(home.state)).length;
/** What the application is about to do, worked out now. */
function Next({
	kind,
	next,
	today,
	ask,
}: {
	kind: CycleKind;
	next: Preview;
	today: string;
	ask?: (action: "run" | "skip") => void;
}) {
	const { homes } = next;
	const sum = homes.reduce((all, home) => all + home.balance, 0);
	const facts = [
		[counted(homes, "queued"), "by email"],
		[counted(homes, "print"), "to print"],
		[homes.filter((home) => home.held).length, "held, mail is limited"],
		[counted(homes, "none"), "without email, not reminded"],
		[counted(homes, "unreachable"), "without a usable address"],
	].filter(([n]) => n);
	return (
		<section className={card}>
			<div className="flex flex-wrap items-center gap-2">
				<h2 className="mr-auto font-semibold">
					{kind === "statement"
						? `Next statements · ${next.on}`
						: `Next reminders · ${next.on}, due ${next.day}`}
				</h2>
				{ask && (
					<div className="flex gap-2">
						<button type="button" className={button} onClick={() => ask("run")}>
							Run now
						</button>
						<button
							type="button"
							className={button}
							onClick={() => ask("skip")}
						>
							Skip
						</button>
					</div>
				)}
			</div>
			<p className="tabular-nums" title={`Worked out now, on ${today}`}>
				{homes.length === 1 ? "1 home" : `${homes.length} homes`} ·{" "}
				{formatAmount(sum)}
				{facts.map(([n, label]) => ` · ${n} ${label}`).join("")}
			</p>
			{next.late.count > 0 && (
				<p className="tabular-nums">
					{next.late.count === 1
						? "1 late charge"
						: `${next.late.count} late charges`}{" "}
					until then, {formatAmount(next.late.cents)} in all, if nothing is
					paid.
				</p>
			)}
			{next.outside > 0 && (
				<p className="tabular-nums">
					{formatAmount(next.outside)} on no statement: owed by former owners,
					or for no home.
				</p>
			)}
			{homes.length > 0 && (
				<details>
					<summary>Homes</summary>
					<Homes rows={homes} />
				</details>
			)}
		</section>
	);
}
function Homes({
	rows,
	more,
}: {
	rows: {
		id: string;
		home: string;
		name: string;
		state: ItemState;
		held?: boolean;
		balance: number;
	}[];
	more?: (id: string) => React.ReactNode;
}) {
	return (
		<div className="mt-2 max-h-96 divide-y overflow-y-auto border-y">
			{rows.map((row) => (
				<div
					key={row.id}
					className="flex flex-wrap items-baseline gap-x-3 py-1.5"
				>
					<span className="min-w-0 flex-1 basis-full sm:basis-48">
						{row.home}
						<span className="text-muted-foreground">
							{" "}
							· {row.name || "No billing contact"}
						</span>
					</span>
					<span>{row.held ? itemStates.restricted : stateText(row, more)}</span>
					{more?.(row.id)}
					<span className="ml-auto w-24 text-right tabular-nums">
						{formatAmount(row.balance)}
					</span>
				</div>
			))}
		</div>
	);
}
const stateText = ({ state }: { state: ItemState }, sent: unknown) =>
	!sent && state === "queued" ? "By email" : itemStates[state];

function Detail({
	row,
	today,
	send,
	act,
	mailed,
}: {
	row: Cycle;
	today: string;
	send: boolean;
	act: (input: CycleAction) => Promise<void>;
	mailed: () => void;
}) {
	const query = useQuery({
		queryKey: ["billing-cycle", row.id],
		queryFn: () => getCycle({ data: row.id }),
		retry: false,
		gcTime: 0,
	});
	const homes: Home[] = query.data?.result ?? [];
	const why = row.by && `${row.by}: ${row.reason}`;
	return (
		<section className={card}>
			<h2 className="font-semibold">
				{cycleKinds[row.kind]} for {longDay(row.day)}
			</h2>
			{row.madeOn ? (
				<p>
					Made on {row.madeOn}
					{why ? ` · Run by ${why}` : " · By itself"}
				</p>
			) : (
				<p>Skipped by {why}</p>
			)}
			{!row.madeOn && send && row.day >= today && (
				<button
					type="button"
					className={button}
					onClick={() => void act({ action: "resume", id: row.id })}
				>
					Do not skip
				</button>
			)}
			{row.pack && (
				<div className="flex flex-wrap items-center gap-3">
					<a
						className={link}
						target="_blank"
						rel="noreferrer"
						href={fileOf("billing", row.id, { type: "cycle" })}
					>
						Print pack
					</a>
					{row.mailedOn ? (
						<span>
							{row.mailed} mailed on {row.mailedOn}, recorded by {row.mailedBy}
						</span>
					) : (
						send && (
							<button type="button" className={button} onClick={mailed}>
								Record as mailed
							</button>
						)
					)}
				</div>
			)}
			{query.isPending && <p role="status">Loading homes…</p>}
			{homes.length > 0 && (
				<Homes
					rows={homes}
					more={(id) => {
						const home = homes.find((one) => one.id === id);
						return (
							home && (
								<>
									{home.sentOn && <span>{home.sentOn}</span>}
									{home.state === "rejected" && send && (
										<button
											type="button"
											className="underline"
											onClick={() => void act({ action: "again", id })}
										>
											Send again
										</button>
									)}
									<a
										className={link}
										target="_blank"
										rel="noreferrer"
										href={fileOf("billing", row.id, {
											type: "cycle",
											home: nameOf(home.propertyId) ?? "",
										})}
									>
										PDF
									</a>
								</>
							)
						);
					}}
				/>
			)}
		</section>
	);
}

/** What goes out by itself and when. Empty until the association sets it. */
export function CycleRules({ allowed }: { allowed: boolean }) {
	const query = useCycles();
	const [open, setOpen] = useState(false);
	const [message, setMessage] = useState("");
	const data = query.data?.result;
	if (!data) return null;
	return (
		<section className={card}>
			<div className="flex flex-wrap items-center justify-between gap-2">
				<h2 className="font-semibold">Statements and due date reminders</h2>
				{allowed && (
					<button
						type="button"
						className={button}
						onClick={() => setOpen(true)}
					>
						{data.revision ? "Change" : "Set up"}
					</button>
				)}
			</div>
			<p>{summary(data.settings) || "Off. Nothing is sent."}</p>
			<p role="status" className="empty:hidden">
				{message}
			</p>
			{open && (
				<RulesForm data={data} close={() => setOpen(false)} said={setMessage} />
			)}
		</section>
	);
}
function RulesForm({
	data,
	close,
	said,
}: {
	data: Data;
	close: () => void;
	said: (message: string) => void;
}) {
	const { settings } = data;
	const change = useCycleChange(said);
	const [when, setWhen] = useState(
		settings.on === "due" ? "due" : settings.on ? "day" : "",
	);
	const [lead, setLead] = useState(settings.lead ? String(settings.lead) : "");
	const number = (fields: FormData, name: string) =>
		text(fields, name) ? Number(text(fields, name)) : null;
	return (
		<FormDialog
			title="Statements and due date reminders"
			submit="Save"
			wide
			close={close}
			save={(fields) =>
				change({
					action: "settings",
					revision: data.revision,
					settings: {
						on: when === "due" ? "due" : when ? number(fields, "on") : null,
						homes: when ? text(fields, "homes") || null : null,
						lead: lead ? Number(lead) : null,
						post: fields.has("post"),
						again: number(fields, "again"),
						people: fields.getAll("people").map(String),
						statement: when ? text(fields, "statement") : settings.statement,
						reminder: lead ? text(fields, "reminder") : settings.reminder,
					},
				})
			}
		>
			<div className={grid}>
				<label>
					Statements
					<select
						className={input}
						value={when}
						title="Late charges that are due by then are applied first."
						onChange={(event) => setWhen(event.target.value)}
					>
						<option value="">None</option>
						<option value="day">On a day of the month</option>
						<option value="due">On each due date</option>
					</select>
				</label>
				{when === "day" && (
					<label>
						Day of the month
						<input
							className={input}
							type="number"
							name="on"
							min="1"
							max="31"
							required
							title="In a shorter month, its last day"
							defaultValue={
								typeof settings.on === "number" ? settings.on : undefined
							}
						/>
					</label>
				)}
				{when && (
					<label>
						Send a statement to
						<select
							className={input}
							name="homes"
							required
							defaultValue={settings.homes ?? ""}
						>
							<option value="">Choose</option>
							<option value="open">Homes that owe something</option>
							<option value="all">Every home</option>
						</select>
					</label>
				)}
				<label>
					Remind this many days before a due date
					<input
						className={input}
						type="number"
						min="1"
						max="90"
						placeholder="No reminder"
						value={lead}
						onChange={(event) => setLead(event.target.value)}
					/>
				</label>
				<label>
					Ask again to print after days
					<input
						className={input}
						type="number"
						name="again"
						min="1"
						max="60"
						placeholder="Ask once"
						defaultValue={settings.again ?? ""}
					/>
				</label>
			</div>
			{lead && (
				<label className="block">
					<input type="checkbox" name="post" defaultChecked={settings.post} />{" "}
					Remind by post too, for people who chose no email
				</label>
			)}
			{when && (
				<Message kind="statement" label="Text of a statement" data={data} />
			)}
			{lead && (
				<Message kind="reminder" label="Text of a reminder" data={data} />
			)}
			<fieldset>
				<legend title="Each person can turn the notice off in their own settings.">
					Who is told to print and mail
				</legend>
				{data.senders.map((person) => (
					<label key={person.id} className="mr-4 inline-block">
						<input
							type="checkbox"
							name="people"
							value={person.id}
							defaultChecked={settings.people.includes(person.id)}
						/>{" "}
						{person.name}
					</label>
				))}
				<p className="text-muted-foreground">
					With nobody chosen, everybody who may send bills.
				</p>
			</fieldset>
		</FormDialog>
	);
}
const Message = ({
	kind,
	label,
	data,
}: {
	kind: CycleKind;
	label: string;
	data: Data;
}) => (
	<label className="block">
		{label}
		<textarea
			className={input}
			name={kind}
			rows={3}
			maxLength={messageLimit}
			placeholder={defaultMessages[kind]}
			defaultValue={data.settings[kind]}
			title="{home}, {date}, {amount} and {association} are filled in. The amounts and how to pay follow by themselves."
		/>
	</label>
);
