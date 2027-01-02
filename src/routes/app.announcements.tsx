import { IconPlus } from "@tabler/icons-react";
import { useQuery } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { useState } from "react";
import { z } from "zod";
import { type Column, Listing } from "#/components/listing";
import { Filter, PageHeader, Section, Toolbar } from "#/components/section";
import { type Channel, channels } from "#/features/communications/channels";
import { Mailings } from "#/features/communications/mailings-view";
import { Dialog } from "#/features/documents/dialog";
import { Save, Text, time, timezone } from "#/features/meetings/controls";
import { readDesk } from "#/features/meetings/events.functions";
import { statusText, willHold } from "#/features/outbound/model";
import { shortAddress } from "#/features/properties/address";
import { fileOf } from "#/features/references/names";
import { pageIn, useOpenRecord } from "#/features/references/record";
import { Body, button, field, heading } from "#/features/site/published";

const views = ["drafts", "scheduled", "sent", "mailings"] as const;
export const Route = createFileRoute("/app/announcements")({
	staticData: { section: true },
	validateSearch: z.object({ view: z.enum(views).optional().catch(undefined) }),
	component: Announcements,
});
type Desk = Awaited<ReturnType<typeof readDesk>>;
type Row = Desk["drafts"][number];
const rowId = (row: Row) => row.id;
const status = (row: Row) =>
	row.withdrawnAt
		? "Withdrawn"
		: !row.approvedAt
			? "Draft"
			: row.expiresAt < new Date()
				? "Expired"
				: row.startsAt > new Date()
					? "Scheduled"
					: "Sent";
const viewOf = (row: Row) =>
	status(row) === "Draft"
		? "drafts"
		: status(row) === "Scheduled"
			? "scheduled"
			: "sent";
// The queue that writes the emails and letters is read every minute.
const waiting = (row: Row) =>
	status(row) === "Sent" &&
	!row.plannedAt &&
	row.channels.some((way) => way !== "portal");
const outcomes = ["Sent", "Expired", "Withdrawn"] as const;
type Outcome = "all" | (typeof outcomes)[number];
const stamp = (value: Date) =>
	value.toLocaleString("en-US", { dateStyle: "medium", timeStyle: "short" });
const columns: Column<Row>[] = [
	{ title: "Title", value: (row) => row.title, opens: true },
	{
		title: "Type",
		value: (row) => (row.kind === "official" ? "Official notice" : "News"),
		wide: true,
	},
	{
		title: "Audience",
		value: (row) => `${row.audience} ${row.section ?? ""}`.trim(),
		show: (row) => (
			<span className="capitalize">
				{row.audience} {row.section}
			</span>
		),
		wide: true,
	},
	{
		title: "Release",
		value: (row) => row.startsAt.getTime(),
		show: (row) => stamp(row.startsAt),
	},
	{
		title: "Expires",
		value: (row) => row.expiresAt.getTime(),
		show: (row) => stamp(row.expiresAt),
		wide: true,
	},
	{ title: "Status", value: status },
];
const wayNames: Record<Channel, string> = {
	portal: "Portal",
	email: "Email",
	post: "Post",
};
const wayName = (way: Channel, row: Row) =>
	way === "portal" && row.audience === "public" ? "Public site" : wayNames[way];
const association = "Association address";
/** Which ways it went, and who the email came from. */
const sentBy = (row: Row, mailboxes: Desk["mailboxes"]) =>
	row.channels
		.map((way) =>
			way !== "email"
				? wayName(way, row)
				: `Email from ${
						row.mailboxId
							? (mailboxes.find((b) => b.id === row.mailboxId)?.title ??
								"a restricted mailbox")
							: association
					}`,
		)
		.join(" · ");
/** Releases a draft the ways the sender picks here. */
function Release({
	row,
	reach,
	mailboxes,
	sends,
}: {
	row: Row;
	reach?: Desk["reach"][number];
	mailboxes: Desk["mailboxes"];
	sends: boolean;
}) {
	// Readers of a meeting are not a list of homes. They get it in the portal.
	const offered = channels.filter(
		(way) => way === "portal" || (sends && row.audience !== "meeting"),
	);
	const [picked, setPicked] = useState<Channel[]>(
		offered.filter((way) => way !== "post" || row.kind === "official"),
	);
	const has = (way: Channel) => picked.includes(way);
	const from = mailboxes.filter((box) => box.sends);
	const { email, rest, held } = reach ?? { email: 0, rest: 0, held: 0 };
	const people = (count: number) =>
		count === 1 ? "1 person" : `${count} people`;
	const result = !(has("email") || has("post"))
		? []
		: !reach
			? ["Nobody on the register is in this audience."]
			: has("email")
				? [
						`${people(email)} by email.`,
						rest > 0 &&
							(has("post")
								? `${people(rest)} by post.`
								: `${people(rest)} did not choose email and ${rest === 1 ? "gets" : "get"} nothing.`),
						willHold(held, email),
					]
				: [`${people(email + rest)} by post.`];
	return (
		<Save
			label="Approve release"
			notice={(v) => ({
				action: "approve",
				id: row.id,
				channels: picked,
				mailboxId: v.mailboxId ?? "",
			})}
		>
			<fieldset className="flex flex-wrap items-center gap-3">
				<legend className="sr-only">Send by</legend>
				{offered.map((way) => (
					<label key={way}>
						<input
							type="checkbox"
							checked={has(way)}
							required={!picked.length}
							onChange={(event) =>
								setPicked(
									offered.filter((one) =>
										one === way ? event.target.checked : has(one),
									),
								)
							}
						/>{" "}
						{wayName(way, row)}
					</label>
				))}
			</fieldset>
			{has("email") && (
				<label>
					From
					<select
						name="mailboxId"
						className={field}
						defaultValue={from[0]?.id ?? ""}
					>
						{from.map((box) => (
							<option key={box.id} value={box.id}>
								{box.title}
							</option>
						))}
						<option value="">{association}</option>
					</select>
				</label>
			)}
			<p role="status" className="w-full empty:hidden">
				{result.filter(Boolean).join(" ")}
			</p>
		</Save>
	);
}
/** The letters that wait to be posted, all at once. */
function Mailing({ id, letters }: { id: string; letters: Desk["deliveries"] }) {
	const count = letters.length;
	return (
		<div className="flex flex-wrap items-center gap-2">
			<span>{count} by post</span>
			<a
				target="_blank"
				rel="noreferrer"
				href={fileOf("mailing", id)}
				className={button}
			>
				Print {count} {count === 1 ? "letter" : "letters"}
			</a>
			<Save
				label={`Record ${count} as mailed`}
				notice={() => ({ action: "mailed", ids: letters.map((d) => d.id) })}
			/>
		</div>
	);
}
function Announcements() {
	const { access, user } = Route.useRouteContext();
	const has = (action: string) =>
		access.actions.includes(`announcements.${action}`);
	const desk = useQuery({
		queryKey: ["desk", user.id, access.officeId],
		queryFn: () => readDesk(),
		gcTime: 0,
		refetchInterval: ({ state: { data } }) =>
			data?.drafts.some(waiting) ? 5000 : 60000,
	});
	const view =
		pageIn(views, Route.useSearch().view, useOpenRecord()) ?? "drafts";
	const [adding, setAdding] = useState(false);
	const [outcome, setOutcome] = useState<Outcome>("all");
	const close = () => setAdding(false);
	const { data } = desk;
	const count = (name: string) =>
		data?.drafts.filter((row) => viewOf(row) === name).length;
	return (
		<Section
			at={view}
			counts={{
				drafts: count("drafts"),
				scheduled: count("scheduled"),
				sent: count("sent"),
			}}
			countLabel="announcements"
		>
			{view === "mailings" ? (
				<section className="min-w-0 space-y-4 text-sm [overflow-wrap:anywhere]">
					<PageHeader title="Mailings" />
					<Mailings />
				</section>
			) : desk.isError ? (
				<p role="alert">Announcements unavailable.</p>
			) : !data ? (
				<p role="status">Loading announcements…</p>
			) : (
				<section className="min-w-0 space-y-4 text-sm [overflow-wrap:anywhere]">
					<PageHeader>
						{has("manage") && view !== "sent" && (
							<button
								type="button"
								className={button}
								onClick={() => setAdding(true)}
							>
								<IconPlus size={17} className="inline" aria-hidden /> New
								announcement
							</button>
						)}
					</PageHeader>
					{adding && (
						<Dialog title="New announcement" wide close={close}>
							<p>Times in {timezone()}.</p>
							<Save
								grid
								label="Save draft"
								done={close}
								notice={(v) => ({
									action: "draft",
									kind: v.kind as "official" | "news",
									title: v.title,
									body: v.body,
									audience: v.audience as
										| "meeting"
										| "homes"
										| "public"
										| "owners"
										| "residents",
									section: v.section,
									pinned: !!v.pinned,
									urgent: !!v.urgent,
									startsAt: time(v.startsAt),
									expiresAt: time(v.expiresAt),
									meetingId: v.meetingId,
								})}
							>
								<label>
									Type
									<select className={field} name="kind">
										<option value="news">News</option>
										<option value="official">Official notice</option>
									</select>
								</label>
								<label>
									Title
									<input
										className={field}
										name="title"
										maxLength={180}
										required
									/>
								</label>
								<label>
									Audience
									<select className={field} name="audience">
										<option value="meeting">
											Meeting audience · portal only
										</option>
										<option value="homes">All homes</option>
										<option value="owners">Owners</option>
										<option value="residents">Residents</option>
										<option value="public">Public site and all homes</option>
									</select>
								</label>
								<label>
									Property section (private only)
									<input name="section" className={field} />
								</label>
								<label>
									Release
									<input
										name="startsAt"
										type="datetime-local"
										required
										className={field}
									/>
								</label>
								<label>
									Expires
									<input
										name="expiresAt"
										type="datetime-local"
										required
										className={field}
									/>
								</label>
								<label>
									Link to meeting
									<select name="meetingId" className={field}>
										<option value="">None</option>
										{data.events.map((b) => (
											<option key={b.id} value={b.id}>
												{b.title} · {b.startsAt.toLocaleDateString()}
											</option>
										))}
									</select>
								</label>
								<label>
									<input name="pinned" type="checkbox" /> Pin at top
								</label>
								<label>
									<input name="urgent" type="checkbox" /> Urgent
								</label>
								<Text name="body" title="Message" />
							</Save>
						</Dialog>
					)}
					{view === "sent" && (
						<Toolbar label="Sent announcements" className="pb-2">
							<Filter
								label="Status"
								value={outcome}
								onChange={setOutcome}
								choices={(["all", ...outcomes] as const).map((id) => ({
									id,
									label: id === "all" ? "All" : id,
									count: data.drafts.filter(
										(row) =>
											viewOf(row) === "sent" &&
											(id === "all" || status(row) === id),
									).length,
								}))}
							/>
						</Toolbar>
					)}
					<Listing
						key={view}
						label={view === "sent" ? "Sent announcements" : "Announcements"}
						rows={data.drafts.filter(
							(row) =>
								viewOf(row) === view &&
								(view !== "sent" ||
									outcome === "all" ||
									status(row) === outcome),
						)}
						all={data.drafts}
						columns={columns}
						id={rowId}
						empty={
							view === "drafts"
								? "No drafts."
								: view === "scheduled"
									? "Nothing is scheduled."
									: outcome === "all"
										? "Nothing is sent yet."
										: "No announcements with this status."
						}
						detail={(row) => {
							const deliveries = data.deliveries.filter(
								(d) => d.noticeId === row.id,
							);
							const letters = deliveries.filter((d) => d.address);
							return (
								<article className="space-y-3" key={row.id}>
									<p>
										{status(row)} · {row.kind} · {row.audience} {row.section}{" "}
										{row.pinned && "· Pinned"} {row.urgent && "· Urgent"}
									</p>
									<h4 className={heading}>{row.title}</h4>
									<p>
										{row.startsAt.toLocaleString()} –{" "}
										{row.expiresAt.toLocaleString()}
										{row.channels.length > 0 &&
											` · ${sentBy(row, data.mailboxes)}`}
									</p>
									<Body text={row.body} />
									{has("publish") && !row.withdrawnAt && (
										<div className="flex flex-col items-start gap-2">
											{!row.approvedAt && (
												<Release
													row={row}
													reach={data.reach.find((r) => r.id === row.id)}
													mailboxes={data.mailboxes}
													sends={has("send")}
												/>
											)}
											<Save
												label="Withdraw"
												notice={() => ({ action: "withdraw", id: row.id })}
											/>
										</div>
									)}
									{waiting(row) && (
										<p role="status">Sending starts within a minute.</p>
									)}
									{!!letters.length && (
										<Mailing id={row.id} letters={letters} />
									)}
									{!!deliveries.length && (
										<details>
											<summary className="cursor-pointer">
												Delivery log · {deliveries.length}
											</summary>
											{deliveries.map((d) => (
												<div key={d.id} className="space-y-1 border-t py-2">
													<p>
														<strong>
															{d.name ?? "Contact"}
															{d.home && ` · ${shortAddress(d.home)}`} ·{" "}
															{statusText(d.status)}
														</strong>{" "}
														· {d.reason} · Attempts {d.attempts} ·{" "}
														{d.updatedAt.toLocaleString()}
													</p>
													{d.address && (
														<>
															<p className="whitespace-pre-line">
																{d.atHome && "Home address · "}
																{d.address}
															</p>
															<Save
																label="Record mailed"
																notice={() => ({
																	action: "mailed",
																	ids: [d.id],
																})}
															/>
														</>
													)}
													{(d.status === "failed" || d.status === "held") &&
														!d.home && (
															<Save
																label="Recheck and retry"
																notice={() => ({ action: "retry", id: d.id })}
															/>
														)}
												</div>
											))}
										</details>
									)}
								</article>
							);
						}}
					/>
				</section>
			)}
		</Section>
	);
}
