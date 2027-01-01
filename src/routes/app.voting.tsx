import { useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { finder } from "#/features/properties/address";
import { button, field, heading, panel } from "#/features/site/published";
import {
	type Contest,
	type Data,
	Note,
	Save,
	value,
} from "#/features/voting/controls";
import { Draft } from "#/features/voting/draft";
import { describeThreshold } from "#/features/voting/model";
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
				All ballots here are recorded. Secret voting is unavailable.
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
	const tallies = data.tally.filter((t) => t.contestId === id),
		result = tallies[0]?.result;
	const archive = data.archive.filter((x) => x.contestId === id);
	const seats = data.seats.filter((s) => s.contestId === id);
	const code = data.codes.find((x) => x.contestId === id);
	const found = finder(search);
	const label = (seat: string | null) =>
		seats.find((s) => s.id === seat)?.label;
	return (
		<article id={id} className={panel}>
			<p className="font-semibold uppercase tracking-wider">
				{row.binding ? "Binding · recorded vote" : "Nonbinding poll"} ·{" "}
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
					{live.voted} recorded · {live.checkedIn} checked in · {live.contested}{" "}
					contested
				</p>
			)}
			{result && (
				<section className={panel}>
					<h3 className="font-semibold">
						{row.certifiedAt ? "Certified" : "Count"} ·{" "}
						{result.quorum ? "Quorum met" : "No quorum"} · {result.abstentions}{" "}
						abstained
					</h3>
					{result.totals.map((t) => (
						<p key={t.name}>
							{t.name} · {t.votes}
						</p>
					))}
					<p>Selected · {result.winners.join(", ") || "None"}</p>
					{result.tie.length > 0 && (
						<p>
							Tied · {result.tie.join(", ")} · {r.tie}
						</p>
					)}
					<p>
						{tallies.length} counts · Last {tallies[0].at.toLocaleString()}
					</p>
					<a className={button} href={`/api/vote-results?id=${id}`}>
						Results PDF
					</a>
					{status === "locked" && row.binding && has("certify") && (
						<Save
							label="Certify outcome"
							create={(d) => ({
								action: "certify",
								id,
								note: value(d, "note"),
							})}
						>
							<Note label="Certification and exceptions" />
						</Save>
					)}
				</section>
			)}
			{status === "open" && has("approve") && (
				<Save
					label="Close and lock all channels"
					create={() => ({ action: "lock", id })}
				>
					<label>
						<input type="checkbox" required /> Confirm close. Every ballot
						received on time is entered.
					</label>
				</Save>
			)}
			{(status === "locked" || status === "certified") && has("count") && (
				<Save
					label={result ? "Recount" : "Count recorded votes"}
					create={() => ({ action: "count", id })}
				/>
			)}
			<details className="space-y-2">
				<summary className="cursor-pointer font-medium">
					Options and governing rules
				</summary>
				<p>
					{q.kind} · {q.seats} positions · Choose up to {q.limit} or abstain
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
					Approval · {describeThreshold(r)} · Tie treatment {r.tie} ·{" "}
					{r.channels.join(", ")}
				</p>
				<p>
					Proxies {r.proxy} · Joint authority {r.joint} · Representatives{" "}
					{r.representatives ? "allowed" : "excluded"}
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
			{seats.length > 5 && (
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
			{seats
				.filter((s) => found(s.label))
				.map((seat) => (
					<SeatView
						key={seat.id}
						data={data}
						row={row}
						seat={seat}
						register={has("register")}
					/>
				))}
			{archive.length > 0 && (
				<details>
					<summary className="cursor-pointer">History</summary>
					{archive.map((x) => (
						<p className="border-t py-2" key={x.id}>
							{x.at.toLocaleString()} · {x.actor} ·{" "}
							{entries[x.action] ?? x.action} {label(x.seatId)} {x.note}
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
