import { Link, useRouter } from "@tanstack/react-router";
import { type ReactNode, useState } from "react";
import { formatAmount } from "../accounting/journal";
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

/** Everything else with this person's name on it, by the day it is due. */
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
					<Link
						to="/app/matters"
						state={{ record: task.matterId }}
						className={line}
					>
						{children}
					</Link>
				) : (
					<Link
						to="/app/meetings"
						search={{ view: "checklist" }}
						className={line}
					>
						{children}
					</Link>
				),
		})),
		...work.forms.map((form) => ({
			key: form.id,
			what: "Form",
			title: form.title,
			note: form.status === "requested" ? "Waits for an answer" : null,
			due: form.dueOn,
			late: form.late,
			link: (children: ReactNode) => (
				<Link to="/app/forms" state={{ record: form.id }} className={line}>
					{children}
				</Link>
			),
		})),
		...work.bills.map((bill) => ({
			key: bill.id,
			what: "Bill to approve",
			title: bill.payee,
			note: formatAmount(bill.cents),
			due: bill.dueOn,
			link: (children: ReactNode) => (
				<Link to="/app/vendors" state={{ record: bill.id }} className={line}>
					{children}
				</Link>
			),
		})),
	].sort((a, b) => (a.due ?? "9").localeCompare(b.due ?? "9"));
	return (
		<Part title="Your tasks" count={rows.length + requests}>
			{rows.length || requests ? (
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
					{rows.map((row) => (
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
					))}
				</ul>
			) : (
				<p className={none}>No task, request, form or bill waits for you.</p>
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
		</Part>
	);
}
