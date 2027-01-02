import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useRouteContext, useRouter } from "@tanstack/react-router";
import { type ReactNode, useState } from "react";
import { toast } from "sonner";
import { DialogButton, DialogForm, refuse } from "#/components/dialog";
import { Hint } from "#/components/hint";
import { RecordLink } from "#/features/references/reference";
import { displayDay } from "../ownership/model";
import { button, field } from "../site/published";
import {
	type ClosingChange,
	closingChange,
	closingInput,
	reporters,
} from "./closing";
import type { Closing } from "./closings.server";
import {
	loadClosingChoices,
	loadClosingsNear,
	loadHomeClosings,
	saveClosing,
	updateClosing,
} from "./forms.functions";

const grid = "grid min-w-0 gap-3 sm:grid-cols-2";
const failure = (error: unknown) =>
	(error instanceof Error && error.message) ||
	"Could not save. Refresh and try again.";

/** Reads again whatever shows a closing: lists, a home, the calendar, the overview. */
function useReread() {
	const client = useQueryClient();
	const router = useRouter();
	return async () => {
		await Promise.all([
			router.invalidate(),
			...["closings", "requests", "events", "menu"].map((key) =>
				client.invalidateQueries({ queryKey: [key] }),
			),
		]);
	};
}
/** Whether to offer it. The server decides again. */
function useHandles() {
	const { actions } = useRouteContext({ from: "/app" }).access;
	return (
		["closings.verify", "forms.assign", "properties.view"] as const
	).every((right) => actions.includes(right));
}

/** Records what a title company, seller or buyer told the board. */
export function RecordClosing({
	home,
	className = button,
}: {
	// The home whose page this is on.
	home?: { id: string; name: string };
	className?: string;
}) {
	return useHandles() ? (
		<DialogButton label="Record a closing" className={className} wide>
			<RecordForm home={home} />
		</DialogButton>
	) : null;
}
function RecordForm({ home }: { home?: { id: string; name: string } }) {
	const reread = useReread();
	const [search, setSearch] = useState("");
	const [propertyId, setHome] = useState(home?.id ?? "");
	const [expectedOn, setDay] = useState("");
	const query = useChoices(search);
	const near = useQuery({
		queryKey: ["closings", "near", propertyId, expectedOn],
		queryFn: () => loadClosingsNear({ data: { propertyId, expectedOn } }),
		enabled: !!propertyId && !!expectedOn,
		retry: false,
		gcTime: 0,
	}).data;
	if (query.isError) return <p role="alert">Closings unavailable.</p>;
	const data = query.data;
	if (!data) return <p role="status">Loading…</p>;
	async function save(form: FormData) {
		const input = closingInput.safeParse({
			propertyId,
			expectedOn,
			...detailsOf(form),
			units: String(form.get("units") ?? ""),
			another: form.has("another"),
		});
		if (!input.success) {
			refuse("Check the fields and try again.");
			return false;
		}
		try {
			await saveClosing({ data: input.data });
		} catch (error) {
			refuse(failure(error));
			return false;
		}
		toast.success("Closing recorded. Nobody was sent anything.");
		await reread();
		return true;
	}
	return (
		<DialogForm save={save} label="Record the closing" className={grid}>
			{home ? (
				<p className="col-span-full font-medium">{home.name}</p>
			) : (
				<label>
					Home
					<select
						className={field}
						required
						name="home"
						value={propertyId}
						onChange={(event) => setHome(event.target.value)}
					>
						<option disabled value="">
							Choose a home
						</option>
						{data.homes.map((row) => (
							<option key={row.id} value={row.id}>
								{row.name}
							</option>
						))}
					</select>
				</label>
			)}
			<label>
				Expected closing date
				<input
					type="date"
					className={field}
					required
					name="expectedOn"
					value={expectedOn}
					onChange={(event) => setDay(event.target.value)}
				/>
			</label>
			{!!near?.length && (
				<div
					role="alert"
					className="col-span-full grid gap-2 border-l-4 border-warning pl-3"
				>
					{near.map((row) => (
						<p key={row.id}>
							This home has a closing already
							{row.day && `, ${row.outcome ? "closed" : "expected"} `}
							{row.day && displayDay(row.closedOn ?? row.day)} ·{" "}
							{originText(row)} ·{" "}
							<RecordLink id={row.id} className="font-medium underline">
								Open it instead
							</RecordLink>
						</p>
					))}
					<label>
						<input type="checkbox" name="another" required /> This is another
						closing. Record it too.
					</label>
				</div>
			)}
			<Details choices={data} search={search} find={setSearch} />
			{data.units && (
				<label>
					{data.units}
					<input
						className={field}
						name="units"
						required
						inputMode="numeric"
						pattern="\d{1,7}"
						title="A whole number. The fee depends on it."
					/>
				</label>
			)}
		</DialogForm>
	);
}

type Choices = Awaited<ReturnType<typeof loadClosingChoices>>;
const moment = (value: string | Date) =>
	new Date(value).toLocaleString("en-US", {
		dateStyle: "medium",
		timeStyle: "short",
	});
/** What was reported, to enter or to correct. */
function Details({
	choices,
	search,
	find,
	now,
}: {
	choices: Choices;
	search: string;
	find: (words: string) => void;
	now?: NonNullable<Closing["details"]>;
}) {
	const [email, setEmail] = useState(now?.email ?? "");
	// A matter that is closed by now is not offered, but it can stay.
	const matters =
		now?.matter && !choices.matters.some((row) => row.id === now.matter?.id)
			? [{ id: now.matter.id, label: now.matter.title }, ...choices.matters]
			: choices.matters;
	const threads = choices.threads.filter(
		(row) => !now?.threads.some(({ id }) => id === row.id),
	);
	return (
		<>
			<label>
				Who reported it
				<select
					className={field}
					required
					name="reporter"
					defaultValue={now?.reporter ?? ""}
				>
					<option disabled value="">
						Choose
					</option>
					{Object.entries(reporters).map(([key, label]) => (
						<option key={key} value={key}>
							{label}
						</option>
					))}
				</select>
			</label>
			<label>
				Contact name
				<input
					className={field}
					name="contact"
					defaultValue={now?.contact ?? ""}
					maxLength={200}
				/>
			</label>
			<label>
				<span>
					Contact email
					<Hint>
						Saving sends nothing. Later this address gets the decision, your
						questions and a link to the closing statement once it is released.
					</Hint>
				</span>
				<input
					type="email"
					className={field}
					name="email"
					maxLength={254}
					value={email}
					onChange={(event) => setEmail(event.target.value)}
				/>
			</label>
			{!!now?.mailed.length && email.trim() !== (now.email ?? "") && (
				<div
					role="status"
					className="col-span-full grid gap-1 border-l-4 border-warning pl-3"
				>
					{now.mailed.map((row) => (
						<p key={row.address}>
							{row.address} was sent{" "}
							{row.count === 1 ? "1 message" : `${row.count} messages`} with the
							status and a private link, the last on {moment(row.last)}.
							{row.until &&
								` That link still works until ${moment(row.until)}.`}
						</p>
					))}
					<p>
						Saving sends nothing.{" "}
						{email.trim()
							? "Only later messages go to the new address, and with them the link to a released statement."
							: "Without an address nobody gets a later message."}
					</p>
				</div>
			)}
			<label>
				Contact phone
				<input
					type="tel"
					className={field}
					name="phone"
					defaultValue={now?.phone ?? ""}
					maxLength={60}
				/>
			</label>
			<label className="col-span-full">
				Buyers, as far as known
				<input
					className={field}
					name="buyers"
					defaultValue={now?.buyers ?? ""}
					maxLength={500}
				/>
			</label>
			<label className="col-span-full">
				Notes
				<textarea
					className={field}
					name="notes"
					defaultValue={now?.notes ?? ""}
					rows={3}
					maxLength={3000}
				/>
			</label>
			{(matters.length > 0 || now?.otherMatter) && (
				<label className="col-span-full">
					Matter
					<select
						className={field}
						name="matter"
						defaultValue={now?.matter?.id ?? ""}
					>
						<option value="">
							{now?.otherMatter ? "One that you cannot open" : "None"}
						</option>
						{matters.map((row) => (
							<option key={row.id} value={row.id}>
								{row.label}
							</option>
						))}
					</select>
				</label>
			)}
			{choices.links && (
				<>
					{!!now?.threads.length && (
						<fieldset className="col-span-full grid gap-1">
							<legend>Linked conversations</legend>
							{now.threads.map((row) => (
								<label key={row.link}>
									<input
										type="checkbox"
										name="keep"
										value={row.link}
										defaultChecked
										disabled={!row.editable}
									/>{" "}
									{row.subject || "No subject"}
								</label>
							))}
						</fieldset>
					)}
					<label>
						Find a mail conversation
						<input
							type="search"
							className={field}
							placeholder="Subject or reference"
							value={search}
							onChange={(event) => find(event.target.value)}
							// It would send the form.
							onKeyDown={(event) => {
								if (event.key === "Enter") event.preventDefault();
							}}
						/>
					</label>
					<label>
						Conversation to link
						<select className={field} name="thread" defaultValue="">
							<option value="">None</option>
							{threads.map((row) => (
								<option key={row.id} value={row.id}>
									{row.label || "No subject"}
								</option>
							))}
						</select>
					</label>
				</>
			)}
		</>
	);
}
/** What both windows send of it. */
const detailsOf = (form: FormData) => {
	const v = (name: string) => String(form.get(name) ?? "");
	return {
		reporter: v("reporter"),
		contact: v("contact"),
		email: v("email").trim(),
		phone: v("phone"),
		buyers: v("buyers"),
		notes: v("notes"),
		threadId: v("thread") || null,
		matterId: v("matter") || null,
	};
};
const useChoices = (search: string) =>
	useQuery({
		queryKey: ["closings", "choices", search],
		queryFn: () => loadClosingChoices({ data: search }),
		placeholderData: (previous) => previous,
		retry: false,
		gcTime: 0,
	});
function EditForm({
	details,
	change,
}: {
	details: NonNullable<Closing["details"]>;
	change: ReturnType<typeof useChange>["change"];
}) {
	const [search, setSearch] = useState("");
	const { data, isError } = useChoices(search);
	if (isError) return <p role="alert">Closings unavailable.</p>;
	if (!data) return <p role="status">Loading…</p>;
	return (
		<DialogForm
			label="Save the details"
			className={grid}
			save={(form) =>
				change(
					{
						action: "details",
						...detailsOf(form),
						unlink: details.threads
							.filter(
								({ link, editable }) =>
									data.links && editable && !form.getAll("keep").includes(link),
							)
							.map(({ link }) => link),
					},
					"Details saved. Nobody was sent anything.",
				)
			}
		>
			<Details choices={data} search={search} find={setSearch} now={details} />
		</DialogForm>
	);
}

const originText = (row: Closing) =>
	row.recorded
		? `Entered by the board (${[row.recorded.by, row.recorded.office].filter(Boolean).join(", ")})`
		: "Sent with the closing request";

function useChange(closing: Closing) {
	const reread = useReread();
	const [busy, setBusy] = useState(false);
	async function change(
		input: { action: ClosingChange["action"] } & Record<string, unknown>,
		said: string,
	) {
		const data = closingChange.safeParse({
			...input,
			id: closing.id,
			revision: closing.revision,
		});
		if (!data.success) {
			refuse("Check the fields and try again.");
			return false;
		}
		setBusy(true);
		try {
			await updateClosing({ data: data.data });
			toast.success(said);
			return true;
		} catch (error) {
			refuse(failure(error));
			return false;
		} finally {
			await reread();
			setBusy(false);
		}
	}
	return { busy, change };
}
/** The answers to "Did it close?", one press each. */
export function ClosingAnswer({ closing }: { closing: Closing }) {
	const { busy, change } = useChange(closing);
	const { day } = closing;
	if (!day) return null;
	return (
		<fieldset
			disabled={busy}
			aria-label="Did it close?"
			className="flex min-w-0 flex-wrap gap-2"
		>
			<button
				type="button"
				className={button}
				onClick={() =>
					change({ action: "closed", closedOn: day }, "Recorded as closed.")
				}
			>
				Closed on {displayDay(day)}
			</button>
			<button
				type="button"
				className={button}
				title="Asks again in a week"
				onClick={() => change({ action: "wait" }, "Asks again in a week.")}
			>
				Not yet
			</button>
			<button
				type="button"
				className={button}
				onClick={() =>
					change(
						{ action: "off", reason: "The sale fell through" },
						"Recorded as called off.",
					)
				}
			>
				Fell through
			</button>
		</fieldset>
	);
}
const state = (row: Closing) =>
	row.outcome === "closed"
		? `Closed on ${displayDay(row.closedOn)}`
		: row.outcome === "off"
			? "Called off"
			: row.denied
				? "Request denied"
				: row.day
					? `Closing expected ${displayDay(row.day)}`
					: "Closing date not given";
/** What a list says of a closing beside its state. */
export const closingState = (row: Closing) =>
	row.outcome || row.day ? state(row) : "";
const Reason = () => (
	<label>
		Reason
		<input className={field} name="reason" required maxLength={1000} />
	</label>
);
const Day = ({ label, value }: { label: string; value?: string | null }) => (
	<label>
		{label}
		<input
			type="date"
			className={field}
			name="day"
			required
			defaultValue={value ?? ""}
		/>
	</label>
);

/** One closing with what is known of it, and what whoever handles it can do. */
export function ClosingFacts({
	closing: row,
	children,
}: {
	closing: Closing;
	children?: ReactNode;
}) {
	const { change } = useChange(row);
	const { details: d } = row;
	const facts: [string, ReactNode][] = [
		[
			"Reported by",
			[d?.reporter && reporters[d.reporter], d?.contact, d?.email, d?.phone]
				.filter(Boolean)
				.join(" · "),
		],
		["Buyers", d?.buyers],
		[
			"Notes",
			d?.notes && <span className="whitespace-pre-line">{d.notes}</span>,
		],
		[
			"Matter",
			d?.matter && (
				<RecordLink id={d.matter.id} className="underline">
					{d.matter.title}
				</RecordLink>
			),
		],
		[
			"Conversation",
			!!d?.threads.length &&
				d.threads.map((thread) => (
					<RecordLink
						key={thread.id}
						id={thread.id}
						className="block underline"
					>
						{thread.subject || "No subject"}
					</RecordLink>
				)),
		],
		["Origin", originText(row)],
	];
	const act =
		(
			action: ClosingChange["action"],
			key: "expectedOn" | "closedOn" | null,
			said: string,
		) =>
		(form: FormData) =>
			change(
				{
					action,
					...(key ? { [key]: String(form.get("day") ?? "") } : {}),
					...(action === "closed"
						? {}
						: { reason: String(form.get("reason") ?? "") }),
				},
				said,
			);
	return (
		<div className="grid min-w-0 gap-3 text-sm [overflow-wrap:anywhere]">
			<div>
				<p className="font-semibold">{state(row)}</p>
				{row.askOn && !row.due && (
					<p className="text-muted-foreground">
						Not closed yet. Asks again on {displayDay(row.askOn)}.
					</p>
				)}
			</div>
			<dl className="grid gap-x-4 gap-y-1 sm:grid-cols-[8rem_minmax(0,1fr)]">
				{facts.map(
					([label, value]) =>
						value && (
							<div key={label} className="contents">
								<dt className="text-muted-foreground">{label}</dt>
								<dd className="min-w-0">{value}</dd>
							</div>
						),
				)}
			</dl>
			{row.due && row.handles && (
				<div className="grid gap-2 border-l-4 border-warning pl-3">
					<p className="font-medium">Did it close?</p>
					<ClosingAnswer closing={row} />
				</div>
			)}
			{row.outcome === "closed" && !row.transferred && (
				<p>
					The register still has the earlier owner.
					{children === undefined && row.propertyId && (
						<>
							{" "}
							<RecordLink id={row.propertyId} className="underline">
								Transfer the home
							</RecordLink>
						</>
					)}
				</p>
			)}
			<div className="flex flex-wrap gap-2 empty:hidden">
				{children}
				{row.handles && row.open && (
					<>
						<DialogButton
							label={row.day ? "Change the date" : "Set the date"}
							className={button}
						>
							<DialogForm
								label="Save the date"
								save={act("reschedule", "expectedOn", "Date changed.")}
							>
								<Day label="Expected closing date" value={row.day} />
								<Reason />
							</DialogForm>
						</DialogButton>
						<DialogButton label="It closed" className={button}>
							<DialogForm
								label="Record as closed"
								save={act("closed", "closedOn", "Recorded as closed.")}
							>
								<Day label="Closed on" value={row.due ? row.day : null} />
							</DialogForm>
						</DialogButton>
						<DialogButton label="Call it off" className={button}>
							<DialogForm
								label="Record as called off"
								save={act("off", null, "Recorded as called off.")}
							>
								<Reason />
							</DialogForm>
						</DialogButton>
					</>
				)}
				{row.handles && row.recorded && d && !row.denied && (
					<DialogButton label="Edit the details" className={button} wide>
						<EditForm details={d} change={change} />
					</DialogButton>
				)}
				{row.handles && row.outcome && !row.denied && (
					<DialogButton label="Reopen the closing" className={button}>
						<DialogForm
							label="Reopen"
							save={act("reopen", null, "Closing reopened.")}
						>
							<Reason />
						</DialogForm>
					</DialogButton>
				)}
			</div>
		</div>
	);
}

export const useHomeClosings = (id: string) =>
	useQuery({
		queryKey: ["closings", "home", id],
		queryFn: () => loadHomeClosings({ data: id }),
		retry: false,
		gcTime: 0,
	});
/** On the page of a home: the closing that is expected, or the one to follow up. */
export function HomeClosings({
	id,
	panel,
	heading,
}: {
	id: string;
	panel: string;
	heading: string;
}) {
	const { data } = useHomeClosings(id);
	if (!data?.length) return null;
	return (
		<section className={`${panel} grid min-w-0 gap-4`}>
			<h2 className={heading}>{data.length > 1 ? "Closings" : "Closing"}</h2>
			{data.map((row) => (
				<ClosingFacts key={`${row.id} ${row.revision}`} closing={row}>
					<RecordLink id={row.id} className={button}>
						Open the request
					</RecordLink>
				</ClosingFacts>
			))}
		</section>
	);
}
