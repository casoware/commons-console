import {
	type Icon,
	IconBuildingStore,
	IconCalculator,
	IconCalendarEvent,
	IconChevronRight,
	IconForms,
	IconHeartbeat,
	IconMail,
	IconReportMoney,
} from "@tabler/icons-react";
import { Link } from "@tanstack/react-router";
import { useState } from "react";
import { actAs } from "../access/selector";
import { zonedFormat } from "../access/time";
import type { Waiting } from "./overview.server";

const card =
	"flex min-h-20 w-full items-center gap-3 rounded-xl border bg-card px-4 py-3 text-left text-sm hover:bg-accent";

/** One count each, linked to the screen where somebody works through it. */
export function WaitingWork({
	work: w,
	office,
	treasurer,
	works,
}: {
	work: Waiting;
	office: boolean;
	treasurer: boolean;
	// Whether this person has work of the association at all.
	works: boolean;
}) {
	const [failed, setFailed] = useState(false);
	const inside = (
		Mark: Icon,
		count: number | null,
		label: string,
		note?: string,
	) => (
		<>
			<span className="grid size-9 shrink-0 place-items-center rounded-lg bg-accent text-accent-foreground">
				<Mark size={20} aria-hidden />
			</span>
			<span className="min-w-0 flex-1 break-words">
				<span className="font-medium">
					{count !== null && (
						<strong className="mr-1.5 text-lg tabular-nums">{count}</strong>
					)}
					{label}
				</span>
				{note && <span className="block text-muted-foreground">{note}</span>}
			</span>
			<IconChevronRight
				className="shrink-0 text-primary"
				size={17}
				aria-hidden
			/>
		</>
	);
	const many = (n: number, one: string, more: string) => (n === 1 ? one : more);
	const meeting = w.meeting;
	const cards = [
		w.forms > 0 && (
			<Link to="/app/forms" className={card} key="forms">
				{inside(
					IconForms,
					w.forms,
					many(
						w.forms,
						"form submission to review",
						"form submissions to review",
					),
				)}
			</Link>
		),
		w.bills + w.otherBills > 0 && (
			<Link
				to="/app/vendors"
				search={{ tab: "Payables" }}
				className={card}
				key="bills"
			>
				{inside(
					IconBuildingStore,
					w.bills,
					many(w.bills, "bill to approve", "bills to approve"),
					w.otherBills
						? `${w.otherBills} more ${many(w.otherBills, "waits", "wait")} for somebody else`
						: undefined,
				)}
			</Link>
		),
		w.bank > 0 && (
			<Link
				to="/app/accounting"
				search={{ section: "statements" }}
				className={card}
				key="bank"
			>
				{inside(
					IconCalculator,
					w.bank,
					many(
						w.bank,
						"bank transaction with no entry yet",
						"bank transactions with no entry yet",
					),
				)}
			</Link>
		),
		w.aside > 0 && (
			<Link to="/app/inbox" className={card} key="aside">
				{inside(
					IconMail,
					w.aside,
					many(
						w.aside,
						"received message set aside",
						"received messages set aside",
					),
					"Under Mailbox settings and handoff",
				)}
			</Link>
		),
		w.held > 0 &&
			(office ? (
				<button
					type="button"
					className={card}
					key="held"
					onClick={async () => {
						setFailed(
							!(await actAs(null, "/app/operations").catch(() => false)),
						);
					}}
				>
					{inside(
						IconHeartbeat,
						w.held,
						many(w.held, "message held back", "messages held back"),
						"Opens your personal account",
					)}
				</button>
			) : (
				<Link to="/app/operations" className={card} key="held">
					{inside(
						IconHeartbeat,
						w.held,
						many(w.held, "message held back", "messages held back"),
					)}
				</Link>
			)),
		meeting && (
			<Link to="/app/meetings" className={card} key="meeting">
				{inside(
					IconCalendarEvent,
					null,
					`Next meeting: ${meeting.title}`,
					`${zonedFormat(meeting.zone).format(meeting.startsAt)}${meeting.approved ? "" : " · Not approved yet"}`,
				)}
			</Link>
		),
		treasurer && (
			<Link
				to="/app/accounting"
				search={{ section: "review" }}
				className={card}
				key="review"
			>
				{inside(
					IconReportMoney,
					null,
					"Treasurer review",
					"Balances and what needs attention",
				)}
			</Link>
		),
	].filter(Boolean);
	if (!works && !cards.length) return null;
	const idle = works && !(w.forms + w.bills + w.bank + w.aside + w.held);
	return (
		<section aria-label="Waiting for you">
			<h2 className="mb-2 text-sm font-semibold">Waiting for you</h2>
			{idle && (
				<p className="mb-2 text-sm text-muted-foreground">
					No submission, bill, bank transaction or message waits for you.
				</p>
			)}
			<div className="grid grid-cols-1 gap-2 sm:grid-cols-2">{cards}</div>
			{failed && (
				<p role="alert" className="mt-2 text-sm">
					Could not switch. Refresh to check your access.
				</p>
			)}
		</section>
	);
}
