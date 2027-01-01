import { Link } from "@tanstack/react-router";
import { formatAmount } from "../accounting/journal";
import { displayDay } from "../ownership/model";
import { OpenVotes } from "../voting/controls";
import { line, none, Part } from "./parts";
import type { HomeOverview as Data } from "./request.server";
import { NextMeeting } from "./waiting";

/** What a homeowner comes for: what they owe, records, the next meeting. */
export function HomeOverview({ data, scope }: { data: Data; scope: string }) {
	const { homes, documents, meeting, invitations, today } = data;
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
			<NextMeeting meeting={meeting} />
			<Part title="New documents" all={<Link to="/app/documents">All</Link>}>
				{documents.length ? (
					<ul className="divide-y">
						{documents.map((file) => (
							<li key={file.versionId}>
								<a
									href={`/api/documents?version=${file.versionId}`}
									className={line}
								>
									<span className="min-w-0 flex-1 break-words">
										{file.name}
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
				) : (
					<p className={none}>Nothing was released to you yet.</p>
				)}
			</Part>
		</>
	);
}
