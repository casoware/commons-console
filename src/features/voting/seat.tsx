import { useState } from "react";
import { button, field, panel } from "../site/published";
import {
	type Contest,
	type Data,
	Note,
	Save,
	type Seat,
	value,
} from "./controls";
import { type Rules, validSelection } from "./model";

type Props = { data: Data; row: Contest; seat: Seat; register: boolean };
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
	return (
		<div className="space-y-3 rounded-lg border p-3">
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
						<p>{choices.map((n) => labels.at(n)).join(", ")}</p>
						<p>
							This will use the entitlement for {seat.label}. Your selections
							are recorded and cannot be changed.
						</p>
					</div>
					{channel !== "online" && <Note label="Evidence reference only" />}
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
					<fieldset className="space-y-2">
						<legend>Choose up to {q.limit}, or abstain</legend>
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
								</label>
							);
						})}
					</fieldset>
					<button
						className={button}
						type="button"
						disabled={!validSelection(q, choices)}
						onClick={() => setConfirm(true)}
					>
						Review choices
					</button>
				</>
			)}
		</div>
	);
}
export function SeatView({ row, seat, data, register }: Props) {
	const ref = { id: row.id, seatId: seat.id };
	const actors = data.actors.filter((t) => t.seatId === seat.id);
	const proxy = data.proxies.find((p) => p.seatId === seat.id);
	const open = row.status === "open";
	const available = open && !seat.voted && seat.state === "eligible";
	const principals = actors.filter(
		(c) => !seat.designated || seat.designated === c.id,
	);
	const authorities = proxy?.verifiedAt
		? [{ id: proxy.id, name: `Proxy · ${proxy.name}`, mine: proxy.mine }]
		: principals;
	const mine = authorities.filter((p) => p.mine);
	const offer = available && !seat.checkedIn && row.rules.proxy !== "disabled";
	return (
		<details className={panel}>
			<summary className="cursor-pointer font-semibold">
				{seat.label} · {seat.state} {seat.checkedIn && "· Checked in"}{" "}
				{seat.voted && "· Recorded"} {proxy && "· Proxy"}
			</summary>
			{seat.receipt && <p>Confirmation · {seat.receipt}</p>}
			{register && (
				<p>{actors.map((t) => `${t.name} (${t.role})`).join(", ")}</p>
			)}
			{register &&
				(row.status === "review" ||
					open ||
					(row.status === "locked" && seat.state === "contested")) && (
					<details>
						<summary className="cursor-pointer">Authority review</summary>
						<Save
							label="Record decision"
							create={(d) => ({
								action: "decide",
								...ref,
								decision: value(d, "decision") as
									| "eligible"
									| "excluded"
									| "contested",
								note: value(d, "note"),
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
							<Note />
						</Save>
					</details>
				)}
			{proxy && (
				<p>
					Proxy · {proxy.name} ·{" "}
					{proxy.verifiedAt
						? "Verified"
						: proxy.acceptedAt
							? "Awaiting verification"
							: "Awaiting acceptance"}
				</p>
			)}
			{offer && proxy && (
				<div className="flex flex-wrap gap-2">
					{proxy.mine && !proxy.acceptedAt && (
						<Save
							label="Accept proxy"
							create={() => ({ action: "accept", ...ref, proxyId: proxy.id })}
						/>
					)}
					{register && proxy.acceptedAt && !proxy.verifiedAt && (
						<Save
							label="Verify authority"
							create={(d) => ({
								action: "verify",
								...ref,
								proxyId: proxy.id,
								note: value(d, "note"),
							})}
						>
							<Note />
						</Save>
					)}
					{proxy.granted && (
						<Save
							label="Revoke proxy"
							create={() => ({ action: "revoke", ...ref, proxyId: proxy.id })}
						/>
					)}
				</div>
			)}
			{offer &&
				principals.some((t) => t.mine) &&
				(!proxy || (proxy.granted && row.rules.proxy === "substitution")) && (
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
							<input className={field} name="code" required />
						</label>
					</Save>
				)}
			{available && row.active && (
				<>
					{register && !seat.checkedIn && (
						<Save
							label="Check in for vote"
							create={(d) => ({
								action: "checkin",
								...ref,
								authorityId: value(d, "actor"),
								note: value(d, "note"),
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
							<Note />
						</Save>
					)}
					{mine.length > 0 && row.rules.channels.includes("online") && (
						<Cast
							row={row}
							seat={seat}
							authorities={mine}
							channels={["online"]}
						/>
					)}
					{register && (
						<Cast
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
		</details>
	);
}
