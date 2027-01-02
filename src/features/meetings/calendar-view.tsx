import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { AgendaView, MonthView } from "#/components/ui/event-calendar";
import { dateKinds, dateLink } from "./dates";
import { readDates } from "./events.functions";

const tab =
	"grid min-h-9 place-items-center border px-3 text-sm aria-[current]:bg-accent aria-[current]:font-semibold";
/**
 * Meetings, deadlines, due dates and ends of terms, by month or as a list of the
 * next three months. The address keeps the month and the view.
 */
export function CalendarView({
	scope,
	month: asked,
	list,
	onMonth,
}: {
	scope: string;
	month?: string;
	list: boolean;
	onMonth: (month: string) => void;
}) {
	const query = useQuery({
		queryKey: ["events", "dates", scope, asked, list],
		queryFn: () => readDates({ data: { month: asked, months: list ? 3 : 1 } }),
		placeholderData: keepPreviousData,
		gcTime: 0,
	});
	const { data } = query;
	if (query.isError) return <p role="alert">Calendar unavailable.</p>;
	if (!data) return <p role="status">Loading the calendar…</p>;
	const views = (
		<nav aria-label="View of the calendar" className="flex">
			{[false, true].map((one) => (
				<Link
					key={String(one)}
					to="/app/meetings"
					search={{ view: "calendar", list: one || undefined, month: asked }}
					// Otherwise the month counts as current inside the agenda too.
					activeOptions={{ exact: true }}
					className={`${tab} ${one ? "-ml-px" : ""}`}
				>
					{one ? "Agenda" : "Month"}
				</Link>
			))}
		</nav>
	);
	const used = [...new Set(data.rows.map((row) => row.kind))];
	return (
		<div className="space-y-3" aria-busy={query.isFetching}>
			{list ? (
				<div className="max-w-3xl space-y-2">
					<div className="flex justify-end">{views}</div>
					<AgendaView
						events={data.rows}
						kinds={dateKinds}
						link={dateLink}
						today={data.today}
						empty="Nothing in the next three months."
					/>
				</div>
			) : (
				<MonthView
					events={data.rows}
					kinds={dateKinds}
					link={dateLink}
					today={data.today}
					month={data.month}
					onMonth={onMonth}
					actions={views}
				/>
			)}
			{used.length > 1 && (
				<ul
					aria-hidden
					className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground"
				>
					{used.map((kind) => (
						<li key={kind} className="flex items-center gap-1">
							<span className={dateKinds[kind].ink}>
								{dateKinds[kind].mark}
							</span>
							{dateKinds[kind].label}
						</li>
					))}
				</ul>
			)}
		</div>
	);
}
