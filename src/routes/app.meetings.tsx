import { useQuery } from "@tanstack/react-query";
import { createFileRoute, Link } from "@tanstack/react-router";
import { z } from "zod";
import { DialogButton } from "#/components/dialog";
import { type Column, Listing } from "#/components/listing";
import {
	PageHeader,
	Section,
	segment,
	TabLink,
	Tabs,
} from "#/components/section";
import { Correspondence } from "#/features/correspondence/panel";
import { RecordClosing } from "#/features/forms/closings";
import { CalendarView } from "#/features/meetings/calendar-view";
import {
	Assignment,
	Checklist,
	Files,
	ownTasks,
	StartCycle,
	type Workspace,
} from "#/features/meetings/checklist";
import { Calendar, Notices } from "#/features/meetings/community";
import {
	local,
	Save,
	Text,
	time,
	timezone,
} from "#/features/meetings/controls";
import { readEvents } from "#/features/meetings/events.functions";
import { pageIn, useOpenRecord } from "#/features/references/record";
import { Reference } from "#/features/references/reference";
import { Body, field, heading, primary } from "#/features/site/published";
import { OpenVotes } from "#/features/voting/controls";
import { PublishedResults } from "#/features/voting/results";

const views = [
	"upcoming",
	"calendar",
	"earlier",
	"notices",
	"checklist",
] as const;
export const Route = createFileRoute("/app/meetings")({
	staticData: { section: true },
	validateSearch: z.object({
		view: z.enum(views).optional().catch(undefined),
		// The whole checklist, for whoever manages it.
		all: z.literal(true).optional().catch(undefined),
		// The checklist by status in columns, instead of the list.
		board: z.literal(true).optional().catch(undefined),
		// The calendar as a list, and the month it shows.
		list: z.literal(true).optional().catch(undefined),
		month: z
			.string()
			.regex(/^(19|20)\d\d-(0[1-9]|1[0-2])$/)
			.optional()
			.catch(undefined),
	}),
	component: Meetings,
});
type Row = Workspace["rows"][number];
const rowId = (row: Row) => row.id;
const state = (row: Row) =>
	row.cancelledAt
		? "Cancelled"
		: row.minutesApprovedAt
			? "Minutes released"
			: row.approvedAt
				? "Approved"
				: "Draft";
const columns: Column<Row>[] = [
	{
		title: "Date",
		value: (row) => row.startsAt.getTime(),
		show: (row) => row.startsAt.toLocaleDateString("en-US"),
	},
	{ title: "Meeting", value: (row) => row.title, opens: true },
	{
		title: "Type",
		value: (row) => row.kind,
		show: (row) => <span className="capitalize">{row.kind}</span>,
		wide: true,
	},
	{
		title: "Audience",
		value: (row) => row.audience,
		show: (row) => <span className="capitalize">{row.audience}</span>,
		wide: true,
	},
	{ title: "State", value: state },
	{ title: "Version", value: (row) => row.revision, amount: true, wide: true },
];
function Schedule({ data, row }: { data: Workspace; row?: Row }) {
	// The server refuses these changes too. A vote may open after this page loads.
	const voting = !!row?.openVotes;
	return (
		<DialogButton
			label={row ? "Edit meeting" : "Schedule meeting"}
			className={row ? undefined : primary}
			wide
		>
			<div className="space-y-3">
				<p className="text-muted-foreground">
					Times in {timezone()}.
					{row &&
						" The meeting returns to draft. It needs fresh approval, and notices linked to the previous schedule stop."}
				</p>
				{voting && (
					<p className="border-l-4 border-warning pl-3" role="note">
						A vote is open for this meeting. It stays open when you change the
						title, place, remote link, reminder, file or agenda. The calendar
						entry is hidden from members until it is approved again. The date,
						time, meeting type and audience cannot change until the vote is
						closed and locked or voided.
					</p>
				)}
				{row && !voting && row.preparedVotes > 0 && (
					<p className="border-l-4 border-primary pl-3" role="note">
						A vote is being prepared for this meeting. If you change the date,
						time, meeting type or audience, replace its draft before it can
						open.
					</p>
				)}
				<Save
					grid
					label="Save schedule"
					event={(v) => ({
						action: "schedule",
						existing: row ? { id: row.id, revision: row.revision } : undefined,
						title: v.title,
						kind: voting ? row.kind : (v.kind as Row["kind"]),
						audience: voting ? row.audience : (v.audience as Row["audience"]),
						location: v.location,
						remoteUrl: v.remoteUrl,
						startsAt: voting ? row.startsAt.toISOString() : time(v.startsAt),
						endsAt: voting ? row.endsAt.toISOString() : time(v.endsAt),
						remindAt: time(v.remindAt),
						agenda: v.agenda,
						sendNotice: !!v.sendNotice,
						evidenceId: v.evidenceId,
					})}
				>
					<label>
						Title
						<input
							name="title"
							required
							defaultValue={row?.title}
							className={field}
						/>
					</label>
					<label>
						Meeting type
						<select
							name="kind"
							defaultValue={row?.kind}
							className={`${field} disabled:opacity-60`}
							disabled={voting}
						>
							{["annual", "special", "board", "committee"].map((k) => (
								<option key={k}>{k}</option>
							))}
						</select>
					</label>
					<label>
						Audience
						<select
							name="audience"
							className={`${field} disabled:opacity-60`}
							disabled={voting}
							defaultValue={row?.audience}
						>
							{["board", "committee", "officer", "members", "public"].map(
								(k) => (
									<option key={k}>{k}</option>
								),
							)}
						</select>
					</label>
					<Files data={data} value={row?.evidenceId} />
					<label>
						Location
						<input
							name="location"
							defaultValue={row?.location}
							className={field}
						/>
					</label>
					<label>
						Remote link
						<input
							type="url"
							pattern="https://.*"
							name="remoteUrl"
							defaultValue={row?.remoteUrl ?? ""}
							className={field}
						/>
					</label>
					<label>
						Start
						<input
							type="datetime-local"
							name="startsAt"
							required
							disabled={voting}
							defaultValue={local(row?.startsAt)}
							className={`${field} disabled:opacity-60`}
						/>
					</label>
					<label>
						End
						<input
							type="datetime-local"
							name="endsAt"
							required
							disabled={voting}
							defaultValue={local(row?.endsAt)}
							className={`${field} disabled:opacity-60`}
						/>
					</label>
					<label>
						Portal reminder
						<input
							type="datetime-local"
							name="remindAt"
							defaultValue={local(row?.remindAt)}
							className={field}
						/>
					</label>
					<label title="Goes by post and email as set under Announcements, Mailings. Owners always get the notice of an annual meeting.">
						<input
							type="checkbox"
							name="sendNotice"
							defaultChecked={row?.sendNotice}
						/>{" "}
						Send the notice to owners
					</label>
					<Text name="agenda" title="Agenda" initial={row?.agenda} />
				</Save>
			</div>
		</DialogButton>
	);
}
function Meetings() {
	const search = Route.useSearch();
	const navigate = Route.useNavigate();
	const record = useOpenRecord();
	const { access, user } = Route.useRouteContext();
	const query = useQuery({
		queryKey: ["events", user.id, access.officeId],
		queryFn: () => readEvents(),
		gcTime: 0,
	});
	const { data } = query;
	const has = (action: string) => access.actions.includes(action);
	const manage = has("meetings.manage"),
		assign = has("checklists.manage");
	const over = (row: Row) => row.endsAt.getTime() < Date.now();
	// A link names the resolution, which opens its meeting.
	const decided = data?.decisions.find((d) => d.id === record?.id)?.meetingId;
	const view = pageIn(views, search.view, record) ?? "upcoming";
	const { all = false } = search;
	const earlier = view === "earlier";
	const meetings = view === "upcoming" || earlier;
	const rows = (data?.rows ?? []).filter((row) => over(row) === earlier);
	const calendar = (data?.calendar ?? []).filter((row) => row.past === earlier);
	const open = (items: Workspace["items"]) =>
		items.filter((row) => row.status !== "complete").length;
	return (
		<Section
			at={view}
			counts={data && { notices: data.notices.length }}
			countLabel="notices"
		>
			{query.isError ? (
				<p role="alert">Meetings unavailable.</p>
			) : !data ? (
				<p role="status">Loading meetings…</p>
			) : (
				<section className="min-w-0 space-y-4 text-sm [overflow-wrap:anywhere]">
					<PageHeader
						title={
							view === "upcoming"
								? "Meetings"
								: earlier
									? "Earlier meetings"
									: view === "calendar"
										? "Calendar"
										: view === "checklist"
											? "Annual checklist and follow-ups"
											: undefined
						}
					>
						{(view === "upcoming" || view === "calendar") && manage && (
							<Schedule data={data} />
						)}
						{view === "calendar" && <RecordClosing />}
						{view === "checklist" && (assign || has("checklists.work")) && (
							<>
								<nav aria-label="View of the checklist" className="flex">
									{[false, true].map((one) => (
										<Link
											key={String(one)}
											to="/app/meetings"
											search={{
												view,
												all: all || undefined,
												board: one || undefined,
											}}
											activeOptions={{ exact: true }}
											className={`${segment} ${one ? "-ml-px" : ""}`}
										>
											{one ? "Board" : "List"}
										</Link>
									))}
								</nav>
								{all && assign && <StartCycle />}
							</>
						)}
					</PageHeader>
					{view === "upcoming" && (
						<OpenVotes scope={user.id + (access.officeId ?? "")} />
					)}
					{view === "calendar" && (
						<CalendarView
							scope={user.id + (access.officeId ?? "")}
							month={search.month}
							list={!!search.list}
							onMonth={(month) =>
								navigate({ search: { view: "calendar", month } })
							}
						/>
					)}
					{meetings && (
						<>
							{calendar.length > 0 ? (
								<div className="space-y-3 border-b pb-3">
									<Calendar events={calendar} records={rows.map(rowId)} />
								</div>
							) : (
								!rows.length && (
									<p>
										{earlier
											? "No earlier meetings."
											: "No meetings on your calendar."}
									</p>
								)
							)}
							{rows.length > 0 && (
								<>
									<h2 className={heading}>Meeting records</h2>
									<Listing
										key={view}
										label="Meeting records"
										rows={rows}
										columns={columns}
										id={rowId}
										open={decided}
										sort={{ by: "Date", down: earlier }}
										detail={(row) => (
											<MeetingRecord key={row.id} data={data} row={row} />
										)}
									/>
								</>
							)}
						</>
					)}
					{view === "notices" && (
						<>
							{has("announcements.manage") && (
								<Link
									className="inline-block underline"
									to="/app/announcements"
								>
									Prepare a meeting notice
								</Link>
							)}
							<Notices notices={data.notices} />
							{!data.notices.length && <p>No notices.</p>}
						</>
					)}
					{(assign || has("checklists.work")) && view === "checklist" && (
						<>
							<Tabs label="Checklist">
								{[false, true].map((every) => (
									<TabLink
										key={String(every)}
										to="/app/meetings"
										search={{
											view,
											all: every || undefined,
											board: search.board,
										}}
										current={all === every}
										count={open(every ? data.items : ownTasks(data))}
										countLabel="open"
									>
										{every ? "All tasks" : "Tasks of my offices"}
									</TabLink>
								))}
							</Tabs>
							<Checklist
								board={!!search.board && !record}
								key={String(all)}
								data={data}
								manage={assign}
								items={all ? data.items : ownTasks(data)}
							/>
						</>
					)}
				</section>
			)}
		</Section>
	);
}
function MeetingRecord({ data, row }: { data: Workspace; row: Row }) {
	const { access } = Route.useRouteContext();
	const has = (action: string) => access.actions.includes(action);
	const manage = has("meetings.manage"),
		approve = has("meetings.approve"),
		assign = has("checklists.manage");
	const version = { id: row.id, revision: row.revision };
	const attendees = data.attendees.filter((t) => t.meetingId === row.id);
	const decisions = data.decisions.filter((t) => t.meetingId === row.id);
	const results = data.results.filter((t) => t.meetingId === row.id);
	const disclosures = data.disclosures.filter((t) => t.meetingId === row.id);
	const active = !row.cancelledAt && !row.minutesApprovedAt;
	return (
		<div className="space-y-3">
			<h3 className={heading}>{row.title}</h3>
			<p className="text-muted-foreground">
				{row.audience} · {state(row)} · v{row.revision}
			</p>
			<p>
				{row.kind} · {row.startsAt.toLocaleString()} –{" "}
				{row.endsAt.toLocaleString()} · {row.location} {row.remoteUrl}
			</p>
			<Body text={row.agenda} />
			{row.fileHref && (
				<a className="underline" href={row.fileHref}>
					{row.fileName}
				</a>
			)}
			<div className="flex flex-wrap gap-2">
				{manage &&
					active &&
					!row.minutes &&
					!attendees.length &&
					!decisions.length && (
						<Schedule key={row.revision} data={data} row={row} />
					)}
				{approve && active && !row.approvedAt && (
					<Save
						label="Approve calendar release"
						event={() => ({ action: "approve", ...version })}
					/>
				)}
				{manage && active && !row.openVotes && (
					<Save
						label="Cancel meeting"
						event={() => ({ action: "cancel", ...version })}
					/>
				)}
				{manage && active && row.openVotes > 0 && (
					<p>
						A vote is open. Close and lock it or void it before cancelling this
						meeting.
					</p>
				)}
			</div>
			{row.approvedAt && (
				<>
					<h4 className="border-t pt-3 font-semibold">
						Attendance · {attendees.length}
						{row.representedHomes > 0 &&
							` · ${row.representedHomes} ${row.representedHomes === 1 ? "home" : "homes"} represented, votes included`}
					</h4>
					{attendees.map((t) => (
						<p key={t.id}>
							{t.name} {t.property && `· ${t.property}`} · {t.method} ·{" "}
							{t.createdAt.toLocaleTimeString()}
						</p>
					))}
					{manage && active && (
						<Save
							label="Check in"
							event={(v) => ({
								action: "attend",
								...version,
								name: v.name,
								method: v.method as "remote" | "in person",
							})}
						>
							<label>
								Name
								<input name="name" className={field} required />
							</label>
							<label>
								Method
								<select className={field} name="method">
									<option>in person</option>
									<option>remote</option>
								</select>
							</label>
						</Save>
					)}
					{results.length > 0 && (
						<>
							<h4 className="font-semibold">Votes</h4>
							<PublishedResults results={results} />
						</>
					)}
					<div className="flex flex-wrap items-center justify-between gap-2 border-t pt-3">
						<h4 className="font-semibold">Resolutions</h4>
						<div className="flex flex-wrap gap-2">
							{manage && active && (
								<DialogButton label="Record resolution">
									<Save
										label="Record resolution"
										event={(v) => ({
											action: "resolve",
											...version,
											title: v.title,
											decision: v.decision as
												| "adopted"
												| "rejected"
												| "deferred",
											rationale: v.rationale,
										})}
									>
										<label>
											Resolution
											<input name="title" required className={field} />
										</label>
										<label>
											Decision
											<select name="decision" required className={field}>
												<option value="">Select</option>
												<option>adopted</option>
												<option>rejected</option>
												<option>deferred</option>
											</select>
										</label>
										<label>
											Rationale
											<textarea name="rationale" required className={field} />
										</label>
									</Save>
								</DialogButton>
							)}
							{manage && active && assign && (
								<DialogButton label="Assign follow-up">
									<Save
										label="Assign follow-up"
										event={(v) => ({
											action: "task",
											...version,
											title: v.title,
											officeId: v.officeId,
											dueOn: v.dueOn,
										})}
									>
										<label>
											Action
											<input required name="title" className={field} />
										</label>
										<Assignment data={data} />
									</Save>
								</DialogButton>
							)}
						</div>
					</div>
					{decisions.map((r) => (
						<div key={r.id}>
							<p>
								{r.title} · {r.decision} · {r.rationale}
							</p>
							<Reference id={r.id} />
							{row.kind === "board" && row.minutesApprovedAt && (
								<Correspondence kind="resolution" id={r.id} />
							)}
						</div>
					))}
					<div className="flex flex-wrap items-center justify-between gap-2 border-t pt-3">
						<h4 className="font-semibold">Conflicts and recusals</h4>
						{manage && active && attendees.length > 0 && (
							<DialogButton label="Record disclosure">
								<Save
									label="Record disclosure"
									event={(v) => ({
										action: "conflict",
										...version,
										reason: v.reason,
										attendanceId: v.attendanceId,
										resolutionId: v.resolutionId,
										recused: !!v.recused,
									})}
								>
									<label>
										Participant
										<select name="attendanceId" className={field} required>
											{attendees.map((t) => (
												<option key={t.id} value={t.id}>
													{t.name}
												</option>
											))}
										</select>
									</label>
									<label>
										Scope
										<select name="resolutionId" className={field}>
											<option value="">Meeting</option>
											{decisions.map((t) => (
												<option key={t.id} value={t.id}>
													{t.title}
												</option>
											))}
										</select>
									</label>
									<label>
										Reason
										<input className={field} required name="reason" />
									</label>
									<label>
										<input type="checkbox" name="recused" /> Recused
									</label>
								</Save>
							</DialogButton>
						)}
					</div>
					{disclosures.map((c) => (
						<p key={c.id}>
							{attendees.find((t) => t.id === c.attendanceId)?.name} ·{" "}
							{decisions.find((t) => t.id === c.resolutionId)?.title ??
								"Meeting"}{" "}
							· {c.recused ? "Recused" : "Disclosed"} · {c.reason}
						</p>
					))}
					<div className="flex flex-wrap items-center justify-between gap-2 border-t pt-3">
						<h4 className="font-semibold">Minutes</h4>
						{manage && active && (
							<DialogButton label="Edit minutes" wide>
								<Save
									label="Save minutes"
									event={(v) => ({
										action: "minutes",
										...version,
										minutes: v.minutes,
									})}
								>
									<Text
										name="minutes"
										title="Minutes draft"
										initial={row.minutes ?? ""}
									/>
								</Save>
							</DialogButton>
						)}
					</div>
					{row.minutes && <Body text={row.minutes} />}
					{approve && active && row.minutes && (
						<Save
							label="Approve and release minutes and resolutions"
							event={() => ({
								action: "approveMinutes",
								...version,
								recordRevision: row.recordRevision,
							})}
						/>
					)}
				</>
			)}
		</div>
	);
}
