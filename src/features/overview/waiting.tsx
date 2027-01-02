import { Link } from "@tanstack/react-router";
import { type ReactNode, useState } from "react";
import { actAs } from "../access/selector";
import { zonedFormat } from "../access/time";
import type { Waiting } from "./overview.server";
import { line, none, Part } from "./parts";

const many = (n: number, one: string, more: string) => (n === 1 ? one : more);
/** One count each, linked to the screen where somebody works through it. */
export function WaitingWork({
	work: w,
	own,
	treasurer,
}: {
	work: Waiting;
	// The name of their own context, if they work as board member now.
	own?: string;
	treasurer: boolean;
}) {
	const [failed, setFailed] = useState(false);
	const inside = (count: number | null, label: string, note?: string) => (
		<>
			{count !== null && (
				<strong className="min-w-5 text-right tabular-nums">{count}</strong>
			)}
			<span className="min-w-0 flex-1 break-words">
				{label}
				{note && (
					<span className="block text-xs text-muted-foreground">{note}</span>
				)}
			</span>
		</>
	);
	const held = inside(
		w.held,
		many(w.held, "message held back", "messages held back"),
		own && `Opens as ${own}`,
	);
	const rows: [string, ReactNode][] = [];
	if (w.forms)
		rows.push([
			"forms",
			<Link
				to="/app/forms"
				search={{ view: "submissions" }}
				className={line}
				key="forms"
			>
				{inside(
					w.forms,
					many(
						w.forms,
						"form submission to review",
						"form submissions to review",
					),
				)}
			</Link>,
		]);
	if (w.ownRequests)
		rows.push([
			"own",
			<Link to="/app/approvals" className={line} key="own">
				{inside(
					w.ownRequests,
					many(
						w.ownRequests,
						"request of your own waits for somebody else",
						"requests of your own wait for somebody else",
					),
				)}
			</Link>,
		]);
	if (w.otherBills)
		rows.push([
			"bills",
			<Link
				to="/app/vendors"
				search={{ view: "payables", state: "review" }}
				className={line}
				key="bills"
			>
				{inside(
					w.otherBills,
					many(
						w.otherBills,
						"bill waits for somebody else",
						"bills wait for somebody else",
					),
				)}
			</Link>,
		]);
	if (w.bank)
		rows.push([
			"bank",
			<Link
				to="/app/accounting"
				search={{ section: "bank" }}
				className={line}
				key="bank"
			>
				{inside(
					w.bank,
					many(w.bank, "bank line to review", "bank lines to review"),
					w.bankAt
						? `The others were matched automatically, last on ${w.bankAt}`
						: undefined,
				)}
			</Link>,
		]);
	if (w.aside)
		rows.push([
			"aside",
			<Link to="/app/inbox" className={line} key="aside">
				{inside(
					w.aside,
					many(
						w.aside,
						"received message set aside",
						"received messages set aside",
					),
					"Under Mailbox settings",
				)}
			</Link>,
		]);
	if (w.held)
		rows.push([
			"held",
			own ? (
				<button
					type="button"
					className={line}
					key="held"
					onClick={async () => {
						setFailed(
							!(await actAs("administrator", "/app/operations").catch(
								() => false,
							)),
						);
					}}
				>
					{held}
				</button>
			) : (
				<Link to="/app/operations" className={line} key="held">
					{held}
				</Link>
			),
		]);
	if (treasurer)
		rows.push([
			"review",
			<Link
				to="/app/accounting"
				search={{ section: "summary" }}
				className={line}
				key="review"
			>
				{inside(null, "Accounting", "Balances and what needs attention")}
			</Link>,
		]);
	return (
		<Part title="Also waiting">
			{rows.length ? (
				<ul className="divide-y">
					{rows.map(([key, row]) => (
						<li key={key}>{row}</li>
					))}
				</ul>
			) : (
				<p className={none}>Nothing waits.</p>
			)}
			{failed && (
				<p role="alert" className="mt-2 text-sm">
					Could not switch. Refresh to check your access.
				</p>
			)}
		</Part>
	);
}

export function NextMeeting({
	meeting,
}: {
	meeting: {
		title: string;
		startsAt: Date;
		zone: string;
		approved?: boolean;
		location?: string;
	} | null;
}) {
	if (!meeting) return null;
	return (
		<Part title="Next meeting">
			<Link to="/app/meetings" className={line}>
				<span className="min-w-0 flex-1">
					<span className="block break-words">{meeting.title}</span>
					<span className="block text-xs text-muted-foreground">
						{[
							zonedFormat(meeting.zone).format(meeting.startsAt),
							meeting.location,
							meeting.approved === false && "Not approved yet",
						]
							.filter(Boolean)
							.join(" · ")}
					</span>
				</span>
			</Link>
		</Part>
	);
}
