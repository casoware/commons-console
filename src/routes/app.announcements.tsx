import { IconPlus } from "@tabler/icons-react";
import { useQuery } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { useState } from "react";
import { z } from "zod";
import { type Column, Listing } from "#/components/listing";
import { Filter, PageHeader, Section, Toolbar } from "#/components/section";
import { Dialog } from "#/features/documents/dialog";
import { Save, Text, time, timezone } from "#/features/meetings/controls";
import { readDesk } from "#/features/meetings/events.functions";
import { statusText, willHold } from "#/features/outbound/model";
import { pageIn, useOpenRecord } from "#/features/references/record";
import { Body, button, field, heading } from "#/features/site/published";

const views = ["drafts", "scheduled", "sent", "rules"] as const;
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
/** What approval does, before anybody confirms it. */
const reached = (
	row: Row,
	{ email, rest }: Desk["reach"][number],
	postal: boolean,
) =>
	[
		`${email} by email.`,
		rest &&
			(row.kind !== "official"
				? `${rest} did not choose email and get nothing.`
				: postal
					? `${rest} by post, listed here once it is released.`
					: `${rest} did not choose email, and the rule does not allow post.`),
	]
		.filter(Boolean)
		.join(" ");
function Kind() {
	return (
		<label>
			Type
			<select className={field} name="kind">
				<option value="news">News</option>
				<option value="official">Official notice</option>
			</select>
		</label>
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
		refetchInterval: 60000,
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
				rules: data?.policies.filter((p) => !p.retiredAt).length,
			}}
			countLabel={view === "rules" ? "rules" : "announcements"}
		>
			{desk.isError ? (
				<p role="alert">Announcements unavailable.</p>
			) : !data ? (
				<p role="status">Loading announcements…</p>
			) : (
				<section className="min-w-0 space-y-4 text-sm [overflow-wrap:anywhere]">
					<PageHeader>
						{(view === "rules" ? has("policy") : has("manage")) &&
							view !== "sent" && (
								<button
									type="button"
									className={button}
									onClick={() => setAdding(true)}
								>
									<IconPlus size={17} className="inline" aria-hidden />{" "}
									{view === "rules" ? "New rule" : "New announcement"}
								</button>
							)}
					</PageHeader>
					{adding && view === "rules" && (
						<Dialog title="New rule" close={close}>
							<Save
								label="Activate rule"
								notice={(v) => ({
									action: "rule",
									kind: v.kind as "official" | "news",
									description: v.description,
									email: !!v.email,
									postal: !!v.postal,
								})}
								grid
								done={close}
							>
								<Kind />
								<label>
									Approved rule
									<textarea
										className={field}
										required
										name="description"
										maxLength={2000}
									/>
								</label>
								<label>
									<input type="checkbox" name="email" /> Individual email
								</label>
								<label>
									<input type="checkbox" name="postal" /> Postal fallback
								</label>
							</Save>
						</Dialog>
					)}
					{view === "rules" && (
						<section className="space-y-3">
							{data.policies
								.filter((p) => !p.retiredAt)
								.map((p) => (
									<div key={p.id} className="space-y-2 border-t pt-2">
										<strong>
											{p.kind} {p.email && "· Email"} {p.postal && "· Postal"}
										</strong>
										<p>{p.description}</p>
										{has("policy") && (
											<Save
												label="Retire and stop linked releases"
												notice={() => ({ action: "retire", id: p.id })}
											/>
										)}
									</div>
								))}
							<p>
								Official notices and direct delivery require an active rule.
								Enable channels in Settings. Postal fallback applies to official
								notices only.
							</p>
						</section>
					)}
					{adding && view !== "rules" && (
						<Dialog title="New announcement" wide close={close}>
							<p>
								Times in {timezone()}. Email goes to each current person in the
								audience who chose it. An official notice goes by post to the
								others.
							</p>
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
									mailboxId: v.mailboxId,
									meetingId: v.meetingId,
								})}
							>
								<Kind />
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
									Direct delivery
									<select name="mailboxId" className={field}>
										<option value="">No individual delivery</option>
										{data.mailboxes.map((b) => (
											<option key={b.id} value={b.id}>
												{b.title}
											</option>
										))}
									</select>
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
					{view !== "rules" && (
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
								const reach = data.reach.find((r) => r.id === row.id);
								return (
									<article className="space-y-3" key={row.id}>
										<p>
											{status(row)} · {row.kind} · {row.audience} {row.section}{" "}
											{row.pinned && "· Pinned"} {row.urgent && "· Urgent"}
										</p>
										<h4 className={heading}>{row.title}</h4>
										<p>
											{row.startsAt.toLocaleString()} –{" "}
											{row.expiresAt.toLocaleString()} ·{" "}
											{row.mailboxId
												? (data.mailboxes.find((b) => b.id === row.mailboxId)
														?.title ?? "Restricted mailbox")
												: "No direct delivery"}
										</p>
										<Body text={row.body} />
										{has("publish") && !row.withdrawnAt && (
											<div className="flex flex-wrap gap-2">
												{!row.approvedAt && (
													<Save
														label="Approve release"
														notice={() => ({ action: "approve", id: row.id })}
													>
														{reach && (
															<p>
																{reached(
																	row,
																	reach,
																	data.policies.some(
																		(p) =>
																			p.kind === "official" &&
																			!p.retiredAt &&
																			p.postal,
																	),
																)}{" "}
																{willHold(reach.held, reach.email)}
															</p>
														)}
													</Save>
												)}
												<Save
													label="Withdraw"
													notice={() => ({ action: "withdraw", id: row.id })}
												/>
											</div>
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
																{d.name ?? "Contact"} · {statusText(d.status)}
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
																		id: d.id,
																	})}
																/>
															</>
														)}
														{(d.status === "failed" || d.status === "held") && (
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
					)}
				</section>
			)}
		</Section>
	);
}
