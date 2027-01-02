import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { type Column, Listing } from "#/components/listing";
import { fileOf } from "#/features/references/names";
import { RowLink } from "#/features/references/reference";
import { FormDialog, text } from "../accounting/parts";
import { button, input } from "../accounting/style";
import { card, grid, link } from "../billing/controls";
import { longDay } from "../reports/statement";
import {
	addressBox,
	type CardSize,
	cardRoom,
	cardSizes,
	defaultTexts,
	defaultTitle,
	enclosures,
	isOn,
	letterRoom,
	type MailingAction,
	type MailingKind,
	type MailingSettings,
	mailingAction,
	mailingKinds,
	periods,
	placeholders,
	textLimit,
} from "./mailings";
import { getMailings, saveMailing } from "./mailings.functions";

type Data = NonNullable<Awaited<ReturnType<typeof getMailings>>["result"]>;
type Next = Data["next"][number];
type Made = Data["made"][number];
type Asked =
	| { action: "run" | "skip" | "text"; next: Next }
	| { action: "mailed" | "correct"; made: Made }
	| { action: "settings"; kind: MailingKind };

function useMailingChange(said: (message: string) => void) {
	const cache = useQueryClient();
	return async (data: unknown) => {
		const parsed = mailingAction.safeParse(data);
		if (!parsed.success) {
			const [issue] = parsed.error.issues;
			return issue?.code === "custom" ? issue.message : "Check the fields.";
		}
		const { result, error } = await saveMailing({ data: parsed.data });
		if (error !== null) return error;
		said(result);
		await Promise.all(
			["mailings", "desk"].map((key) =>
				cache.invalidateQueries({ queryKey: [key] }),
			),
		);
	};
}
const days = (n: number) => (n === 1 ? "1 day" : `${n} days`);
const monthDay = (on: string) =>
	new Date(`2028-${on}`).toLocaleDateString("en-US", {
		timeZone: "UTC",
		month: "long",
		day: "numeric",
	});
/** What a rule does, in words. */
function summary(settings: MailingSettings) {
	if (!isOn(settings)) return "Off. Nothing is sent.";
	return [
		settings.kind === "update" && settings.on
			? `Every year on ${monthDay(settings.on)}`
			: `${days(settings.days ?? 0)} before ${settings.kind === "meeting" ? "each annual meeting, and others marked for it" : "the annual meeting"}`,
		settings.kind === "meeting" &&
			settings.size &&
			`postcard ${cardSizes[settings.size].label}`,
		settings.kind === "update" &&
			settings.statements.map((one) => enclosures[one]).join(", "),
		settings.post === "all"
			? "by post to every home, and by email to those who chose it"
			: "by email to those who chose it, and by post to the others",
		settings.draft && `text to check ${days(settings.draft)} before`,
	]
		.filter(Boolean)
		.join(" · ");
}
const columns: Column<Made>[] = [
	{ title: "Mailing", value: (row) => row.title, opens: true },
	{
		title: "Made",
		value: (row) => row.madeOn ?? row.createdOn,
		show: (row) => row.madeOn ?? "Skipped",
	},
	{ title: "Emailed", value: (row) => row.emailed, amount: true },
	{ title: "To print", value: (row) => row.print, amount: true },
	{
		title: "Mailed on",
		value: (row) => row.mailedOn ?? "",
		show: (row) => (row.mailedOn ? `${row.mailedOn} (${row.mailed})` : ""),
		wide: true,
	},
	{
		title: "Held",
		hint: "Not sent, because mail is limited to allowed addresses",
		value: (row) => row.held,
		amount: true,
		wide: true,
	},
	{
		title: "Not delivered",
		value: (row) => row.failed,
		amount: true,
		wide: true,
	},
];
const madeId = (row: Made) => row.id;

/** What the association mails by itself: the next ones, the rules, the past. */
export function Mailings() {
	const query = useQuery({
		queryKey: ["mailings"],
		queryFn: () => getMailings(),
		retry: false,
		gcTime: 0,
		refetchInterval: 30000,
	});
	const [message, setMessage] = useState("");
	const [asked, setAsked] = useState<Asked>();
	const change = useMailingChange(setMessage);
	const data = query.data?.result;
	if (!data)
		return (
			<p role={query.isPending ? "status" : "alert"}>
				{query.isPending
					? "Loading mailings…"
					: (query.data?.error ?? "Mailings did not load.")}
			</p>
		);
	const { access, next, rules, waiting, made } = data;
	const close = () => setAsked(undefined);
	const act = async (action: MailingAction) => {
		setMessage("");
		const problem = await change(action);
		if (problem) setMessage(problem);
	};
	return (
		<>
			<p role="status" className="empty:hidden">
				{message}
			</p>
			{next.map((one) => (
				<Ahead
					key={`${one.kind}/${one.key}`}
					next={one}
					access={access}
					ask={(action) => setAsked({ action, next: one })}
				/>
			))}
			{waiting.map((line) => (
				<p key={line}>{line}</p>
			))}
			<section className={card}>
				<h2 className="font-semibold">What goes out by itself</h2>
				<dl className="divide-y border-y">
					{(["meeting", "update"] as const).map((kind) => (
						<div
							key={kind}
							className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2"
						>
							<dt className="w-32 font-medium">{mailingKinds[kind]}</dt>
							<dd className="min-w-0 flex-1 basis-60">
								{summary(rules[kind].settings)}
							</dd>
							{access.publish && (
								<dd>
									<button
										type="button"
										className={button}
										onClick={() => setAsked({ action: "settings", kind })}
									>
										{rules[kind].revision ? "Change" : "Set up"}
									</button>
								</dd>
							)}
						</div>
					))}
				</dl>
				{!data.from && (
					<p>
						No return address. Enter the address of the association in Settings,
						Correspondence.
					</p>
				)}
			</section>
			<h2 className="font-semibold">Went out</h2>
			<Listing
				label="Mailings"
				local
				rows={made}
				columns={columns}
				id={madeId}
				empty="No mailings yet."
				detail={(row) => (
					<Detail
						row={row}
						access={access}
						act={act}
						ask={(action) => setAsked({ action, made: row })}
					/>
				)}
			/>
			{asked?.action === "settings" && (
				<Rules kind={asked.kind} data={data} close={close} change={change} />
			)}
			{asked?.action === "text" && (
				<FormDialog
					title={`Text: ${asked.next.title}`}
					submit="Save"
					wide
					close={close}
					save={(fields) =>
						change({
							action: "text",
							kind: asked.next.kind,
							key: asked.next.key,
							text: text(fields, "text"),
						})
					}
				>
					<Written kind={asked.next.kind} value={asked.next.text} />
				</FormDialog>
			)}
			{(asked?.action === "run" || asked?.action === "skip") && (
				<FormDialog
					title={`${asked.action === "run" ? "Send now" : "Skip"}: ${asked.next.title}`}
					submit={asked.action === "run" ? "Send now" : "Skip"}
					close={close}
					save={(fields) =>
						change({
							action: asked.action,
							kind: asked.next.kind,
							key: asked.next.key,
							reason: text(fields, "reason"),
						})
					}
				>
					<p>
						{asked.action === "run"
							? "The emails go out now and the print pack is made. It does not go out again on its day."
							: "This one does not go out. The one after it does."}
					</p>
					<Reason />
				</FormDialog>
			)}
			{asked?.action === "correct" && (
				<FormDialog
					title={`Corrected notice: ${asked.made.title}`}
					submit="Send corrected notice"
					close={close}
					save={(fields) =>
						change({
							action: "correct",
							id: asked.made.id,
							reason: text(fields, "reason"),
						})
					}
				>
					<p>
						A new notice goes to everybody, with the day, time and place as they
						are now. The first one is withdrawn.
					</p>
					<Reason />
				</FormDialog>
			)}
			{asked?.action === "mailed" && (
				<FormDialog
					title="Record as mailed"
					submit="Record"
					close={close}
					save={(fields) =>
						change({
							action: "mailed",
							id: asked.made.id,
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
							min={asked.made.madeOn ?? undefined}
							max={access.today}
							defaultValue={access.today}
						/>
					</label>
				</FormDialog>
			)}
		</>
	);
}
const Reason = () => (
	<label className="block">
		Reason
		<input className={input} name="reason" required maxLength={300} />
	</label>
);
const Written = ({
	kind,
	value,
	placeholder,
}: {
	kind: MailingKind;
	value: string;
	placeholder?: string;
}) => (
	<label className="block">
		Text
		<textarea
			className={input}
			name="text"
			rows={kind === "meeting" ? 4 : 10}
			maxLength={textLimit[kind]}
			placeholder={placeholder}
			defaultValue={value}
			title={`${placeholders[kind].map((one) => `{${one}}`).join(", ")} are filled in.`}
		/>
	</label>
);
const shown = (row: { ownerless: string[] }) =>
	row.ownerless.length > 0 && (
		<p>No owner on record: {row.ownerless.join(", ")}</p>
	);

/** What the application is about to send, worked out now. */
function Ahead({
	next,
	access,
	ask,
}: {
	next: Next;
	access: Data["access"];
	ask: (action: "run" | "skip" | "text") => void;
}) {
	const facts = [
		[next.email, "by email"],
		[next.held, "of them held, mail is limited"],
		[next.print, "to print"],
		[next.unreachable, "without a usable address"],
	].filter(([n]) => n);
	return (
		<section className={card}>
			<div className="flex flex-wrap items-center gap-2">
				<h2 className="mr-auto font-semibold">
					{mailingKinds[next.kind]} ·{" "}
					{next.passed ? "its day is over" : longDay(next.on)}
				</h2>
				{access.send && (
					<a
						className={button}
						target="_blank"
						rel="noreferrer"
						href={fileOf("mailing", next.meeting, { preview: next.kind })}
					>
						Preview
					</a>
				)}
				{access.manage && (
					<button type="button" className={button} onClick={() => ask("text")}>
						Edit text
					</button>
				)}
				{access.publish && (
					<>
						<button type="button" className={button} onClick={() => ask("run")}>
							Send now
						</button>
						<button
							type="button"
							className={button}
							onClick={() => ask("skip")}
						>
							Skip
						</button>
					</>
				)}
			</div>
			<p className="tabular-nums">
				{[
					next.title,
					...facts.map(([n, label]) => `${n} ${label}`),
					next.changed && "text changed",
				]
					.filter(Boolean)
					.join(" · ")}
			</p>
			<p>
				{next.passed
					? "This day was over when the rule was set, so it waits for you."
					: next.draftOn && !next.drafted
						? `It goes out by itself. The text is announced on ${longDay(next.draftOn)}.`
						: "It goes out by itself with the text as it is."}
			</p>
			{shown(next)}
		</section>
	);
}

function Detail({
	row,
	access,
	act,
	ask,
}: {
	row: Made;
	access: Data["access"];
	act: (action: MailingAction) => Promise<void>;
	ask: (action: "mailed" | "correct") => void;
}) {
	const why = row.by && `${row.by}: ${row.reason}`;
	if (row.state === "skipped")
		return (
			<section className={card}>
				<h2 className="font-semibold">{row.title}</h2>
				<p>Skipped by {why}</p>
				{access.publish && (
					<button
						type="button"
						className={button}
						onClick={() => void act({ action: "resume", id: row.id })}
					>
						Do not skip
					</button>
				)}
			</section>
		);
	const counts = [
		[row.emailed, "emailed"],
		[row.waiting, "waiting to send"],
		[row.held, "held, mail is limited"],
		[row.failed, "not delivered"],
	].filter(([n]) => n);
	return (
		<section className={card}>
			<h2 className="font-semibold">{row.title}</h2>
			<p>
				Made on {row.madeOn}
				{why ? ` · Sent by ${why}` : " · By itself"}
				{row.withdrawn && " · Withdrawn"}
			</p>
			{counts.length > 0 && (
				<p className="tabular-nums">
					{counts.map(([n, label]) => `${n} ${label}`).join(" · ")}
				</p>
			)}
			{row.changed && (
				<div className="flex flex-wrap items-center gap-3">
					<p role="alert">
						{row.changed === "cancelled"
							? "The meeting is canceled. Owners are not told by itself."
							: "The meeting changed its day, time or place after this notice."}
					</p>
					{row.changed === "moved" && access.publish && (
						<button
							type="button"
							className={button}
							onClick={() => ask("correct")}
						>
							Send corrected notice
						</button>
					)}
				</div>
			)}
			{access.send && (
				<div className="flex flex-wrap items-center gap-3">
					{row.pack && (
						<a
							className={link}
							target="_blank"
							rel="noreferrer"
							href={fileOf("mailing", row.noticeId, { type: "pack" })}
						>
							Print pack
						</a>
					)}
					{row.file && (
						<a
							className={link}
							target="_blank"
							rel="noreferrer"
							href={fileOf("mailing", row.noticeId, { type: "file" })}
						>
							PDF of the email
						</a>
					)}
					{row.mailedOn ? (
						<span>
							{row.mailed} mailed on {row.mailedOn}, recorded by {row.mailedBy}
						</span>
					) : (
						row.print > 0 && (
							<button
								type="button"
								className={button}
								onClick={() => ask("mailed")}
							>
								Record {row.print} as mailed
							</button>
						)
					)}
				</div>
			)}
			{shown(row)}
			{row.noticeId && (
				<RowLink id={row.noticeId} className={link}>
					Who got it and how
				</RowLink>
			)}
		</section>
	);
}

const months = Array.from({ length: 12 }, (_, index) => ({
	id: String(index + 1).padStart(2, "0"),
	name: new Date(Date.UTC(2028, index, 1)).toLocaleDateString("en-US", {
		timeZone: "UTC",
		month: "long",
	}),
}));
/** When one kind goes out, and what it looks like. Empty until somebody sets it. */
function Rules({
	kind,
	data,
	close,
	change,
}: {
	kind: MailingKind;
	data: Data;
	close: () => void;
	change: (data: unknown) => Promise<string | undefined>;
}) {
	const { settings, revision } = data.rules[kind];
	const [size, setSize] = useState<CardSize | "">(
		settings.kind === "meeting" ? (settings.size ?? "") : "",
	);
	const [when, setWhen] = useState(
		settings.kind === "update" && settings.on
			? "date"
			: settings.days
				? "before"
				: "",
	);
	const number = (fields: FormData, name: string) =>
		text(fields, name) ? Number(text(fields, name)) : null;
	const room = kind === "meeting" ? cardRoom[size || "6x4.25"] : letterRoom;
	const read = (fields: FormData) => {
		const left = number(fields, "left"),
			top = number(fields, "top");
		const shared = {
			draft: number(fields, "draft"),
			again: number(fields, "again"),
			people: fields.getAll("people").map(String),
			post: text(fields, "post") || null,
			address:
				left === null && top === null
					? null
					: { left: left ?? room.usual.left, top: top ?? room.usual.top },
			text: text(fields, "text"),
		};
		if (kind === "meeting")
			return {
				kind,
				...shared,
				days: number(fields, "days"),
				size: size || null,
			};
		return {
			kind,
			...shared,
			on:
				when === "date"
					? `${text(fields, "month")}-${text(fields, "day").padStart(2, "0")}`
					: null,
			days: when === "before" ? number(fields, "days") : null,
			title: text(fields, "title"),
			statements: fields.getAll("statements").map(String),
			period: text(fields, "period") || null,
			duplex: fields.has("duplex"),
		};
	};
	const own = settings.kind === "update" ? settings : undefined;
	const place = (name: "left" | "top", label: string) => (
		<label>
			{label}
			<input
				className={input}
				type="number"
				name={name}
				step="0.05"
				min={room.least[name]}
				max={room.most[name]}
				placeholder={String(room.usual[name])}
				defaultValue={settings.address?.[name] ?? ""}
				title={`The address takes ${addressBox.width} by ${addressBox.height} inches.`}
			/>
		</label>
	);
	const on = kind === "meeting" || when;
	return (
		<FormDialog
			title={mailingKinds[kind]}
			submit="Save"
			wide
			close={close}
			save={(fields) =>
				change({ action: "settings", revision, settings: read(fields) })
			}
		>
			<div className={grid}>
				{kind === "meeting" ? (
					<label>
						Days before the meeting
						<input
							className={input}
							type="number"
							name="days"
							min="1"
							max="365"
							placeholder="Off"
							defaultValue={settings.days ?? ""}
							title="For annual meetings, and for others with “Send the notice to owners”."
						/>
					</label>
				) : (
					<label>
						When
						<select
							className={input}
							value={when}
							onChange={(event) => setWhen(event.target.value)}
						>
							<option value="">Off</option>
							<option value="date">On a day of the year</option>
							<option value="before">Before the annual meeting</option>
						</select>
					</label>
				)}
				{when === "date" && kind === "update" && (
					<div className="flex gap-2">
						<label className="flex-1">
							Month
							<select
								className={input}
								name="month"
								required
								defaultValue={own?.on?.slice(0, 2) ?? ""}
							>
								<option value="">Choose</option>
								{months.map(({ id, name }) => (
									<option key={id} value={id}>
										{name}
									</option>
								))}
							</select>
						</label>
						<label className="w-20">
							Day
							<input
								className={input}
								type="number"
								name="day"
								min="1"
								max="31"
								required
								defaultValue={own?.on ? Number(own.on.slice(3)) : ""}
							/>
						</label>
					</div>
				)}
				{when === "before" && kind === "update" && (
					<label>
						Days before the meeting
						<input
							className={input}
							type="number"
							name="days"
							min="1"
							max="365"
							required
							defaultValue={settings.days ?? ""}
						/>
					</label>
				)}
				<label>
					By post to
					<select
						className={input}
						name="post"
						required={kind === "update" && !!when}
						defaultValue={settings.post ?? ""}
					>
						<option value="">Choose</option>
						<option value="all">Every home</option>
						<option value="rest">Owners who do not get it by email</option>
					</select>
				</label>
				{kind === "meeting" && (
					<label>
						Postcard
						<select
							className={input}
							value={size}
							onChange={(event) => setSize(event.target.value as CardSize)}
						>
							<option value="">Choose</option>
							{Object.entries(cardSizes).map(([id, { label }]) => (
								<option key={id} value={id}>
									{label}
								</option>
							))}
						</select>
					</label>
				)}
				<label>
					Text to check this many days before
					<input
						className={input}
						type="number"
						name="draft"
						min="1"
						max="90"
						placeholder="Not announced"
						defaultValue={settings.draft ?? ""}
						title="If nobody changes the text, it goes as it is."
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
				{place("left", "Address, inches from the left")}
				{place("top", "Address, inches from the top")}
			</div>
			{own && (
				<>
					<fieldset>
						<legend>Financial statements in the letter</legend>
						{Object.entries(enclosures).map(([id, label]) => (
							<label key={id} className="mr-4 inline-block">
								<input
									type="checkbox"
									name="statements"
									value={id}
									defaultChecked={own.statements.some((one) => one === id)}
									disabled={!data.access.books}
								/>{" "}
								{label}
							</label>
						))}
						{!data.access.books && (
							<p>Only somebody with the right to see the books adds them.</p>
						)}
					</fieldset>
					<div className={grid}>
						<label>
							Period of the statements
							<select
								className={input}
								name="period"
								defaultValue={own.period ?? ""}
							>
								<option value="">Choose</option>
								{Object.entries(periods).map(([id, label]) => (
									<option key={id} value={id}>
										{label}
									</option>
								))}
							</select>
						</label>
						<label>
							Title
							<input
								className={input}
								name="title"
								maxLength={120}
								placeholder={defaultTitle}
								defaultValue={own.title}
							/>
						</label>
					</div>
					<label className="block">
						<input type="checkbox" name="duplex" defaultChecked={own.duplex} />{" "}
						Printed on both sides, so each letter starts on a new sheet
					</label>
				</>
			)}
			{on && (
				<Written
					kind={kind}
					value={settings.text}
					placeholder={defaultTexts[kind]}
				/>
			)}
			<fieldset>
				<legend title="Each person can turn the notice off in their own settings.">
					Who is told to check, print and mail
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
					With nobody chosen, everybody who may send announcements.
				</p>
			</fieldset>
		</FormDialog>
	);
}
