// Adapted from the month and agenda views of the ReUI event calendar. Nothing
// is dragged, repeated or booked here, so those parts stayed out. See
// THIRD-PARTY-NOTICES.md.
import { IconChevronLeft, IconChevronRight } from "@tabler/icons-react";
import type { ReactNode } from "react";
import { cn } from "#/lib/utils";
import {
	Popover,
	PopoverContent,
	PopoverTitle,
	PopoverTrigger,
} from "./popover";

/** An event on a civil day. The server says which day and time that is. */
export type CalendarEvent = {
	key: string;
	// As `2027-01-20`.
	day: string;
	time?: string;
	title: string;
	note?: string;
	kind: string;
};
/** How a kind of event looks: a mark, its name and a class that colors it. */
export type EventKind = { label: string; mark: ReactNode; ink: string };
type Shown = {
	events: CalendarEvent[];
	kinds: Record<string, EventKind>;
	// Makes the event a link where it has an address.
	link: (event: CalendarEvent, children: ReactNode) => ReactNode;
};

const at = (day: string) => new Date(`${day}T00:00:00Z`);
const shift = (day: string, days: number) =>
	new Date(at(day).getTime() + days * 86400000).toISOString().slice(0, 10);
const words = (day: string, options: Intl.DateTimeFormatOptions) =>
	at(day).toLocaleDateString("en-US", { timeZone: "UTC", ...options });
const weekdays = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
/** Another month as `2027-01`. */
export function monthFrom(month: string, step: number) {
	const day = at(`${month}-01`);
	day.setUTCMonth(day.getUTCMonth() + step);
	return day.toISOString().slice(0, 7);
}
/** The weeks that show a month, from Sunday to Saturday. */
export function weeksOf(month: string) {
	const first = `${month}-01`;
	const start = shift(first, -at(first).getUTCDay());
	const weeks: string[][] = [];
	for (let day = start; day.slice(0, 7) <= month; day = shift(day, 7))
		weeks.push(Array.from({ length: 7 }, (_, n) => shift(day, n)));
	return weeks;
}

function Mark({ kind }: { kind?: EventKind }) {
	return (
		<span className={cn("shrink-0", kind?.ink)} title={kind?.label}>
			{kind?.mark}
			<span className="sr-only">{kind?.label}. </span>
		</span>
	);
}

/** A month as a grid. On a phone a day shows marks, and the list follows it. */
export function MonthView({
	month,
	today,
	onMonth,
	actions,
	max = 3,
	...shown
}: Shown & {
	month: string;
	today: string;
	onMonth: (month: string) => void;
	// Controls beside the name of the month.
	actions?: ReactNode;
	// More events on a day than this stand behind a button.
	max?: number;
}) {
	const { events, kinds, link } = shown;
	const title = words(`${month}-01`, { month: "long", year: "numeric" });
	const of = (day: string) => events.filter((event) => event.day === day);
	const chip = (event: CalendarEvent) =>
		link(
			event,
			<span className="flex min-w-0 items-center gap-1 px-1 py-0.5 text-xs hover:bg-muted">
				<Mark kind={kinds[event.kind]} />
				{event.time && (
					<span className="shrink-0 tabular-nums text-muted-foreground">
						{event.time}
					</span>
				)}
				<span className="truncate" title={event.title}>
					{event.title}
				</span>
			</span>,
		);
	return (
		<div className="@container space-y-3">
			<div className="flex flex-wrap items-center gap-1">
				<h2 className="mr-auto text-lg font-semibold" aria-live="polite">
					{title}
				</h2>
				{actions}
				<button
					type="button"
					className="min-h-9 border px-3 text-sm disabled:opacity-50"
					disabled={month === today.slice(0, 7)}
					onClick={() => onMonth(today.slice(0, 7))}
				>
					Today
				</button>
				<button
					type="button"
					className="icon-button"
					aria-label="Previous month"
					title="Previous month"
					onClick={() => onMonth(monthFrom(month, -1))}
				>
					<IconChevronLeft size={18} aria-hidden />
				</button>
				<button
					type="button"
					className="icon-button"
					aria-label="Next month"
					title="Next month"
					onClick={() => onMonth(monthFrom(month, 1))}
				>
					<IconChevronRight size={18} aria-hidden />
				</button>
			</div>
			<table className="w-full table-fixed border-collapse text-sm">
				<caption className="sr-only">{title}</caption>
				<thead>
					<tr>
						{weekdays.map((name) => (
							<th
								key={name}
								scope="col"
								className="px-1.5 py-1 text-left text-xs font-semibold text-muted-foreground"
							>
								{name}
							</th>
						))}
					</tr>
				</thead>
				<tbody>
					{weeksOf(month).map((week) => (
						<tr key={week[0]}>
							{week.map((day) => {
								const rows = of(day);
								const over = rows.length > max ? rows.slice(max - 1) : [];
								return (
									<td
										key={day}
										className={cn(
											"h-12 border p-0.5 align-top @2xl:h-24",
											!day.startsWith(month) &&
												"bg-muted/40 text-muted-foreground",
										)}
									>
										<time
											dateTime={day}
											aria-current={day === today ? "date" : undefined}
											className={cn(
												"inline-grid h-6 min-w-6 place-items-center px-1 text-xs tabular-nums",
												day === today &&
													"bg-primary font-semibold text-primary-foreground",
											)}
										>
											<span className="sr-only">
												{words(day, { month: "long" })}{" "}
											</span>
											{Number(day.slice(8))}
										</time>
										<span
											aria-hidden
											className="flex flex-wrap gap-0.5 px-1 @2xl:hidden"
										>
											{rows.map((event) => (
												<span
													key={event.key}
													className={kinds[event.kind]?.ink}
												>
													{kinds[event.kind]?.mark}
												</span>
											))}
										</span>
										<ul className="hidden @2xl:block">
											{rows.slice(0, rows.length - over.length).map((event) => (
												<li key={event.key}>{chip(event)}</li>
											))}
											{over.length > 0 && (
												<li>
													<Popover>
														<PopoverTrigger className="w-full px-1 py-0.5 text-left text-xs font-medium hover:bg-muted">
															{over.length} more
														</PopoverTrigger>
														<PopoverContent className="w-72">
															<PopoverTitle className="mb-1 font-semibold">
																{words(day, { dateStyle: "full" })}
															</PopoverTitle>
															<ul>
																{rows.map((event) => (
																	<li key={event.key}>{chip(event)}</li>
																))}
															</ul>
														</PopoverContent>
													</Popover>
												</li>
											)}
										</ul>
									</td>
								);
							})}
						</tr>
					))}
				</tbody>
			</table>
			<div className="@2xl:hidden">
				<AgendaView
					{...shown}
					events={events.filter((event) => event.day.startsWith(month))}
					today={today}
					empty="Nothing this month."
				/>
			</div>
		</div>
	);
}

/** Day by day, in order. Days without an event are not in it. */
export function AgendaView({
	events,
	kinds,
	link,
	today,
	empty,
}: Shown & { today: string; empty: string }) {
	const days = [...new Set(events.map((event) => event.day))].sort();
	if (!days.length)
		return <p className="py-2 text-sm text-muted-foreground">{empty}</p>;
	return (
		<ol className="divide-y">
			{days.map((day) => (
				<li key={day} className="flex gap-4 py-2 text-sm">
					<time
						dateTime={day}
						title={words(day, { dateStyle: "full" })}
						className={cn(
							"w-16 shrink-0 pt-0.5 tabular-nums",
							day === today
								? "font-semibold text-primary-ink"
								: "text-muted-foreground",
						)}
					>
						{day === today
							? "Today"
							: words(day, {
									month: "short",
									day: "numeric",
									year:
										day.slice(0, 4) === today.slice(0, 4)
											? undefined
											: "2-digit",
								})}
					</time>
					<ul className="min-w-0 flex-1">
						{events
							.filter((event) => event.day === day)
							.map((event) => (
								<li key={event.key}>
									{link(
										event,
										<span className="flex min-w-0 items-baseline gap-2 py-0.5 hover:bg-muted/60">
											<span className="self-center">
												<Mark kind={kinds[event.kind]} />
											</span>
											<span className="min-w-0 flex-1 break-words">
												{event.title}
												{event.note && (
													<span className="block text-xs text-muted-foreground">
														{event.note}
													</span>
												)}
											</span>
											{event.time && (
												<span className="shrink-0 text-xs tabular-nums text-muted-foreground">
													{event.time}
												</span>
											)}
										</span>,
									)}
								</li>
							))}
					</ul>
				</li>
			))}
		</ol>
	);
}
