import { useState } from "react";
import { DialogButton } from "#/components/dialog";
import { fileOf } from "#/features/references/names";
import { Reference } from "#/features/references/reference";
import { EvidenceField } from "../documents/evidence-field";
import { time } from "../meetings/controls";
import { button, field, flow } from "../site/published";
import {
	type Contest,
	type Data,
	Note,
	Received,
	Save,
	type Seat,
	value,
	Why,
	why,
} from "./controls";
import {
	maxVotes,
	perBallot,
	type Question,
	type Rules,
	validSelection,
} from "./model";

type Props = {
	data: Data;
	row: Contest;
	seat: Seat;
	register: boolean;
	// Shown inside the register, which already names the home.
	inside?: boolean;
	// What the open part of the contest is about. All of it otherwise.
	part?: "register" | "ballots" | "proxies";
};
// Cumulative voting: the votes of one entitlement spread freely.
function Spread({
	q,
	total,
	choices,
	change,
}: {
	q: Question;
	total: number;
	choices: number[];
	change: (choices: number[]) => void;
}) {
	const given = (i: number) => choices.filter((c) => c === i).length;
	const left = total - choices.filter((c) => c >= 0).length;
	const give = (i: number, votes: number) =>
		change([
			...choices.filter((c) => c !== i && c !== -1),
			...Array<number>(Math.max(0, Math.min(votes, total * 10))).fill(i),
		]);
	return (
		<fieldset className="space-y-2">
			<legend>
				{total} votes to spread freely. Give one nominee several, or abstain.
			</legend>
			<p
				role="status"
				className={`font-semibold tabular-nums ${left < 0 ? "text-destructive" : ""}`}
			>
				{left < 0
					? `${-left} too many`
					: `${left} ${left === 1 ? "vote" : "votes"} left`}
			</p>
			{q.options.map((option, i) => (
				<div
					key={option.name}
					className="grid grid-cols-[minmax(0,1fr)_auto] items-start gap-3 border-t pt-2"
				>
					<label htmlFor={`votes-${i}`}>
						{option.name}
						<span className="block whitespace-pre-line text-muted-foreground">
							{option.biography}
						</span>
					</label>
					<span className="flex items-center gap-1">
						<button
							type="button"
							className={button}
							aria-label={`One vote less for ${option.name}`}
							disabled={!given(i)}
							onClick={() => give(i, given(i) - 1)}
						>
							−
						</button>
						<input
							id={`votes-${i}`}
							type="number"
							inputMode="numeric"
							min={0}
							max={total}
							className="w-16 rounded-lg border bg-background px-2 py-2 text-center tabular-nums"
							value={given(i)}
							onChange={(e) => give(i, Math.trunc(Number(e.target.value) || 0))}
						/>
						<button
							type="button"
							className={button}
							aria-label={`One vote more for ${option.name}`}
							disabled={left <= 0}
							onClick={() => give(i, given(i) + 1)}
						>
							+
						</button>
					</span>
				</div>
			))}
			<label className="block border-t pt-2">
				<input
					type="checkbox"
					checked={choices.includes(-1)}
					onChange={(e) => change(e.target.checked ? [-1] : [])}
				/>{" "}
				Abstain
			</label>
		</fieldset>
	);
}
function Cast({
	row,
	seat,
	authorities,
	channels,
}: {
	row: Contest;
	seat: Seat;
	authorities: { id: string; name: string }[];
	channels: Rules["channels"];
}) {
	const [channel, setChannel] = useState(channels[0]);
	const [authority, setAuthority] = useState(authorities[0]?.id);
	const [choices, setChoices] = useState<number[]>([]);
	const [confirm, setConfirm] = useState(false);
	const q = row.question;
	const person = authorities.find((t) => t.id === authority);
	if (!channels.length || !person) return null;
	const labels = [...q.options.map((o) => o.name), "Abstain"];
	const total = perBallot(q, seat.votes);
	const used = choices.length;
	const summary = q.cumulative
		? [...new Set(choices)]
				.sort((a, b) => a - b)
				.map((n) =>
					n === -1
						? "Abstain"
						: `${labels[n]} · ${choices.filter((c) => c === n).length}`,
				)
				.join(", ")
		: choices.map((n) => labels.at(n)).join(", ");
	return (
		<div className="space-y-3 border-l-2 border-primary pl-3">
			<p className="font-semibold">
				{seat.label} · Recorded {row.binding ? "vote" : "nonbinding poll"}
			</p>
			{confirm ? (
				<Save
					label="Confirm and cast"
					create={(d) => ({
						action: "cast",
						id: row.id,
						seatId: seat.id,
						authorityId: authority,
						channel,
						confirmed: true,
						label: seat.label,
						choices,
						note: value(d, "note"),
						receivedAt:
							channel === "online" ? undefined : time(value(d, "receivedAt")),
					})}
					done={() => {
						setChoices([]);
						setConfirm(false);
					}}
				>
					<div className="w-full space-y-2">
						<p>
							{person.name} · {channel} · {q.title}
						</p>
						<p>{summary}</p>
						{q.cumulative && choices[0] !== -1 && used < total && (
							<p className="font-semibold">
								{total - used} of {total} votes stay unused.
							</p>
						)}
						<p>
							This will use the entitlement for {seat.label}.{" "}
							{channel === "online"
								? "Your selections are recorded and cannot be changed."
								: "Check the selections against the paper. An entry error can only be voided with a reason until the contest is locked."}
						</p>
					</div>
					{channel !== "online" && (
						<>
							<Received label="Ballot received" />
							<Note label="Evidence reference only" />
						</>
					)}
					<button
						type="button"
						className={button}
						onClick={() => setConfirm(false)}
					>
						Back
					</button>
				</Save>
			) : (
				<>
					<label>
						Authority
						<select
							className={field}
							value={authority}
							onChange={(e) => setAuthority(e.target.value)}
						>
							{authorities.map((t) => (
								<option key={t.id} value={t.id}>
									{t.name}
								</option>
							))}
						</select>
					</label>
					<label>
						Channel
						<select
							className={field}
							value={channel}
							onChange={(e) => setChannel(e.target.value as typeof channel)}
						>
							{channels.map((c) => (
								<option key={c}>{c}</option>
							))}
						</select>
					</label>
					{q.cumulative ? (
						<Spread q={q} total={total} choices={choices} change={setChoices} />
					) : (
						<fieldset className="space-y-2">
							<legend>
								Choose up to {q.limit}, or abstain
								{seat.votes > 1 && ` · Each choice counts ${seat.votes} votes`}
							</legend>
							{labels.map((label, index) => {
								const i = index === q.options.length ? -1 : index;
								return (
									<label className="block" key={label}>
										<input
											type="checkbox"
											checked={choices.includes(i)}
											onChange={(e) => {
												setChoices(
													!e.target.checked
														? choices.filter((x) => x !== i)
														: i === -1 || q.limit === 1
															? [i]
															: [...choices.filter((x) => x !== -1), i],
												);
											}}
										/>{" "}
										{label}
										{i >= 0 && q.options[i].biography && (
											<span className="block whitespace-pre-line pl-6 text-muted-foreground">
												{q.options[i].biography}
											</span>
										)}
									</label>
								);
							})}
						</fieldset>
					)}
					<button
						className={button}
						type="button"
						disabled={!validSelection(q, choices, seat.votes)}
						onClick={() => setConfirm(true)}
					>
						Review choices
					</button>
				</>
			)}
		</div>
	);
}
export function SeatView({ row, seat, data, register, inside, part }: Props) {
	const about = (name: NonNullable<Props["part"]>) => !part || part === name;
	const outside = row.method === "outside";
	const ref = { id: row.id, seatId: seat.id };
	const actors = data.actors.filter((t) => t.seatId === seat.id);
	const proxy = data.proxies.find((p) => p.seatId === seat.id);
	const open = row.status === "open";
	// A ballot in the holder's hands uses the entitlement like one that was cast.
	const available =
		open && !seat.voted && !seat.issued && seat.state === "eligible";
	const principals = actors.filter(
		(c) => !seat.designated || seat.designated === c.id,
	);
	const authorities = proxy?.verifiedAt
		? [{ id: proxy.id, name: `Proxy · ${proxy.name}`, mine: proxy.mine }]
		: principals;
	const mine = authorities.filter((p) => p.mine);
	const offer = available && !seat.checkedIn && row.rules.proxy !== "disabled";
	const volunteers = data.volunteers.filter((v) => v.contestId === row.id);
	return (
		<section className={`${flow} border-t pt-3 first:border-t-0 first:pt-0`}>
			<h3 className={inside ? "sr-only" : "font-semibold"}>
				{seat.label} · {seat.state} {seat.checkedIn && "· Checked in"}{" "}
				{seat.voted
					? outside
						? "· Ballot returned"
						: "· Recorded"
					: seat.issued && "· Ballot issued"}{" "}
				{proxy && "· Proxy"} {seat.votes > 1 && `· ${seat.votes} votes`}
			</h3>
			{outside && !inside && (
				<p>
					This is a secret ballot. It is cast and counted outside this
					application, which shows only whether the ballot for {seat.label} was
					issued and returned.
				</p>
			)}
			{about("register") && register && row.status === "review" && !inside && (
				<Save
					label="Set votes"
					create={(d) => ({
						action: "weigh",
						id: row.id,
						seatIds: [seat.id],
						votes: Number(value(d, "votes")),
					})}
				>
					<label>
						Votes this entitlement carries
						<input
							name="votes"
							type="number"
							min={1}
							max={maxVotes}
							required
							defaultValue={seat.votes}
							className={field}
						/>
					</label>
				</Save>
			)}
			{about("ballots") && seat.receipt && (
				<p>
					<Reference id={seat.receipt}>Confirmation</Reference>
				</p>
			)}
			{about("ballots") && seat.entryId && (
				<p>
					Entered by a registrar · {seat.entryChannel}
					{seat.receivedAt &&
						` · Received ${new Date(seat.receivedAt).toLocaleString()}`}
				</p>
			)}
			{about("ballots") && register && open && seat.entryId && (
				<DialogButton label="Correct this ballot entry">
					<Save
						label="Void entry"
						create={(d) => ({
							action: "void ballot",
							...ref,
							entryId: seat.entryId ?? "",
							note: value(d, "note"),
						})}
					>
						<p className="w-full">
							The voided entry stays in the history with your reason. Then enter
							the ballot again. Leave selections out of the reason.
						</p>
						<Note label="Reason" />
					</Save>
				</DialogButton>
			)}
			{register && (
				<p>{actors.map((t) => `${t.name} (${t.role})`).join(", ")}</p>
			)}
			{about("register") &&
				register &&
				(row.status === "review" ||
					open ||
					(row.status === "locked" && seat.state === "contested")) && (
					<DialogButton label="Authority review">
						<Save
							label="Record decision"
							create={(d) => ({
								action: "decide",
								...ref,
								decision: value(d, "decision") as
									| "eligible"
									| "excluded"
									| "contested",
								...why(row, d),
								designated: value(d, "designated") || undefined,
							})}
						>
							<label>
								Eligibility
								<select name="decision" className={field} required>
									<option value="">Select</option>
									<option>eligible</option>
									<option>excluded</option>
									{row.status !== "locked" && <option>contested</option>}
								</select>
							</label>
							{!seat.voted && (
								<label>
									Designated voter
									<select
										name="designated"
										defaultValue={seat.designated ?? ""}
										className={field}
									>
										<option value="">Unchanged</option>
										{actors.map((t) => (
											<option key={t.id} value={t.id}>
												{t.name}
											</option>
										))}
									</select>
								</label>
							)}
							<Why row={row} about="decide" />
						</Save>
					</DialogButton>
				)}
			{proxy && (
				<p>
					Proxy · {proxy.name} for {proxy.grantor}
					{proxy.paper && " · On paper"} ·{" "}
					{proxy.verifiedAt
						? "Verified"
						: proxy.acceptedAt || proxy.paper
							? "Awaiting verification"
							: "Awaiting acceptance"}
					{proxy.evidenceName && (
						<>
							{" · "}
							<a
								className="underline"
								href={fileOf("documents", proxy.evidenceId)}
							>
								{proxy.evidenceName}
							</a>
						</>
					)}
				</p>
			)}
			{about("proxies") && offer && proxy && (
				<div className="flex flex-wrap gap-2">
					{proxy.mine && !proxy.paper && !proxy.acceptedAt && row.upcoming && (
						<Save
							label="Accept proxy"
							create={() => ({ action: "accept", ...ref, proxyId: proxy.id })}
						/>
					)}
					{register &&
						!proxy.verifiedAt &&
						(proxy.paper || (proxy.acceptedAt && row.upcoming)) && (
							<DialogButton label="Verify authority">
								<Save
									label="Verify authority"
									create={(d) => ({
										action: "verify",
										...ref,
										proxyId: proxy.id,
										...why(row, d),
									})}
								>
									<Why row={row} about="paper" />
								</Save>
							</DialogButton>
						)}
					{proxy.granted && row.upcoming ? (
						<Save
							label="Revoke proxy"
							create={() => ({ action: "revoke", ...ref, proxyId: proxy.id })}
						/>
					) : (
						register && (
							<DialogButton label="Record revocation">
								<Save
									label="Record revocation"
									create={(d) => ({
										action: "revoke",
										...ref,
										proxyId: proxy.id,
										...why(row, d),
									})}
								>
									<Why row={row} about="revoke" />
								</Save>
							</DialogButton>
						)
					)}
				</div>
			)}
			{about("proxies") &&
				register &&
				offer &&
				(!proxy || row.rules.proxy === "substitution") && (
					<DialogButton
						label={
							proxy ? "Record a substitute paper proxy" : "Record a paper proxy"
						}
						wide
					>
						<Save
							grid
							label="Record paper proxy"
							create={(d) => ({
								action: "paper proxy",
								...ref,
								grantorId: value(d, "grantor"),
								holder: value(d, "holder"),
								delegateId: value(d, "delegate") || undefined,
								receivedAt: time(value(d, "receivedAt")),
								evidenceId: value(d, "evidence") || undefined,
								...why(row, d),
							})}
						>
							<label>
								Signed by
								<select name="grantor" className={field} required>
									{principals
										.filter((t) => !proxy || t.id === proxy.grantorId)
										.map((t) => (
											<option key={t.id} value={t.id}>
												{t.name}
											</option>
										))}
								</select>
							</label>
							<label>
								Proxy holder named on the paper
								<input
									name="holder"
									className={field}
									required
									maxLength={240}
								/>
							</label>
							{volunteers.length > 0 && (
								<label>
									Holder's account, to vote online
									<select name="delegate" className={field}>
										<option value="">None</option>
										{volunteers.map((v) => (
											<option key={v.id} value={v.id}>
												{v.name}
											</option>
										))}
									</select>
								</label>
							)}
							<Received label="Paper received" />
							<EvidenceField
								kind="proxy"
								label="Scanned proxy"
								name="evidence"
								empty="None"
								options={data.documents}
								className={field}
							/>
							<Why
								row={row}
								about="paper"
								label="Evidence reference, such as where the paper is filed"
							/>
						</Save>
					</DialogButton>
				)}
			{about("proxies") &&
				offer &&
				row.upcoming &&
				principals.some((t) => t.mine) &&
				(!proxy || (proxy.granted && row.rules.proxy === "substitution")) && (
					<DialogButton label={proxy ? "Substitute proxy" : "Grant proxy"}>
						<Save
							label={proxy ? "Substitute proxy" : "Grant proxy"}
							create={(d) => ({
								action: "grant",
								...ref,
								code: value(d, "code"),
							})}
						>
							<label>
								Proxy volunteer code
								<input
									className={field}
									name="code"
									required
									placeholder="PROXY-"
								/>
							</label>
						</Save>
					</DialogButton>
				)}
			{about("register") &&
				register &&
				open &&
				row.upcoming &&
				seat.state === "eligible" &&
				!seat.checkedIn && (
					<DialogButton label="Check in for the meeting">
						<Save
							label="Check in"
							create={(d) => ({
								action: "checkin",
								...ref,
								authorityId: value(d, "actor"),
								...why(row, d),
							})}
						>
							<label>
								Authority
								<select name="actor" className={field} required>
									{authorities.map((t) => (
										<option key={t.id} value={t.id}>
											{t.name}
										</option>
									))}
								</select>
							</label>
							<Why row={row} about="checkin" />
							<p className="w-full text-muted-foreground">
								Counts for every open question of this meeting and adds the
								person to its attendance.
							</p>
						</Save>
					</DialogButton>
				)}
			{about("ballots") && !outside && available && row.recordable && (
				<>
					{row.active &&
						mine.length > 0 &&
						row.rules.channels.includes("online") && (
							<Cast
								key={mine.map((t) => t.id).join()}
								row={row}
								seat={seat}
								authorities={mine}
								channels={["online"]}
							/>
						)}
					{register && !row.active && (
						<p>
							Voting has closed. Enter only ballots received before the
							deadline.
						</p>
					)}
					{register && (
						<Cast
							key={[...authorities.map((t) => t.id), seat.checkedIn].join()}
							row={row}
							seat={seat}
							authorities={authorities}
							channels={row.rules.channels.filter(
								(c) => c !== "online" && (c !== "in person" || seat.checkedIn),
							)}
						/>
					)}
				</>
			)}
		</section>
	);
}
