import { type KeyboardEvent, useRef, useState } from "react";
import { fileOf } from "#/features/references/names";
import { local } from "../meetings/controls";
import { finder } from "../properties/address";
import { button, field, panel } from "../site/published";
import {
	type Contest,
	type Data,
	ReasonField,
	reasonOf,
	Save,
	type Seat,
	value,
} from "./controls";
import { type Channel, maxVotes, papers } from "./model";
import { SeatView } from "./seat";

const filters = {
	all: "All homes",
	none: "No ballot yet",
	out: "Ballot out",
	back: "Returned",
	open: "To be decided",
} as const;
type Filter = keyof typeof filters;
const within: Record<Filter, (seat: Seat) => boolean> = {
	all: () => true,
	none: (seat) => seat.state === "eligible" && !seat.issued,
	out: (seat) => seat.issued && !seat.voted,
	back: (seat) => seat.voted,
	open: (seat) => seat.state === "contested",
};
const key = (text: string) => text.trim().toLowerCase();
const day = (text: string) =>
	new Date(`${text}T12:00:00`).toLocaleDateString("en-US");

// Who was given a secret ballot and who returned one. Rows are chosen with a
// click, Shift and click, Shift and the arrow keys, or a pasted list.
export function Register({
	data,
	row,
	manage,
}: {
	data: Data;
	row: Contest;
	// Without the right to keep it, the register is read only.
	manage: boolean;
}) {
	const [search, setSearch] = useState("");
	const [filter, setFilter] = useState<Filter>("all");
	const [chosen, setChosen] = useState<ReadonlySet<string>>(new Set());
	const [shown, setShown] = useState("");
	const [missing, setMissing] = useState<string[]>([]);
	const anchor = useRef(0);
	const list = useRef<HTMLTableSectionElement>(null);
	const all = data.seats.filter((seat) => seat.contestId === row.id);
	const found = finder(search);
	const seats = all.filter(
		(seat) =>
			within[filter](seat) &&
			(found(seat.label) || seat.credential === key(search)),
	);
	const picked = all.filter((seat) => chosen.has(seat.id));
	const open = row.status === "open";
	const review = row.status === "review";
	const acts = manage && (open || review);
	const out = picked.filter((seat) => seat.issued && !seat.voted);
	const count = (test: Filter) => all.filter(within[test]).length;
	const clear = () => setChosen(new Set());
	function pick(index: number, on: boolean, range: boolean) {
		const [from, to] = range
			? [Math.min(anchor.current, index), Math.max(anchor.current, index)]
			: [index, index];
		const next = new Set(chosen);
		for (const seat of seats.slice(from, to + 1))
			if (on) next.add(seat.id);
			else next.delete(seat.id);
		if (!range) anchor.current = index;
		setChosen(next);
	}
	function walk(event: KeyboardEvent<HTMLInputElement>, index: number) {
		const step = { ArrowDown: 1, ArrowUp: -1 }[event.key];
		if (!step) return;
		event.preventDefault();
		const next = index + step;
		const box =
			list.current?.querySelectorAll<HTMLInputElement>("input[data-home]")[
				next
			];
		if (!box) return;
		box.focus();
		if (event.shiftKey) {
			if (!chosen.has(seats[index].id)) anchor.current = index;
			pick(next, true, true);
		}
	}
	const issues = (rows: Seat[]) => rows.flatMap((seat) => seat.issueId ?? []);
	return (
		<section className={panel} aria-label="Ballot register">
			<div className="grid items-end gap-2 sm:grid-cols-[1fr_auto]">
				<label>
					Find a home or identifier
					<input
						type="search"
						className={field}
						value={search}
						onChange={(e) => setSearch(e.target.value)}
					/>
				</label>
				<label>
					Show
					<select
						className={field}
						value={filter}
						onChange={(e) => setFilter(e.target.value as Filter)}
					>
						{(Object.keys(filters) as Filter[]).map((name) => (
							<option key={name} value={name}>
								{filters[name]} · {count(name)}
							</option>
						))}
					</select>
				</label>
			</div>
			{acts && (
				<details>
					<summary className="cursor-pointer">Select from a list</summary>
					<form
						className="flex flex-wrap items-end gap-2"
						onSubmit={(event) => {
							event.preventDefault();
							const lines = value(new FormData(event.currentTarget), "lines")
								.split("\n")
								.filter((text) => text.trim());
							const next = new Set<string>();
							const lost = lines.filter((text) => {
								const seat = all.find(
									(seat) =>
										seat.credential === key(text) ||
										key(seat.label) === key(text),
								);
								if (seat) next.add(seat.id);
								return !seat;
							});
							setChosen(next);
							setMissing(lost);
							setFilter("all");
							setSearch("");
						}}
					>
						<label className="min-w-0 grow">
							Identifiers or addresses, one on each line
							<textarea name="lines" rows={4} required className={field} />
						</label>
						<button type="submit" className={button}>
							Select
						</button>
					</form>
					{missing.length > 0 && (
						<p role="alert" className="text-destructive">
							Not on this register: {missing.join(", ")}
						</p>
					)}
				</details>
			)}
			<div className="max-h-[min(32rem,60vh)] overflow-auto rounded-lg border">
				<table className="w-full text-left text-sm wrap-normal">
					<thead className="sticky top-0 z-10 bg-muted">
						<tr>
							{acts && (
								<th className="w-8 px-1 py-2 sm:px-2">
									<input
										type="checkbox"
										aria-label="Select the homes shown"
										checked={
											seats.length > 0 && seats.every((s) => chosen.has(s.id))
										}
										onChange={(e) =>
											setChosen(
												new Set(e.target.checked ? seats.map((s) => s.id) : []),
											)
										}
									/>
								</th>
							)}
							<th className="px-1 py-2 sm:px-2">Home</th>
							<th className="hidden p-2 text-right sm:table-cell">Votes</th>
							<th className="px-1 py-2 sm:px-2">Ballot</th>
							<th className="px-1 py-2 sm:px-2">Status</th>
						</tr>
					</thead>
					<tbody ref={list}>
						{seats.map((seat, index) => (
							<Row
								key={seat.id}
								{...{ data, row, seat, acts, manage }}
								chosen={chosen.has(seat.id)}
								shown={shown === seat.id}
								show={() => setShown(shown === seat.id ? "" : seat.id)}
								pick={(on, range) => pick(index, on, range)}
								walk={(event) => walk(event, index)}
							/>
						))}
					</tbody>
				</table>
				{!seats.length && <p className="p-3">No homes match.</p>}
			</div>
			{acts && (
				<div className="space-y-3 rounded-lg border p-3">
					<p role="status" className="flex flex-wrap items-center gap-2">
						<strong>{picked.length} selected</strong>
						{picked.length > 0 && (
							<button type="button" className="underline" onClick={clear}>
								Clear
							</button>
						)}
					</p>
					{review && picked.length > 0 && (
						<Save
							label={`Set votes for ${picked.length}`}
							done={clear}
							create={(d) => ({
								action: "weigh",
								id: row.id,
								seatIds: picked.map((seat) => seat.id),
								votes: Number(value(d, "votes")),
							})}
						>
							<label>
								Votes each home carries
								<input
									name="votes"
									type="number"
									min={1}
									max={maxVotes}
									defaultValue={1}
									required
									className={field}
								/>
							</label>
						</Save>
					)}
					{open && picked.length > 0 && (
						<div className="grid items-start gap-3 lg:grid-cols-3">
							{picked.some((seat) => !seat.issued) && row.upcoming && (
								<Save
									label={`Mark ${picked.length} issued`}
									done={clear}
									create={(d) => ({
										action: "issue",
										id: row.id,
										seatIds: picked.map((seat) => seat.id),
										channel: value(d, "channel") as Channel,
									})}
								>
									<Ballot row={row} />
								</Save>
							)}
							{out.length > 0 && (
								<Save
									label={`Mark ${picked.length} returned`}
									done={clear}
									create={(d) => ({
										action: "return",
										id: row.id,
										issueIds: issues(picked),
										receivedOn: value(d, "receivedOn"),
									})}
								>
									<label>
										Received on
										<input
											type="date"
											name="receivedOn"
											required
											className={field}
											defaultValue={
												row.upcoming
													? local(new Date()).slice(0, 10)
													: local(new Date(row.rules.closes)).slice(0, 10)
											}
										/>
									</label>
								</Save>
							)}
							{picked.some((seat) => seat.issued) && (
								<details>
									<summary className="cursor-pointer">
										Void or replace a ballot
									</summary>
									<Save
										label={`Apply to ${picked.length}`}
										done={clear}
										create={(d) =>
											value(d, "channel")
												? {
														action: "issue",
														id: row.id,
														seatIds: picked.map((seat) => seat.id),
														channel: value(d, "channel") as Channel,
														replaces: reasonOf(d),
													}
												: {
														action: "void issue",
														id: row.id,
														issueIds: issues(picked),
														reason: reasonOf(d),
													}
										}
									>
										<ReasonField about="void" />
										<Ballot row={row} empty="Void only" label="New ballot" />
									</Save>
								</details>
							)}
						</div>
					)}
				</div>
			)}
		</section>
	);
}
function Ballot({
	row,
	empty,
	label = "Ballot",
}: {
	row: Contest;
	empty?: string;
	label?: string;
}) {
	return (
		<label>
			{label}
			<select name="channel" className={field} required={!empty}>
				{empty && <option value="">{empty}</option>}
				{row.rules.channels.map((channel) => (
					<option key={channel} value={channel}>
						{papers[channel]}
					</option>
				))}
			</select>
		</label>
	);
}
function Row({
	data,
	row,
	seat,
	acts,
	manage,
	chosen,
	shown,
	show,
	pick,
	walk,
}: {
	data: Data;
	row: Contest;
	seat: Seat;
	acts: boolean;
	manage: boolean;
	chosen: boolean;
	shown: boolean;
	show: () => void;
	pick: (on: boolean, range: boolean) => void;
	walk: (event: KeyboardEvent<HTMLInputElement>) => void;
}) {
	const proxy = data.proxies.find((p) => p.seatId === seat.id);
	return (
		<>
			<tr className={`border-t align-top ${chosen ? "bg-accent/40" : ""}`}>
				{acts && (
					<td className="px-1 py-2 sm:px-2">
						<input
							type="checkbox"
							data-home
							aria-label={`Select ${seat.label}`}
							checked={chosen}
							onKeyDown={walk}
							onChange={(event) =>
								pick(
									event.target.checked,
									(event.nativeEvent as MouseEvent).shiftKey === true,
								)
							}
						/>
					</td>
				)}
				<td className="px-1 py-2 sm:px-2">
					<button
						type="button"
						className="text-left font-medium underline decoration-dotted underline-offset-4"
						aria-expanded={shown}
						onClick={show}
					>
						{seat.label}
					</button>
					<span className="block text-muted-foreground">
						{[
							seat.votes > 1 && (
								<span key="votes" className="sm:hidden">
									{seat.votes} votes
								</span>
							),
							proxy &&
								`Proxy: ${proxy.name}${proxy.verifiedAt ? "" : ", to verify"}`,
							seat.checkedIn && "Checked in",
						]
							.filter(Boolean)
							.map((part, i) => (
								// biome-ignore lint/suspicious/noArrayIndexKey: fixed order
								<span key={i}>
									{i > 0 && " · "}
									{part}
								</span>
							))}
					</span>
				</td>
				<td className="hidden p-2 text-right tabular-nums sm:table-cell">
					{seat.votes}
				</td>
				<td className="px-1 py-2 sm:px-2">
					{seat.ballot ? (
						<>
							{papers[seat.ballot]}
							{seat.credential && (
								<button
									type="button"
									className="block whitespace-nowrap text-left font-mono text-xs underline decoration-dotted"
									title="Copy the identifier"
									onClick={() =>
										void navigator.clipboard.writeText(seat.credential ?? "")
									}
								>
									{seat.credential}
								</button>
							)}
						</>
					) : (
						"–"
					)}
					{seat.voided > 0 && (
						<span className="block text-muted-foreground">
							{seat.voided} voided
						</span>
					)}
				</td>
				<td className="px-1 py-2 sm:px-2">
					{seat.state !== "eligible"
						? seat.state
						: seat.returnedOn
							? `Returned ${day(seat.returnedOn)}`
							: seat.issuedAt
								? `Issued ${new Date(seat.issuedAt).toLocaleDateString("en-US")}`
								: "No ballot"}
				</td>
			</tr>
			{shown && (
				<tr>
					<td colSpan={acts ? 5 : 4} className="bg-muted/40 p-3">
						<SeatView {...{ data, row, seat }} register={manage} inside />
					</td>
				</tr>
			)}
		</>
	);
}
// The voter list for a separate election server, and the key to it.
export function VoterList({ data, row }: { data: Data; row: Contest }) {
	const [names, setNames] = useState<"opaque" | "address">("opaque");
	const [agreed, setAgreed] = useState(false);
	const [domain, setDomain] = useState("");
	const online = data.seats.filter(
		(seat) => seat.contestId === row.id && seat.credential,
	).length;
	if (!online) return null;
	const usable =
		!domain || /^[a-z0-9-]+(\.[a-z0-9-]+)*\.[a-z]{2,}$/.test(domain);
	const link = (form: string) =>
		fileOf("vote-roll", row.id, {
			names: form,
			...(domain && form !== "key" ? { domain } : {}),
		});
	const ready = usable && (names === "opaque" || agreed);
	return (
		<details className={panel}>
			<summary className="cursor-pointer font-medium">
				Voter list for a Belenios pilot · {online}
			</summary>
			<p>
				For a separately run election server and an invented election. Running
				one with real votes needs an independent review first.
			</p>
			<div className="grid items-end gap-3 sm:grid-cols-2">
				<label>
					Homes appear as
					<select
						className={field}
						value={names}
						onChange={(e) => setNames(e.target.value as typeof names)}
					>
						<option value="opaque">Opaque identifiers</option>
						<option value="address">Street addresses</option>
					</select>
				</label>
				<label>
					Mail domain of the aliases, if the server sends sign-in codes
					<input
						className={field}
						value={domain}
						placeholder="ballots.example.org"
						onChange={(e) => setDomain(e.target.value.trim().toLowerCase())}
						aria-invalid={!usable}
					/>
				</label>
			</div>
			{names === "address" && (
				<label className="block">
					<input
						type="checkbox"
						checked={agreed}
						onChange={(e) => setAgreed(e.target.checked)}
					/>{" "}
					The addresses leave the association with this file.
				</label>
			)}
			<div className="flex flex-wrap gap-2">
				<a
					className={`${button} ${ready ? "" : "pointer-events-none opacity-50"}`}
					aria-disabled={!ready}
					href={ready ? link(names) : undefined}
					download
				>
					Voter list
				</a>
				<a className={button} href={link("key")} download>
					Key for the registrar
				</a>
			</div>
			{names === "opaque" && (
				<p className="text-muted-foreground">
					The key says which home each identifier stands for. Do not send it to
					the election server or to the tellers.
				</p>
			)}
		</details>
	);
}
