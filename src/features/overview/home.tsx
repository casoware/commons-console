import { Link } from "@tanstack/react-router";
import { formatAmount } from "../accounting/journal";
import { at } from "../documents/address";
import { displayDay } from "../ownership/model";
import { OpenVotes } from "../voting/controls";
import { line, none, Part } from "./parts";
import type { HomeOverview as Data } from "./request.server";
import { NextMeeting } from "./waiting";

/** What a homeowner comes for: what they owe, records, the next meeting. */
export function HomeOverview({ data, scope }: { data: Data; scope: string }) {
	const { homes, payments, documents, meeting, invitations, today } = data;
	return (
		<>
			<OpenVotes scope={scope} />
			{invitations.length > 0 && (
				<Part title="Access to your homes">
					<ul className="divide-y">
						{invitations.map(({ id, home, claimed }) => (
							<li key={id}>
								<Link to="/app/resident" className={line}>
									<span className="min-w-0 flex-1 break-words">
										{claimed ? "Waiting for approval: " : "Invitation: "}
										<strong className="font-medium">{home}</strong>
									</span>
									{!claimed && <span className="underline">Claim it</span>}
								</Link>
							</li>
						))}
					</ul>
				</Part>
			)}
			<Part
				title={homes.length > 1 ? "Your homes" : "Your home"}
				all={
					homes.length > 0 && (
						<Link to="/app/resident">Invoices and payments</Link>
					)
				}
			>
				{homes.length ? (
					<ul className="divide-y">
						{homes.map((home) => (
							<li key={home.id}>
								<Link to="/app/resident" className={line}>
									<span className="min-w-0 flex-1">
										<span className="block break-words font-medium">
											{home.name}
										</span>
										<span
											className={`block text-xs ${home.due && home.due < today ? "font-semibold text-destructive" : "text-muted-foreground"}`}
										>
											{home.due
												? `${home.due < today ? "Past due since" : "Next due"} ${displayDay(home.due)} · ${home.invoices} open ${home.invoices === 1 ? "invoice" : "invoices"}`
												: "Nothing due"}
											{home.processing > 0 &&
												` · ${formatAmount(home.processing)} processing`}
										</span>
									</span>
									<strong className="text-lg tabular-nums">
										{formatAmount(home.outstanding)}
									</strong>
								</Link>
							</li>
						))}
					</ul>
				) : (
					<p className={none}>No approved homes.</p>
				)}
			</Part>
			{payments.length > 0 && (
				<Part title="Recent payments">
					<ul className="divide-y">
						{payments.map((row) => (
							<li
								key={row.id}
								className="flex items-baseline gap-3 py-2 text-sm"
							>
								<span className="w-28 shrink-0 text-muted-foreground tabular-nums">
									{displayDay(row.date)}
								</span>
								<span className="min-w-0 flex-1 truncate text-xs text-muted-foreground">
									{[homes.length > 1 && row.home, row.label]
										.filter(Boolean)
										.join(" · ")}
								</span>
								<span className="tabular-nums">{formatAmount(row.amount)}</span>
							</li>
						))}
					</ul>
				</Part>
			)}
			<NextMeeting meeting={meeting} />
			<Files
				title={
					homes.length > 1 ? "Shared with your homes" : "Shared with your home"
				}
				rows={documents.filter((file) => file.shared)}
				shared
				named={homes.length > 1}
			/>
			<Files
				title="New documents"
				rows={documents.filter((file) => !file.shared)}
			/>
		</>
	);
}
/** Documents to open, newest first. Without one there is no list. */
function Files({
	title,
	rows,
	named,
	shared,
}: {
	title: string;
	rows: Data["documents"];
	// With more than one home, which of them it is for.
	named?: boolean;
	shared?: boolean;
}) {
	if (!rows.length) return null;
	return (
		<Part
			title={title}
			all={
				<Link {...at("", shared ? { view: "shared" } : undefined)}>All</Link>
			}
		>
			<ul className="divide-y">
				{rows.map((file) => (
					<li key={file.versionId}>
						<a href={file.href} className={line}>
							<span className="min-w-0 flex-1 break-words">
								{file.name}
								{named && file.home && (
									<span className="block text-xs text-muted-foreground">
										{file.home}
									</span>
								)}
							</span>
							<span className="shrink-0 text-xs text-muted-foreground">
								{new Date(file.createdAt).toLocaleDateString("en-US", {
									dateStyle: "medium",
								})}
							</span>
						</a>
					</li>
				))}
			</ul>
		</Part>
	);
}
