import { useQuery } from "@tanstack/react-query";
import { createFileRoute, Link } from "@tanstack/react-router";
import { z } from "zod";
import { Correspondence } from "#/features/correspondence/panel";
import {
	Assignment,
	Checklist,
	Files,
	type Workspace,
} from "#/features/meetings/checklist";
import { Community } from "#/features/meetings/community";
import {
	local,
	Save,
	Text,
	time,
	timezone,
} from "#/features/meetings/controls";
import { readEvents } from "#/features/meetings/events.functions";
import { Body, field, heading, panel } from "#/features/site/published";
import { OpenVotes } from "#/features/voting/controls";
import { PublishedResults } from "#/features/voting/results";

export const Route = createFileRoute("/app/meetings")({
	validateSearch: z.object({ resolution: z.uuid().optional() }),
	component: Meetings,
});
type Row = Workspace["rows"][number];
function Schedule({ data, row }: { data: Workspace; row?: Row }) {
	// The server refuses these changes too. A vote may open after this page loads.
	const voting = !!row?.openVotes;
	return (
		<details className="space-y-3">
			<summary className="cursor-pointer font-semibold">
				{row ? "Edit and return to draft" : "Schedule meeting"}
			</summary>
			<p>
				Times in {timezone()}. A new revision needs fresh approval and stops
				notices linked to the previous schedule.
			</p>
			{voting && (
				<p
					className="rounded-lg border-l-4 border-l-warning bg-muted p-3"
					role="note"
				>
					A vote is open for this meeting. It stays open when you change the
					title, place, remote link, reminder, file or agenda. The calendar
					entry is hidden from members until it is approved again. The date,
					time, meeting type and audience cannot change until the vote is closed
					and locked or voided.
				</p>
			)}
			{row && !voting && row.preparedVotes > 0 && (
				<p className="rounded-lg bg-muted p-3" role="note">
					A vote is being prepared for this meeting. If you change the date,
					time, meeting type or audience, replace its draft before it can open.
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
						{["board", "committee", "officer", "members", "public"].map((k) => (
							<option key={k}>{k}</option>
						))}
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
				<Text name="agenda" title="Agenda" initial={row?.agenda} />
			</Save>
		</details>
	);
}
function Meetings() {
	const { resolution } = Route.useSearch();
	const { access, user } = Route.useRouteContext();
	const query = useQuery({
		queryKey: ["events", user.id, access.officeId],
		queryFn: () => readEvents(),
		gcTime: 0,
	});
	if (query.isError) return <p role="alert">Meetings unavailable.</p>;
	const data = query.data;
	if (!data) return <p role="status">Loading meetings…</p>;
	const has = (action: string) => access.actions.includes(action);
	const manage = has("meetings.manage"),
		approve = has("meetings.approve"),
		assign = has("checklists.manage");
	return (
		<section className="min-w-0 space-y-4 [overflow-wrap:anywhere]">
			<h1 className="text-3xl font-semibold tracking-tight">Meetings</h1>
			{access.actions.some((k) => k.startsWith("voting.")) && (
				<Link className="underline" to="/app/voting">
					Voting, proxies and quorum
				</Link>
			)}
			<OpenVotes scope={user.id + (access.officeId ?? "")} />
			{data.calendar.length || data.notices.length ? (
				<Community data={{ events: data.calendar, notices: data.notices }} />
			) : (
				<p>No meetings on your calendar.</p>
			)}
			{manage && (
				<section className={panel}>
					<Schedule data={data} />
				</section>
			)}
			{has("announcements.manage") && (
				<Link
					className="inline-block text-sm underline"
					to="/app/announcements"
				>
					Prepare a meeting notice
				</Link>
			)}
			{data.rows.map((row) => {
				const version = { id: row.id, revision: row.revision };
				const attendees = data.attendees.filter((t) => t.meetingId === row.id);
				const decisions = data.decisions.filter((t) => t.meetingId === row.id);
				const results = data.results.filter((t) => t.meetingId === row.id);
				const disclosures = data.disclosures.filter(
					(t) => t.meetingId === row.id,
				);
				const active = !row.cancelledAt && !row.minutesApprovedAt;
				return (
					<details
						key={row.id}
						className={panel}
						open={decisions.some((d) => d.id === resolution) || undefined}
					>
						<summary className="cursor-pointer">
							<strong className={heading}>{row.title}</strong> · {row.audience}{" "}
							·{" "}
							{row.cancelledAt
								? "Cancelled"
								: row.minutesApprovedAt
									? "Minutes released"
									: row.approvedAt
										? "Approved"
										: "Draft"}{" "}
							· v{row.revision}
						</summary>
						<p>
							{row.kind} · {row.startsAt.toLocaleString()} –{" "}
							{row.endsAt.toLocaleString()} · {row.location} {row.remoteUrl}
						</p>
						<Body text={row.agenda} />
						{row.fileName && (
							<a
								className="underline"
								href={`/api/documents?version=${row.evidenceId}`}
							>
								{row.fileName}
							</a>
						)}
						{manage &&
							active &&
							!row.minutes &&
							!attendees.length &&
							!decisions.length && (
								<Schedule key={row.revision} data={data} row={row} />
							)}
						<div className="flex flex-wrap gap-2">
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
									A vote is open. Close and lock it or void it before cancelling
									this meeting.
								</p>
							)}
						</div>
						{row.approvedAt && (
							<>
								<h2 className={heading}>
									Attendance · {attendees.length}
									{row.representedHomes > 0 &&
										` · ${row.representedHomes} ${row.representedHomes === 1 ? "home" : "homes"} represented, votes included`}
								</h2>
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
										<h2 className={heading}>Votes</h2>
										<PublishedResults results={results} />
									</>
								)}
								<h2 className={heading}>Resolutions</h2>
								{decisions.map((r) => (
									<div key={r.id}>
										<p>
											{r.title} · {r.decision} · {r.rationale}
										</p>
										{row.kind === "board" && row.minutesApprovedAt && (
											<Correspondence kind="resolution" id={r.id} />
										)}
									</div>
								))}
								{manage && active && (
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
								)}
								<h2 className={heading}>Conflicts and recusals</h2>
								{disclosures.map((c) => (
									<p key={c.id}>
										{attendees.find((t) => t.id === c.attendanceId)?.name} ·{" "}
										{decisions.find((t) => t.id === c.resolutionId)?.title ??
											"Meeting"}{" "}
										· {c.recused ? "Recused" : "Disclosed"} · {c.reason}
									</p>
								))}
								{manage && active && attendees.length > 0 && (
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
								)}
								{manage && active && assign && (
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
								)}
								<h2 className={heading}>Minutes</h2>
								{row.minutes && <Body text={row.minutes} />}
								{manage && active && (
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
								)}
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
					</details>
				);
			})}
			{(assign || has("checklists.work")) && (
				<Checklist data={data} manage={assign} />
			)}
		</section>
	);
}
