import {
	IconCalendarEvent,
	IconCash,
	IconFile,
	IconMessage2,
	IconReceipt,
} from "@tabler/icons-react";
import { Link } from "@tanstack/react-router";
import type { ReactNode } from "react";
import { Timeline, TimelineItem } from "#/components/ui/timeline";
import { age, minor, stamp } from "../mail/view";
import { RecordLink } from "../references/reference";
import type { Activity, ActivityKind } from "./activity.server";
import { Part } from "./parts";

const marks: Record<ActivityKind, ReactNode> = {
	payment: <IconCash size={14} />,
	bill: <IconReceipt size={14} />,
	document: <IconFile size={14} />,
	matter: <IconMessage2 size={14} />,
	meeting: <IconCalendarEvent size={14} />,
};
const link = "break-words hover:underline underline-offset-4";
function Name({ row }: { row: Activity }) {
	if (row.id)
		return (
			<RecordLink id={row.id} className={link}>
				{row.title}
			</RecordLink>
		);
	if (row.kind === "bill")
		return (
			<Link to="/app/vendors" search={{ view: "payables" }} className={link}>
				{row.title}
			</Link>
		);
	return row.kind === "payment" ? (
		<Link to="/app/billing" search={{ view: "payments" }} className={link}>
			{row.title}
		</Link>
	) : (
		<Link to="/app/documents" className={link}>
			{row.title}
		</Link>
	);
}
/** What happened lately among the records this person can open. */
export function RecentActivity({ rows }: { rows: Activity[] }) {
	if (!rows.length) return null;
	return (
		<Part title="Recent activity">
			<Timeline className="pt-3">
				{rows.map((row) => (
					<TimelineItem key={row.key} mark={marks[row.kind]}>
						<div className="flex items-baseline gap-3">
							<span className="min-w-0 flex-1">
								<Name row={row} />
								{row.note && (
									<span className={`${minor} block`}>{row.note}</span>
								)}
							</span>
							<time
								className={`${minor} shrink-0`}
								title={stamp(row.at)}
								suppressHydrationWarning
							>
								{age(row.at)}
							</time>
						</div>
					</TimelineItem>
				))}
			</Timeline>
		</Part>
	);
}
