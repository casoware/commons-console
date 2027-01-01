import { Link } from "@tanstack/react-router";
import { type ReactNode, useState } from "react";
import { Frame } from "#/components/frame";
import { input } from "#/features/account/security";
import { type Grant, type Register, scopeName } from "./holdings";
import type { Change } from "./permissions";
import { byArea, rightName } from "./rights";
import { ExpectedEnd, readPeriod, StopsAt } from "./times";

const small =
	"min-h-9 rounded-md border px-3 py-1.5 text-sm hover:bg-muted disabled:opacity-60";
export const badge =
	"inline-block rounded-full border border-current px-2 text-xs font-medium";
type Perform = (change: Change) => void;

// A button that opens one date and sends it.
export function WithDate({
	open,
	send,
	zone,
	busy,
	save,
	children,
}: {
	open: string;
	send: string;
	zone: string;
	busy: boolean;
	save: (at: { endsAt?: string; expectedEnd?: string }) => void;
	children: ReactNode;
}) {
	const [asked, setAsked] = useState(false);
	if (!asked)
		return (
			<button
				type="button"
				className={small}
				disabled={busy}
				onClick={() => setAsked(true)}
			>
				{open}
			</button>
		);
	return (
		<form
			className="grid w-full gap-2 rounded-lg border p-3 sm:max-w-md"
			onSubmit={(event) => {
				event.preventDefault();
				save(readPeriod(new FormData(event.currentTarget), zone));
			}}
		>
			{children}
			<div className="flex flex-wrap gap-2">
				<button type="submit" className={small} disabled={busy}>
					{send}
				</button>
				<button type="button" className={small} onClick={() => setAsked(false)}>
					Cancel
				</button>
			</div>
		</form>
	);
}
function Confirm({
	label,
	busy,
	act,
}: {
	label: string;
	busy: boolean;
	act: () => void;
}) {
	const [asked, setAsked] = useState(false);
	return (
		<button
			type="button"
			className={small}
			disabled={busy}
			onClick={() => (asked ? act() : setAsked(true))}
		>
			{asked ? `Confirm: ${label.toLowerCase()}` : label}
		</button>
	);
}
export const Extend = ({
	termId,
	zone,
	busy,
	perform,
}: {
	termId: string;
	zone: string;
	busy: boolean;
	perform: Perform;
}) => (
	<WithDate
		open="Extend"
		send="Set the expected end"
		zone={zone}
		busy={busy}
		save={({ expectedEnd }) =>
			expectedEnd && perform({ kind: "extend", termId, expectedEnd })
		}
	>
		<ExpectedEnd />
	</WithDate>
);

// Rights of one holder that had the same end.
function Rights({
	grants,
	title,
	data,
	dates,
	zone,
	busy,
	perform,
}: {
	grants: Grant[];
	title: string;
	data: Register;
	dates: Intl.DateTimeFormat;
	zone: string;
	busy: boolean;
	perform: Perform;
}) {
	const [left, setLeft] = useState<string[]>([]);
	const ids = grants.map((g) => g.id).filter((id) => !left.includes(id));
	const [{ expectedEnd, role }] = grants;
	const board = role === "board";
	const end = expectedEnd && dates.format(expectedEnd);
	return (
		<li className="grid gap-2 border-t py-3">
			<p>
				<strong>{title}</strong> · {grants.length}{" "}
				{grants.length === 1 ? "right" : "rights"}
			</p>
			<p>
				{board
					? `The board term was expected to end ${end}. Access continues.`
					: `An earlier version would have ended ${grants.length === 1 ? "this right" : "these rights"} on ${end}. ${grants.length === 1 ? "It" : "They"} now ${grants.length === 1 ? "lasts" : "last"} until somebody decides.`}
			</p>
			<details>
				<summary className="cursor-pointer">
					{ids.length === grants.length
						? "Show the rights"
						: `${ids.length} of ${grants.length} chosen`}
				</summary>
				<div className="mt-2 grid gap-x-6 gap-y-3 sm:grid-cols-2">
					{byArea(grants, (g) => g.action).map(({ area, rows }) => (
						<fieldset key={area} className="min-w-0">
							<legend className="font-medium">{area}</legend>
							{rows.map((g) => (
								<label key={g.id} className="flex min-h-9 items-center gap-2">
									<input
										type="checkbox"
										checked={!left.includes(g.id)}
										onChange={() =>
											setLeft(
												left.includes(g.id)
													? left.filter((id) => id !== g.id)
													: [...left, g.id],
											)
										}
									/>
									{[rightName(g.action), scopeName(data, g)]
										.filter(Boolean)
										.join(" · ")}
								</label>
							))}
						</fieldset>
					))}
				</div>
			</details>
			<div className="flex flex-wrap items-start gap-2">
				{board ? (
					<WithDate
						open="Extend"
						send="Set the expected end"
						zone={zone}
						busy={busy || !ids.length}
						save={(at) =>
							perform({ kind: "review", decision: "keep", ids, ...at })
						}
					>
						<ExpectedEnd />
					</WithDate>
				) : (
					<button
						type="button"
						className={small}
						disabled={busy || !ids.length}
						onClick={() => perform({ kind: "review", decision: "keep", ids })}
					>
						Keep
					</button>
				)}
				<WithDate
					open="Stop on a date"
					send="Set the end"
					zone={zone}
					busy={busy || !ids.length}
					save={(at) =>
						perform({ kind: "review", decision: "end", ids, ...at })
					}
				>
					<StopsAt
						zone={zone}
						required
						what="These rights stop by themselves"
					/>
				</WithDate>
				<Confirm
					label="End now"
					busy={busy || !ids.length}
					act={() => perform({ kind: "review", decision: "end", ids })}
				/>
			</div>
		</li>
	);
}

/** Terms and groups of rights that outlasted the day somebody expected. */
export function decisionsDue(data: Register) {
	const seats = data.appointments.filter((t) => t.due);
	const groups = new Map<string, Grant[]>();
	for (const g of data.permissions.filter((g) => g.due)) {
		const key = [g.officeId, g.userId, g.role, +(g.expectedEnd ?? 0)].join(" ");
		groups.set(key, [...(groups.get(key) ?? []), g]);
	}
	return { seats, groups, count: seats.length + groups.size };
}
// What lasts past the day somebody expected it to end, with what can be done.
export function Decisions(props: {
	data: Register;
	dates: Intl.DateTimeFormat;
	zone: string;
	busy: boolean;
	perform: Perform;
}) {
	const { data, dates, zone, busy, perform } = props;
	const office = (id: string | null) =>
		data.positions.find((o) => o.id === id)?.title;
	const person = (id: string | null) =>
		data.accounts.find((a) => a.id === id)?.name ?? "Website visitors";
	const { seats, groups } = decisionsDue(data);
	if (!seats.length && !groups.size) return <p>Nothing waits for you.</p>;
	return (
		<Frame className="text-sm">
			<p className="text-muted-foreground">
				Nobody has lost access. It lasts until you decide.
			</p>
			<ul className="mt-2">
				{seats.map((t) => (
					<li key={t.id} className="grid gap-2 border-t py-3">
						<p>
							<strong>
								{office(t.officeId)} · {person(t.userId)}
							</strong>{" "}
							· the term was expected to end{" "}
							{t.expectedEnd && dates.format(t.expectedEnd)}
						</p>
						<div className="flex flex-wrap items-start gap-2">
							<Extend termId={t.id} zone={zone} busy={busy} perform={perform} />
							<Link
								to="/app/access"
								search={{ view: "offices" }}
								hash="appoint"
								className={small}
							>
								Appoint again or a successor
							</Link>
							<Confirm
								label="End term"
								busy={busy}
								act={() =>
									perform({ kind: "revoke", subject: "term", id: t.id })
								}
							/>
						</div>
					</li>
				))}
				{[...groups].map(([key, grants]) => (
					<Rights
						key={key}
						grants={grants}
						title={office(grants[0].officeId) ?? person(grants[0].userId)}
						data={data}
						dates={dates}
						zone={zone}
						busy={busy}
						perform={perform}
					/>
				))}
			</ul>
		</Frame>
	);
}

// Who holds the chosen position, and whose term the new one ends.
export function Replaces({
	data,
	officeId,
}: {
	data: Register;
	officeId: string;
}) {
	const office = data.positions.find((o) => o.id === officeId);
	const holders = data.appointments
		.filter((t) => t.officeId === officeId && !t.revokedAt && !t.endsAt)
		.map((t) => ({
			id: t.id,
			name: data.accounts.find((a) => a.id === t.userId)?.name ?? "",
		}));
	if (!office || !holders.length) return null;
	if (office.kind === "committee")
		return (
			<label className="min-w-0 text-sm font-medium">
				Takes over from · optional
				<select name="replaces" className={input} defaultValue="">
					<option value="">Nobody: one more member</option>
					{holders.map((t) => (
						<option key={t.id} value={t.id}>
							{t.name} · that term ends when this one starts
						</option>
					))}
				</select>
			</label>
		);
	if (holders.length > 1)
		return (
			<p className="self-end text-sm font-medium">
				{holders.map((t) => t.name).join(" and ")} hold this position. End all
				but one of these terms first.
			</p>
		);
	return (
		<label className="flex min-h-9 items-center gap-2 self-end text-sm font-medium">
			<input
				type="checkbox"
				name="replaces"
				value={holders[0].id}
				required
				key={holders[0].id}
			/>
			End the term of {holders[0].name} when this one starts
		</label>
	);
}
