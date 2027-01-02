import { useQuery } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { toast } from "sonner";
import { z } from "zod";
import { DialogButton, DialogForm } from "#/components/dialog";
import { PageHeader, Section, useWaiting } from "#/components/section";
import { feedStates } from "#/features/accounting/simplefin";
import { problemText } from "#/features/mail/health";
import { local, time, timezone } from "#/features/meetings/controls";
import { areas } from "#/features/operations/model";
import { overview, record } from "#/features/operations/status.functions";
import { HeldList } from "#/features/outbound/held-list";
import { type HeldKind, kinds } from "#/features/outbound/model";
import { field } from "#/features/site/published";
import type { ApplicationQueue } from "#/integrations/jobs/registry";

const views = ["held", "backup", "integrations", "work", "contacts"] as const;
type View = (typeof views)[number];
export const Route = createFileRoute("/app/operations")({
	staticData: { section: true },
	validateSearch: z.object({
		view: z.enum(views).optional().catch(undefined),
		// Which held mail.
		kind: z
			.enum(Object.keys(kinds) as [HeldKind, ...HeldKind[]])
			.optional()
			.catch(undefined),
	}),
	component: Operations,
});
const hints: Partial<Record<View, string>> = {
	work: "Completion records a handler return. Check Integrations for delivery or sync results.",
	contacts:
		"Assignments identify responsibility only. Manage account recovery grants in Offices and access.",
};
const checks = { backup: "Coordinated backup", restore: "Restore drill" };
function date(value: Date | string | null | undefined) {
	return value ? new Date(value).toLocaleString("en-US") : "Never";
}
function Operations() {
	const { access } = Route.useRouteContext();
	const search = Route.useSearch();
	const holds = access.actions.includes("access.manage");
	const view = search.view ?? (holds ? "held" : "backup");
	const held = useWaiting();
	return (
		<Section at={view} counts={{ held }} countLabel="messages">
			<section className="min-w-0 space-y-4 text-sm [overflow-wrap:anywhere]">
				<PageHeader hint={hints[view]} />
				{view === "held" ? (
					holds && <HeldList key={search.kind} kind={search.kind} />
				) : (
					<Health view={view} />
				)}
			</section>
		</Section>
	);
}
const jobNames: Record<ApplicationQueue, string> = {
	"account.email": "Account mail",
	"payments.event": "Online payment events",
	"billing.schedule": "Scheduled billing",
	"billing.send": "Invoice delivery",
	"calendar.remind": "Meeting reminders",
	"notices.poll": "Announcements",
	"mailings.schedule": "Scheduled mailings",
	"forms.notify": "Form mail",
	"mail.poll": "Shared mail schedule",
	"mail.sync": "Shared mail sync",
	"mail.deliver": "Shared mail delivery",
	"bank.refresh": "Bank feed",
	"bank.match": "Matching of bank lines",
	"fiscal.years": "Fiscal years",
	"documents.expiry": "Document expiry",
	"vendors.remind": "Vendor reminders",
	"access.review": "Reminders of decisions due",
	"homes.requests": "Requests about homes",
	"protection.prune": "Clean-up of expired protection records",
	"notifications.deliver": "Notifications",
};
function Health({ view }: { view: View }) {
	const { access, user } = Route.useRouteContext();
	const query = useQuery({
		queryKey: ["operations", user.id, access.officeId],
		queryFn: () => overview(),
		gcTime: 0,
		refetchInterval: 60000,
		retry: false,
	});
	const data = query.data;
	if (query.isError)
		return <p role="alert">Operations unavailable. Check your access.</p>;
	if (!data) return <p role="status">Loading operations…</p>;
	const { bank, mail, payment } = data;
	const accountMail = data.jobs.find(
		({ name }) => name === "account.email",
	)?.health;
	async function submit(form: FormData) {
		const d = Object.fromEntries(form) as Record<string, string>;
		try {
			const ok = await record({
				data: d.area
					? {
							action: "assign",
							area: d.area as (typeof areas)[number],
							userId: d.userId,
						}
					: {
							action: "record",
							kind: d.kind as "backup" | "restore",
							at: time(d.at),
							verified: d.outcome === "verified",
							manifest: d.manifest.trim(),
							nextDue: d.nextDue,
						},
			});
			if (!ok) {
				toast.error("Check authorization, dates and manifest digest.");
				return false;
			}
			await query.refetch();
			toast("Recorded");
			return true;
		} catch {
			toast.error("Refresh to check the latest record.");
			return false;
		}
	}
	return (
		<>
			{view === "backup" && (
				<section className="space-y-3">
					{(["backup", "restore"] as const).map((kind) => {
						const report = data.log.find((x) => x.kind === kind);
						const state = !report
							? "No report"
							: !report.verified
								? "Failed"
								: !report.nextDue || report.nextDue < data.today
									? "Overdue"
									: "Reported verified";
						return (
							<div
								key={kind}
								className="flex flex-wrap items-center justify-between gap-2 border-t pt-2"
							>
								<div>
									<strong>
										{checks[kind]} · {state}
									</strong>
									{report && (
										<p>
											{date(report.at)} · {report.name} · Next due{" "}
											{report.nextDue ?? "Unset"}
										</p>
									)}
								</div>
								{data.manage && (
									<DialogButton
										label="Record a check"
										title={`Record a check: ${checks[kind].toLowerCase()}`}
										wide
									>
										<DialogForm
											label="Record check"
											save={submit}
											className="grid min-w-0 items-end gap-3 sm:grid-cols-2"
										>
											<input type="hidden" name="kind" value={kind} />
											<label>
												Completed ({timezone()})
												<input
													name="at"
													type="datetime-local"
													required
													className={field}
													max={local(new Date())}
												/>
											</label>
											<label>
												Outcome
												<select className={field} name="outcome" required>
													<option value="">Select outcome</option>
													<option value="verified">Verified</option>
													<option value="failed">Failed</option>
												</select>
											</label>
											<label>
												Next due
												<input type="date" name="nextDue" className={field} />
											</label>
											<label className="sm:col-span-2">
												SHA-256 of SHA256SUMS
												<input
													name="manifest"
													className={field}
													pattern="[a-f0-9]{64}"
													autoComplete="off"
												/>
											</label>
											<p className="text-muted-foreground sm:col-span-2">
												For verified checks include a digest and next due date.
												Store the backup and credentials separately.
											</p>
										</DialogForm>
									</DialogButton>
								)}
							</div>
						);
					})}
					<details>
						<summary className="cursor-pointer">Check history</summary>
						{data.log.map((x) => (
							<p key={x.id} className="border-t py-2">
								{x.kind} · {date(x.at)} · {x.verified ? "Verified" : "Failed"} ·{" "}
								{x.name} · {x.manifest ?? "No digest"}
							</p>
						))}
					</details>
				</section>
			)}
			{view === "integrations" && (
				<section className="space-y-3">
					<p>
						Bank feed ·{" "}
						{!bank
							? "Not connected"
							: !bank.enabled
								? "Scheduled sync disabled"
								: bank.failure
									? feedStates[bank.failure]
									: bank.stale
										? "Stale"
										: "Current"}{" "}
						{bank && `· Last sync ${date(bank.at)}`}
					</p>
					<p>
						Shared mail ·{" "}
						{mail.configured
							? `${mail.configured} scheduled · ${mail.stale} stale · ${mail.failed} failed · Oldest sync ${date(mail.oldest)}`
							: "Scheduled sync disabled"}
						{mail.paused > 0 && ` · ${mail.paused} with automatic sync off`}
						{mail.held > 0 && ` · Messages set aside: ${mail.held}`}
					</p>
					{mail.problems.map((x) => (
						<p key={x.title} role="alert">
							{x.title} · {problemText(x.problem)}
						</p>
					))}
					<p>
						Outgoing mail · {data.uncertain} uncertain or partial · {data.held}{" "}
						notices need review
					</p>
					<p>
						Payments ·{" "}
						{payment
							? `${payment.mode} · Last processed event ${date(payment.last)} · ${payment.pending} pending`
							: "Disabled or unconfigured"}
					</p>
					<p>
						Account mail · {data.smtp}
						{accountMail?.failedAt &&
							` · ${accountMail.failures} failed · Last failure ${date(accountMail.failedAt)}`}
					</p>
					<p>
						Google · {data.google ? "Configured" : "Disabled"} · Facebook ·{" "}
						{data.facebook ? "Configured" : "Disabled"}
					</p>
				</section>
			)}
			{view === "work" && (
				<section className="space-y-3">
					<div className="divide-y">
						{data.jobs.map(({ name, health }) => (
							<div className="grid gap-1 py-2 sm:grid-cols-3" key={name}>
								<strong title={name}>{jobNames[name]}</strong>
								<span>Completed · {date(health?.succeededAt)}</span>
								<span>
									Failed · {date(health?.failedAt)} · {health?.failures ?? 0}{" "}
									total
								</span>
							</div>
						))}
					</div>
				</section>
			)}
			{view === "contacts" && (
				<section className="space-y-3">
					<h2 className="font-medium">Active account custodians</h2>
					{!data.custodians.length && <p>No current custodian</p>}
					{data.custodians.map((c) => (
						<p key={c.email}>
							{c.name} · {c.email}{" "}
							{c.until
								? `· Until ${date(c.until)}`
								: c.expected && `· Expected until ${date(c.expected)}`}
						</p>
					))}
					{areas.map((area) => {
						const holder = data.assignments.find((x) => x.area === area);
						return (
							<div
								key={area}
								className="flex flex-wrap items-center justify-between gap-2 border-t pt-2"
							>
								<div>
									<strong>{area}</strong>
									<p>
										{holder
											? `${holder.name} · ${holder.email} · ${holder.current ? "Verified account" : "Review required"}`
											: "Unassigned"}
									</p>
								</div>
								{data.manage && (
									<DialogButton
										label={holder ? "Change" : "Assign"}
										title={`Responsible for ${area}`}
									>
										<DialogForm label="Assign responsibility" save={submit}>
											<input type="hidden" name="area" value={area} />
											<label className="min-w-0">
												Contact
												<select name="userId" className={field} required>
													<option value="">Choose verified account</option>
													{data.accounts.map((x) => (
														<option key={x.id} value={x.id}>
															{x.name} · {x.email}
														</option>
													))}
												</select>
											</label>
										</DialogForm>
									</DialogButton>
								)}
							</div>
						);
					})}
				</section>
			)}
		</>
	);
}
