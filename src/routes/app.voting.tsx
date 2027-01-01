import { useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { type Column, Listing } from "#/components/listing";
import { finder } from "#/features/properties/address";
import { button, field, heading, panel } from "#/features/site/published";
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
export const Route = createFileRoute("/app/voting")({ component: Voting });
function Voting() {
	const { access, user } = Route.useRouteContext();
	const client = useQueryClient();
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
	const data = query.data;
	if (query.isError)
		return <p role="alert">Voting unavailable. Refresh before trying again.</p>;
	if (!data) return <p role="status">Loading ballots…</p>;
	return (
		<section className="min-w-0 space-y-4 [overflow-wrap:anywhere]">
			<h1 className="text-3xl font-semibold tracking-tight">Voting</h1>
			<p className="text-sm">
				Ballots cast here are recorded and can be traced. A secret ballot is
				cast and counted outside this application.
			</p>
			{has("manage") && (
				<section className={panel}>
					{data.events.length ? (
						<Draft data={data} />
					) : (
						<p>Approve a meeting visible on your calendar first.</p>
					)}
				</section>
			)}
			{!data.contests.length && <p>No ballots available.</p>}
			{data.contests.map((row) => (
				<Ballot data={data} row={row} key={row.id} has={has} />
			))}
		</section>
	);
}
const seatId = (seat: Seat) => seat.id;
const seatColumns: Column<Seat>[] = [
	{ title: "Home", value: (s) => s.label, opens: true },
	{
		title: "Status",
		value: (s) => s.state,
		show: (s) => <span className="capitalize">{s.state}</span>,
	},
	{
		title: "Ballot",
		value: (s) => (s.voted ? "Recorded" : s.issued ? "Issued" : "–"),
	},
];
function Ballot({
	data,
	row,
	has,
}: {
	data: Data;
	row: Contest;
	has: (name: string) => boolean;
}) {
	const [search, setSearch] = useState("");
	const { id, status, rules: r, question: q } = row;
	const live = data.live.find((x) => x.id === id);
	const outside = row.method === "outside";
	const counted = data.tally.some((t) => t.contestId === id);
	const archive = data.archive.filter((x) => x.contestId === id);
	const seats = data.seats.filter((s) => s.contestId === id);
	const code = data.codes.find((x) => x.contestId === id);
	const found = finder(search);
	const registers = has("register") || has("approve");
	const label = (seat: string | null) =>
		seats.find((s) => s.id === seat)?.label;
	// Somebody with a few homes sees each of them. A register is a table.
	const many = !(registers && outside) && seats.length > 5;
	const view = (seat: Seat) => (
		<SeatView
			key={seat.id}
			data={data}
			row={row}
			seat={seat}
			register={has("register")}
		/>
	);
	return (
		<article id={id} className={panel}>
			<p className="font-semibold uppercase tracking-wider">
				{row.binding ? "Binding" : "Nonbinding poll"} ·{" "}
				{outside ? "secret ballot, counted outside" : "recorded vote"} ·{" "}
				{status === "open" && !row.active
					? row.recordable
						? "Voting closed, not yet locked"
						: "Outside voting window"
					: status}{" "}
				· v{row.revision}
			</p>
			<h2 className={heading}>{q.title}</h2>
			<p>{q.description}</p>
			<p>
				{r.electorate} · {new Date(r.opens).toLocaleString()} –{" "}
				{new Date(r.closes).toLocaleString()}
			</p>
			{live && (
				<p role="status" className="rounded-lg bg-muted p-3">
					Quorum {live.represented} / {r.quorum} · {live.eligible} eligible ·{" "}
					{outside
						? `${live.issued} issued · ${live.voted} returned`
						: `${live.voted} recorded`}{" "}
					· {live.checkedIn} checked in · {live.contested} contested
				</p>
			)}
			<Outcome data={data} row={row} has={has} />
			{outside && <Certificates data={data} row={row} has={has} />}
			{status === "open" && has("approve") && (
				<Save
					label="Close and lock all channels"
					create={() => ({ action: "lock", id })}
				>
					<label>
						<input type="checkbox" required /> Confirm close. Every ballot
						received on time is {outside ? "marked returned" : "entered"}.
					</label>
				</Save>
			)}
			{!outside &&
				(status === "locked" || status === "certified") &&
				has("count") && (
					<Save
						label={counted ? "Recount" : "Count recorded votes"}
						create={() => ({ action: "count", id })}
					/>
				)}
			<details className="space-y-2">
				<summary className="cursor-pointer font-medium">
					Options and governing rules
				</summary>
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
					Cutoff {r.cutoff} · Quorum {r.quorum} via {r.presence} · Abstentions{" "}
					{r.abstentionCounts ? "included" : "excluded"} as participation
				</p>
				<p>
					Approval · {describeThreshold(r)} · Tie treatment {ties[r.tie]} ·{" "}
					{r.channels.map((c) => (outside ? papers[c] : c)).join(", ")}
				</p>
				<p>
					Proxies {r.proxy} · Joint authority {r.joint} · Representatives{" "}
					{r.representatives ? "allowed" : "excluded"} · Past-due balance{" "}
					{r.standing === "review" ? "held for a decision" : "has no effect"}
				</p>
			</details>
			{has("manage") && (status === "draft" || status === "review") && (
				<Draft data={data} prior={row} />
			)}
			{status === "draft" && has("register") && (
				<Save
					label="Freeze eligibility register"
					create={() => ({ action: "snapshot", id })}
				/>
			)}
			{status === "review" && has("approve") && (
				<Save
					label="Approve rules and open on schedule"
					create={() => ({ action: "approve", id })}
				>
					<label>
						<input type="checkbox" required /> I verified authority, rules and
						the register.
					</label>
				</Save>
			)}
			{status === "open" &&
				row.canProxy &&
				r.proxy !== "disabled" &&
				(code ? (
					<p>
						Proxy volunteer code · {code.id}{" "}
						<button
							className={button}
							type="button"
							onClick={() => void navigator.clipboard.writeText(code.id)}
						>
							Copy code
						</button>
					</p>
				) : (
					<Save
						label="Volunteer as proxy"
						create={() => ({ action: "enroll", id })}
					/>
				))}
			{registers && outside && seats.length > 0 && (
				<>
					<Register data={data} row={row} manage={has("register")} />
					{status === "open" && has("register") && (
						<VoterList data={data} row={row} />
					)}
				</>
			)}
			{many && (
				<label>
					Find an entitlement
					<input
						type="search"
						className={field}
						value={search}
						onChange={(e) => setSearch(e.target.value)}
					/>
				</label>
			)}
			{many ? (
				<Listing
					label="Entitlements"
					rows={seats.filter((s) => found(s.label))}
					columns={seatColumns}
					id={seatId}
					detail={view}
				/>
			) : (
				!(registers && outside) && seats.map(view)
			)}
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
			{has("approve") && status !== "void" && status !== "certified" && (
				<details>
					<summary className="cursor-pointer">Void contest</summary>
					<Save
						label="Void and retain history"
						create={(d) => ({ action: "void", id, note: value(d, "note") })}
					>
						<Note />
					</Save>
				</details>
			)}
		</article>
	);
}
