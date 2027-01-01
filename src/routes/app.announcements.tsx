import { useQuery } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { Save, Text, time, timezone } from "#/features/meetings/controls";
import { readDesk } from "#/features/meetings/events.functions";
import { statusText, willHold } from "#/features/outbound/model";
import { Body, field, heading, panel } from "#/features/site/published";

export const Route = createFileRoute("/app/announcements")({
	component: Announcements,
});
function Kind() {
	return (
		<label>
			Type
			<select className={field} name="kind">
				<option value="news">Optional news</option>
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
	const data = desk.data;
	if (desk.isError) return <p role="alert">Announcements unavailable.</p>;
	if (!data) return <p role="status">Loading announcements…</p>;
	return (
		<section className="min-w-0 space-y-4 [overflow-wrap:anywhere]">
			<h1 className="text-3xl font-semibold tracking-tight">Announcements</h1>
			<section className={panel}>
				<h2 className={heading}>Delivery rules</h2>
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
					Official notices and direct delivery require an active rule. Enable
					channels in Settings. Postal fallback applies to official notices
					only.
				</p>
				{has("policy") && (
					<details>
						<summary className="cursor-pointer font-medium">
							Activate a rule
						</summary>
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
					</details>
				)}
			</section>
			{has("manage") && (
				<section className={panel}>
					<h2 className={heading}>Draft announcement</h2>
					<p>
						Times in {timezone()}. Email goes individually to current contacts
						in the audience. Use a monitored mailbox with recent
						synchronization.
					</p>
					<Save
						grid
						label="Save draft"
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
							<input className={field} name="title" maxLength={180} required />
						</label>
						<label>
							Audience
							<select className={field} name="audience">
								<option value="meeting">Meeting audience · portal only</option>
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
				</section>
			)}
			{data.drafts.map((row) => {
				const deliveries = data.deliveries.filter((d) => d.noticeId === row.id);
				const reach = data.reach.find((r) => r.id === row.id);
				return (
					<article className={panel} key={row.id}>
						<p>
							{row.withdrawnAt
								? "Withdrawn"
								: !row.approvedAt
									? "Draft"
									: row.expiresAt < new Date()
										? "Expired"
										: row.startsAt > new Date()
											? "Scheduled"
											: "Approved"}{" "}
							· {row.kind} · {row.audience} {row.section}{" "}
							{row.pinned && "· Pinned"} {row.urgent && "· Urgent"}
						</p>
						<h2 className={heading}>{row.title}</h2>
						<p>
							{row.startsAt.toLocaleString()} – {row.expiresAt.toLocaleString()}{" "}
							·{" "}
							{row.mailboxId
								? (data.mailboxes.find((b) => b.id === row.mailboxId)?.title ??
									"Restricted mailbox")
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
												Email to up to {reach.people}{" "}
												{reach.people === 1 ? "person" : "people"}.{" "}
												{willHold(reach.held, reach.people)}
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
													notice={() => ({ action: "mailed", id: d.id })}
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
			})}
		</section>
	);
}
