import { useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { z } from "zod";
import { DialogButton } from "#/components/dialog";
import { type Column, Listing } from "#/components/listing";
import {
	PageHeader,
	Search,
	Section,
	TabLink,
	Tabs,
} from "#/components/section";
import { finder } from "#/features/properties/address";
import { addressOf } from "#/features/references/kinds";
import { nameOf } from "#/features/references/names";
import { useOpenRecord } from "#/features/references/record";
import { RecordLink, Reference } from "#/features/references/reference";
import { heading, primary } from "#/features/site/published";
import {
	type Contest,
	type Data,
	Note,
	Save,
	type Seat,
	value,
} from "#/features/voting/controls";
import { Draft } from "#/features/voting/draft";
import { describeThreshold, papers, ties } from "#/features/voting/model";
import { Register, VoterList } from "#/features/voting/register";
import { Certificates, Outcome } from "#/features/voting/results";
import { SeatView } from "#/features/voting/seat";
import { votingDesk } from "#/features/voting/voting.functions";

const entries: Record<string, string> = {
	draft: "Drafted",
	superseded: "Replaced by a new draft",
	snapshot: "Register frozen",
	approve: "Approved",
	lock: "Closed and locked",
	void: "Contest voided",
	count: "Counted",
	recount: "Recounted",
	certify: "Certified",
	eligible: "Marked eligible",
	excluded: "Excluded",
	contested: "Marked contested",
	grant: "Proxy granted",
	accept: "Proxy accepted",
	verify: "Proxy verified",
	revoke: "Proxy revoked",
	"paper proxy": "Paper proxy recorded",
	checkin: "Checked in",
	online: "Voted online",
	paper: "Paper ballot entered",
	"in person": "In-person ballot entered",
	"void ballot": "Ballot entry voided",
	weigh: "Votes carried set",
	issue: "Ballots issued",
	replace: "Ballots replaced",
	return: "Ballots returned",
	"void issue": "Ballots voided",
	certificate: "Certificate entered",
	"certificate correction": "Correction entered",
	"confirm certificate": "Certificate confirmed",
	"reject certificate": "Certificate rejected",
	"break tie": "Tie decided",
	"voter list": "Voter list exported",
};
const views = ["open", "draft", "closed"] as const;
type View = (typeof views)[number];
const parts = {
	rules: "Question and rules",
	register: "Register",
	ballots: "Ballots",
	proxies: "Proxies",
	result: "Result",
};
type PartName = keyof typeof parts;
export const Route = createFileRoute("/app/voting")({
	staticData: { section: true },
	validateSearch: z.object({
		view: z.enum(views).optional().catch(undefined),
		// What the open contest shows.
		part: z
			.enum(Object.keys(parts) as [PartName, ...PartName[]])
			.optional()
			.catch(undefined),
	}),
	component: Voting,
});
const viewOf = ({ status }: Contest): View =>
	status === "open"
		? "open"
		: status === "draft" || status === "review"
			? "draft"
			: "closed";
const standing = (row: Contest) =>
	row.status === "open" && !row.active
		? row.recordable
			? "Voting closed, not yet locked"
			: "Outside voting window"
		: row.status;
const method = (row: Contest) =>
	row.method === "outside" ? "secret ballot, counted outside" : "recorded vote";
type Has = (right: string) => boolean;
const registers = (has: Has) => has("register") || has("approve");
// The parts of a contest that hold something for this person.
function partsOf(data: Data, row: Contest, has: Has): PartName[] {
	const { id, status } = row;
	const seats = data.seats.some((s) => s.contestId === id);
	const keeps = registers(has);
	const shown: Record<PartName, boolean> = {
		rules: true,
		register: keeps && (seats || (status === "draft" && has("register"))),
		// The register of a secret ballot says who got and returned one.
		ballots: seats && !(keeps && row.method === "outside"),
		proxies: row.rules.proxy !== "disabled" && (seats || row.canProxy),
		result:
			status === "locked" ||
			status === "certified" ||
			data.tally.some((t) => t.contestId === id) ||
			data.certificates.some((c) => c.contestId === id),
	};
	return (Object.keys(parts) as PartName[]).filter((name) => shown[name]);
}
function firstPart(offered: PartName[], row: Contest, has: Has): PartName {
	if (viewOf(row) === "closed" && offered.includes("result")) return "result";
	return !registers(has) && offered.includes("ballots") ? "ballots" : "rules";
}
function Voting() {
	const { access, user } = Route.useRouteContext();
	const client = useQueryClient();
	const search = Route.useSearch();
	const named = useOpenRecord();
	const query = useQuery({
		queryKey: ["votes", user.id, access.officeId],
		queryFn: () => votingDesk(),
		gcTime: 0,
		retry: false,
		refetchInterval: 30000,
	});
	const has = (k: string) => access.actions.includes(`voting.${k}`);
	const watch = !!query.data?.contests.length;
	useEffect(() => {
		if (!watch) return;
		const stream = new EventSource("/api/vote-events");
		stream.onmessage = () =>
			void client.invalidateQueries({ queryKey: ["votes"] });
		return () => stream.close();
	}, [client, watch]);
	const { data } = query;
	const contests = data?.contests ?? [];
	const count = (view: View) =>
		contests.filter((row) => viewOf(row) === view).length;
	const chosen = contests.find((row) => row.id === named?.id);
	const view = chosen
		? viewOf(chosen)
		: (search.view ?? views.find(count) ?? "open");
	const listed = contests.filter((row) => viewOf(row) === view);
	// One contest needs no list.
	const row = chosen ?? (listed.length === 1 ? listed[0] : undefined);
	const offered = data && row ? partsOf(data, row, has) : [];
	const part =
		offered.find((name) => name === search.part) ??
		(row && firstPart(offered, row, has));
	return (
		<Section
			at={view}
			counts={Object.fromEntries(views.map((name) => [name, count(name)]))}
			countLabel="contests"
		>
			{query.isError ? (
				<p role="alert">Voting unavailable. Refresh before trying again.</p>
			) : !data ? (
				<p role="status">Loading ballots…</p>
			) : (
				<section className="min-w-0 space-y-4 text-sm [overflow-wrap:anywhere]">
					<PageHeader
						title={view === "open" ? "Voting" : undefined}
						hint="Ballots cast here are recorded and can be traced. A secret ballot is cast and counted outside this application."
					>
						{has("manage") && view !== "closed" && (
							<DialogButton
								label="New contest"
								className={primary}
								hint={
									data.events.length
										? undefined
										: "Approve a meeting visible on your calendar first."
								}
								disabled={!data.events.length}
								wide
							>
								<Draft data={data} />
							</DialogButton>
						)}
					</PageHeader>
					{row && part ? (
						<>
							<div className="flex flex-wrap items-center gap-x-4 gap-y-1">
								<h2 className={heading}>{row.question.title}</h2>
								<Reference id={row.id} />
							</div>
							{offered.length > 1 && (
								<Tabs label="Contest">
									{offered.map((name) => (
										<TabLink
											key={name}
											{...(addressOf(nameOf(row.id) ?? "") ?? {
												to: "/app/voting",
											})}
											search={{ part: name }}
											current={part === name}
										>
											{parts[name]}
										</TabLink>
									))}
								</Tabs>
							)}
							<Ballot
								data={data}
								row={row}
								key={row.id}
								has={has}
								part={part}
							/>
						</>
					) : listed.length ? (
						<ul className="divide-y border-y">
							{listed.map((row) => (
								<li key={row.id}>
									<RecordLink
										id={row.id}
										className="grid gap-1 py-3 hover:bg-muted"
									>
										<span className="font-medium underline">
											{row.question.title}
										</span>
										<span className="text-muted-foreground">
											{row.binding ? "Binding" : "Nonbinding poll"} ·{" "}
											{method(row)} ·{" "}
											{new Date(row.rules.opens).toLocaleString()} –{" "}
											{new Date(row.rules.closes).toLocaleString()} ·{" "}
											<span className="capitalize">{standing(row)}</span>
										</span>
									</RecordLink>
								</li>
							))}
						</ul>
					) : (
						<p>
							{view === "open"
								? "No ballots available."
								: view === "draft"
									? "No drafts."
									: "No closed contests."}
						</p>
					)}
				</section>
			)}
		</Section>
	);
}
type SeatPart = "register" | "ballots" | "proxies";
type Line = Seat & { proxy: string };
const seatId = (seat: Line) => seat.id;
const home: Column<Line> = {
	title: "Home",
	value: (s) => s.label,
	opens: true,
};
const standingOf: Column<Line> = {
	title: "Status",
	value: (s) => s.state,
	show: (s) => <span className="capitalize">{s.state}</span>,
};
const seatColumns: Record<SeatPart, Column<Line>[]> = {
	register: [
		home,
		standingOf,
		{ title: "Votes", value: (s) => s.votes, amount: true, wide: true },
		{
			title: "Checked in",
			value: (s) => (s.checkedIn ? "Yes" : "–"),
		},
	],
	ballots: [
		home,
		standingOf,
		{
			title: "Ballot",
			value: (s) => (s.voted ? "Recorded" : s.issued ? "Issued" : "–"),
		},
	],
	proxies: [home, standingOf, { title: "Proxy", value: (s) => s.proxy || "–" }],
};
/** The homes of a contest. Somebody with a few sees each of them at once. */
function Seats({
	data,
	row,
	part,
	register,
}: {
	data: Data;
	row: Contest;
	part: SeatPart;
	register: boolean;
}) {
	const [search, setSearch] = useState("");
	const found = finder(search);
	const seats = data.seats
		.filter((s) => s.contestId === row.id)
		.map((s) => ({
			...s,
			proxy: data.proxies.find((p) => p.seatId === s.id)?.name ?? "",
		}));
	const view = (seat: Line) => (
		<SeatView
			key={seat.id}
			data={data}
			row={row}
			seat={seat}
			register={register}
			part={part}
		/>
	);
	if (seats.length <= 5) return seats.map(view);
	return (
		<>
			<Search label="Find a home" value={search} onChange={setSearch} />
			<Listing
				local
				label="Entitlements"
				rows={seats.filter((s) => found(s.label))}
				columns={seatColumns[part]}
				id={seatId}
				detail={view}
			/>
		</>
	);
}
function Ballot({
	data,
	row,
	has,
	part,
}: {
	data: Data;
	row: Contest;
	has: Has;
	part: PartName;
}) {
	const { id, status, rules: r, question: q } = row;
	const live = data.live.find((x) => x.id === id);
	const outside = row.method === "outside";
	const counted = data.tally.some((t) => t.contestId === id);
	const archive = data.archive.filter((x) => x.contestId === id);
	const seats = data.seats.filter((s) => s.contestId === id);
	const code = data.codes.find((x) => x.contestId === id);
	const label = (seat: string | null) =>
		seats.find((s) => s.id === seat)?.label;
	return (
		<article className="space-y-4">
			<div className="space-y-1">
				<p>
					{row.binding ? "Binding" : "Nonbinding poll"} · {method(row)} ·{" "}
					{standing(row)} · v{row.revision}
				</p>
				<p>
					{r.electorate} · {new Date(r.opens).toLocaleString()} –{" "}
					{new Date(r.closes).toLocaleString()}
				</p>
			</div>
			<p>{q.description}</p>
			{live && (
				<p role="status" className="font-medium tabular-nums">
					Quorum {live.represented} / {r.quorum} · {live.eligible} eligible ·{" "}
					{outside
						? `${live.issued} issued · ${live.voted} returned`
						: `${live.voted} recorded`}{" "}
					· {live.checkedIn} checked in · {live.contested} contested
				</p>
			)}
			{part === "rules" && (
				<>
					<div className="flex flex-wrap gap-2">
						{status === "review" && has("approve") && (
							<DialogButton
								label="Approve and open"
								title="Approve the rules and open on schedule"
								className={primary}
							>
								<Save
									label="Approve rules and open on schedule"
									create={() => ({ action: "approve", id })}
								>
									<label>
										<input type="checkbox" required /> I verified authority,
										rules and the register.
									</label>
								</Save>
							</DialogButton>
						)}
						{status === "open" && has("approve") && (
							<DialogButton label="Close and lock">
								<Save
									label="Close and lock all channels"
									create={() => ({ action: "lock", id })}
								>
									<label>
										<input type="checkbox" required /> Confirm close. Every
										ballot received on time is{" "}
										{outside ? "marked returned" : "entered"}.
									</label>
								</Save>
							</DialogButton>
						)}
						{has("manage") && (status === "draft" || status === "review") && (
							<DialogButton
								label="Revise"
								title="Replace with a new draft revision"
								wide
							>
								<Draft data={data} prior={row} />
							</DialogButton>
						)}
						{has("approve") && status !== "void" && status !== "certified" && (
							<DialogButton label="Void contest">
								<Save
									label="Void and retain history"
									create={(d) => ({
										action: "void",
										id,
										note: value(d, "note"),
									})}
								>
									<Note />
								</Save>
							</DialogButton>
						)}
					</div>
					<div className="space-y-2">
						<h3 className="font-medium">Options and governing rules</h3>
						<p>
							{q.kind} · {q.seats} {q.seats === 1 ? "position" : "positions"} ·{" "}
							{q.cumulative
								? `Cumulative, ${q.seats} votes to spread freely for each vote a home carries`
								: `Choose up to ${q.limit} or abstain`}
						</p>
						{q.options.map((o) => (
							<p key={o.name}>
								<strong>{o.name}</strong> {o.biography}
							</p>
						))}
						<p>{r.authority}</p>
						<p>
							Cutoff {r.cutoff} · Quorum {r.quorum} via {r.presence} ·
							Abstentions {r.abstentionCounts ? "included" : "excluded"} as
							participation
						</p>
						<p>
							Approval · {describeThreshold(r)} · Tie treatment {ties[r.tie]} ·{" "}
							{r.channels.map((c) => (outside ? papers[c] : c)).join(", ")}
						</p>
						<p>
							Proxies {r.proxy} · Joint authority {r.joint} · Representatives{" "}
							{r.representatives ? "allowed" : "excluded"} · Past-due balance{" "}
							{r.standing === "review"
								? "held for a decision"
								: "has no effect"}
						</p>
					</div>
					{archive.length > 0 && (
						<details>
							<summary className="cursor-pointer">History</summary>
							{archive.map((x) => (
								<p className="border-t py-2" key={x.id}>
									{x.at.toLocaleString()} · {x.actor} ·{" "}
									{entries[x.action] ?? x.action} {label(x.seatId)}{" "}
									{x.reason ?? x.note}
								</p>
							))}
						</details>
					)}
				</>
			)}
			{part === "register" && (
				<>
					{status === "draft" && has("register") && (
						<Save
							label="Freeze eligibility register"
							create={() => ({ action: "snapshot", id })}
						/>
					)}
					{outside ? (
						seats.length > 0 && (
							<>
								<Register data={data} row={row} manage={has("register")} />
								{status === "open" && has("register") && (
									<VoterList data={data} row={row} />
								)}
							</>
						)
					) : (
						<Seats
							data={data}
							row={row}
							part={part}
							register={has("register")}
						/>
					)}
				</>
			)}
			{part === "ballots" && (
				<Seats data={data} row={row} part={part} register={has("register")} />
			)}
			{part === "proxies" && (
				<>
					{status === "open" &&
						row.canProxy &&
						r.proxy !== "disabled" &&
						(code ? (
							<p>
								You volunteer as a proxy. Owners need your code.{" "}
								<Reference id={code.id} />
							</p>
						) : (
							<Save
								label="Volunteer as proxy"
								create={() => ({ action: "enroll", id })}
							/>
						))}
					<Seats data={data} row={row} part={part} register={has("register")} />
				</>
			)}
			{part === "result" && (
				<>
					<Outcome data={data} row={row} has={has} />
					{outside && <Certificates data={data} row={row} has={has} />}
					{!outside &&
						(status === "locked" || status === "certified") &&
						has("count") && (
							<Save
								label={counted ? "Recount" : "Count recorded votes"}
								create={() => ({ action: "count", id })}
							/>
						)}
					{!counted && !outside && <p>Not counted yet.</p>}
				</>
			)}
		</article>
	);
}
