// How a date of the association looks in the calendar and on the overview.
import {
	IconCalendarEvent,
	IconChecklist,
	IconFileInvoice,
	IconKey,
	IconReceipt,
	IconUserCheck,
} from "@tabler/icons-react";
import { Link } from "@tanstack/react-router";
import type { ReactNode } from "react";
import type { EventKind } from "#/components/ui/event-calendar";
import { RecordLink } from "../references/reference";
import type { DateKind, DateRow } from "./dates.server";

const mark = { size: 14, "aria-hidden": true } as const;
export const dateKinds: Record<DateKind, EventKind> = {
	meeting: {
		label: "Meeting",
		mark: <IconCalendarEvent {...mark} />,
		ink: "text-chart-2",
	},
	task: {
		label: "Deadline",
		mark: <IconChecklist {...mark} />,
		ink: "text-chart-1",
	},
	due: {
		label: "Invoices due",
		mark: <IconFileInvoice {...mark} />,
		ink: "text-chart-5",
	},
	bill: {
		label: "Bill to pay",
		mark: <IconReceipt {...mark} />,
		ink: "text-chart-4",
	},
	closing: {
		label: "Closing",
		mark: <IconKey {...mark} />,
		ink: "text-chart-3",
	},
	term: {
		label: "Office term",
		mark: <IconUserCheck {...mark} />,
		ink: "text-muted-foreground",
	},
};
/** The date as a link to its record, or to the screen where it is counted. */
export const dateLink = (row: DateRow, children: ReactNode) =>
	row.id ? (
		<RecordLink id={row.id} className="block min-w-0">
			{children}
		</RecordLink>
	) : (
		<Link
			to={
				row.kind === "term"
					? "/app/access"
					: row.own
						? "/app/resident"
						: "/app/billing"
			}
			className="block min-w-0"
		>
			{children}
		</Link>
	);
