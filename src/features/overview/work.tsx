import { Link, useRouter } from "@tanstack/react-router";
import { type ReactNode, useState } from "react";
import { RecordLink } from "#/features/references/reference";
import { formatAmount } from "../accounting/journal";
import { ClosingAnswer } from "../forms/closings";
import { age, minor, stamp } from "../mail/view";
import { displayDay } from "../ownership/model";
import { ApprovalsSheet } from "../properties/approvals";
import type { AssignedWork } from "./overview.server";
import { line, none, Part } from "./parts";

type Mail = AssignedWork["mail"]["mine"];
function Conversations({
	title,
	folder,
	list,
	open,
}: {
	title: string;
	folder: "unassigned" | "mine";
	list: Mail;
	open: (id: string) => void;
}) {
	return (
		<Part
			title={title}
			count={list.count}
			all={
				<Link to="/app/inbox" search={{ folder, mailbox: "all" }}>
					{list.count > list.rows.length ? "All" : "Inbox"}
				</Link>
			}
		>
			{list.rows.length ? (
				<ul className="divide-y">
					{list.rows.map((row) => (
						<li key={row.id}>
							<button
								type="button"
								className={line}
								onClick={() => open(row.id)}
							>
								<span className="min-w-0 flex-1">
									<span
										className={`block truncate ${row.unread ? "font-semibold" : ""}`}
									>
										{row.unread && <span className="sr-only">Unread. </span>}
										{row.subject}
									</span>
									<span className={`${minor} block truncate`}>
										{[
											row.priority && "Priority",
											row.party ?? "No sender",
											row.box,
											row.followUp && `Follow up ${stamp(row.followUp)}`,
										]
											.filter(Boolean)
											.join(" · ")}
									</span>
								</span>
								<time
									className={`${minor} shrink-0`}
									title={stamp(row.lastMessageAt)}
									suppressHydrationWarning
								>
									{age(row.lastMessageAt)}
								</time>
							</button>
						</li>
					))}
				</ul>
			) : (
				<p className={none}>Nothing waits here.</p>
			)}
		</Part>
	);
}
/** The inbox at a glance. A conversation opens over the page. */
export function MailWork({
	mail,
	open,
}: {
	mail: AssignedWork["mail"];
	open: (id: string) => void;
}) {
	return (
		<>
			<Conversations
				title="Unassigned mail"
				folder="unassigned"
				list={mail.unassigned}
				open={open}
			/>
			<Conversations
				title="Mail assigned to you"
				folder="mine"
				list={mail.mine}
				open={open}
			/>
		</>
	);
}

/**
 * What this person decides, and the tasks with their name on them, each by the
 * day it is due.
 */
export function Tasks({
	work,
	requests,
	scope,
}: {
	work: AssignedWork;
	// Of people about their homes, for any of those who may decide.
	requests: number;
	scope: string;
}) {
	const [deciding, setDeciding] = useState(false);
	const router = useRouter();
	const rows: {
		key: string;
		what: string;
		decide?: boolean;
		title: string;
		note?: string | null;
		due: string | null;
		late?: boolean;
		link: (children: ReactNode) => ReactNode;
	}[] = [
		...work.tasks.map((task) => ({
			key: task.id,
			what: task.matter ? "Matter" : "Checklist",
			title: task.title,
			note: [
				task.matter ?? task.meeting ?? task.year,
				task.status === "blocked" && "Blocked",
			]
				.filter(Boolean)
				.join(" · "),
			due: task.dueOn,
			late: task.late,
			link: (children: ReactNode) =>
				task.matterId ? (
					<RecordLink id={task.matterId} className={line}>
						{children}
					</RecordLink>
				) : (
					<RecordLink id={task.id} className={line}>
						{children}
					</RecordLink>
				),
		})),
		...work.forms.map((form) => ({
			key: form.id,
			what: "Form",
			decide: form.status !== "requested",
			title: form.title,
			note: form.status === "requested" ? "Waits for an answer" : null,
			due: form.dueOn,
			late: form.late,
			link: (children: ReactNode) => (
				<RecordLink id={form.id} className={line}>
					{children}
				</RecordLink>
			),
		})),
		...work.bills.map((bill) => ({
			key: bill.id,
			what: "Bill to approve",
			decide: true,
			title: bill.payee,
			note: formatAmount(bill.cents),
			due: bill.dueOn,
			link: (children: ReactNode) => (
				<RecordLink id={bill.id} className={line}>
					{children}
				</RecordLink>
			),
		})),
	].sort((a, b) => (a.due ?? "9").localeCompare(b.due ?? "9"));
	const entry = (row: (typeof rows)[number]) => (
		<li key={row.key}>
			{row.link(
				<>
					<span className="min-w-0 flex-1">
						<span className="block break-words">{row.title}</span>
						<span className={`${minor} block break-words`}>
							{[row.what, row.note].filter(Boolean).join(" · ")}
						</span>
					</span>
					{row.due && (
						<span
							className={`shrink-0 text-xs ${row.late ? "font-semibold text-destructive" : "text-muted-foreground"}`}
						>
							{row.late ? "Late, due" : "Due"} {displayDay(row.due)}
						</span>
					)}
				</>,
			)}
		</li>
	);
	const { closings } = work;
	const decisions = rows.filter((row) => row.decide);
	const tasks = rows.filter((row) => !row.decide);
	return (
		<>
			<Part
				id="decisions"
				title="Needs your decision"
				count={closings.length + decisions.length + requests}
			>
				{closings.length || decisions.length || requests ? (
					<ul className="divide-y">
						{requests > 0 && (
							<li>
								<button
									type="button"
									className={line}
									onClick={() => setDeciding(true)}
								>
									<span className="min-w-0 flex-1">
										<span className="block break-words font-semibold">
											{requests === 1
												? "1 request to approve"
												: `${requests} requests to approve`}
										</span>
										<span className={`${minor} block break-words`}>
											Access to homes and contact details
										</span>
									</span>
								</button>
							</li>
						)}
						{closings.map((row) => (
							<li key={row.id} className="pb-2">
								<RecordLink id={row.id} className={line}>
									<span className="min-w-0 flex-1">
										<span className="block break-words">
											Did {row.home ?? "the home"} close?
										</span>
										<span className={`${minor} block`}>
											Closing · expected {displayDay(row.day)}
										</span>
									</span>
								</RecordLink>
								<ClosingAnswer closing={row} />
							</li>
						))}
						{decisions.map(entry)}
					</ul>
				) : (
					<p className={none}>Nothing waits for your decision.</p>
				)}
			</Part>
			{tasks.length > 0 && (
				<Part id="tasks" title="Assigned to you" count={tasks.length}>
					<ul className="divide-y">{tasks.map(entry)}</ul>
				</Part>
			)}
			{deciding && (
				<ApprovalsSheet
					scope={scope}
					close={() => {
						setDeciding(false);
						void router.invalidate();
					}}
				/>
			)}
		</>
	);
}
