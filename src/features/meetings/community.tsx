import { useQuery } from "@tanstack/react-query";
import { fileOf } from "#/features/references/names";
import { RecordDetails, Reference } from "#/features/references/reference";
import { Body, button, heading, panel } from "../site/published";
import { PublishedResults } from "../voting/results";
import { dashboard } from "./events.functions";

type Data = Awaited<ReturnType<typeof dashboard>>;
export function ResidentUpdates({ scope }: { scope: string }) {
	const query = useQuery({
		queryKey: ["community", scope],
		queryFn: () => dashboard(),
		gcTime: 0,
		refetchInterval: 60000,
	});
	return query.data ? (
		<Community data={query.data} />
	) : query.isError ? (
		<p role="alert">Updates unavailable</p>
	) : null;
}
type Notice = Data["notices"][number];
export function Notices({ notices }: { notices: Notice[] }) {
	return notices.map((row) => (
		<article
			key={row.id}
			className={panel + (row.urgent ? " border-l-4 border-l-warning" : "")}
		>
			<p className="text-xs font-medium uppercase tracking-wider">
				{row.pinned && "Pinned · "}
				{row.urgent && "Urgent · "}
				{row.kind === "official" ? "Official notice" : "News"} · Until{" "}
				{new Date(row.expiresAt).toLocaleString("en-US")}
			</p>
			<h2 className={heading}>{row.title}</h2>
			<Body text={row.body} />
		</article>
	));
}
/** Meetings of the calendar, a line each that opens. */
export function Calendar({
	events,
	records = [],
}: {
	events: Data["events"];
	// Those that the page also has as records. Their address opens the record.
	records?: string[];
}) {
	return events.map((row) => (
		<Meeting key={row.id} row={row} recorded={records.includes(row.id)} />
	));
}
function Community({ data }: { data: Data }) {
	const earlier = data.events.filter((row) => row.past);
	return (
		<>
			<Notices notices={data.notices} />
			{data.events.length > 0 && (
				<section className={panel}>
					<h2 className={heading}>Meeting calendar</h2>
					<Calendar events={data.events.filter((row) => !row.past)} />
					{earlier.length > 0 && (
						<details className="border-t pt-3">
							<summary className="cursor-pointer font-medium">
								Earlier meetings · {earlier.length}
							</summary>
							<div className="mt-3 space-y-3">
								<Calendar events={earlier} />
							</div>
						</details>
					)}
				</section>
			)}
		</>
	);
}
function Meeting({
	row,
	recorded,
}: {
	row: Data["events"][number];
	recorded: boolean;
}) {
	const date = (d: Date) =>
		new Date(d).toLocaleString("en-US", {
			timeZone: row.zone,
			timeZoneName: "short",
		});
	return (
		<RecordDetails
			id={recorded ? undefined : row.id}
			className="space-y-3 border-t pt-3"
		>
			<summary className="cursor-pointer font-medium">
				{date(row.startsAt)} · {row.title} {row.minutes && "· Approved minutes"}
			</summary>
			<p>
				{row.kind} · Ends {date(row.endsAt)} · {row.location}
			</p>
			{row.remoteUrl && (
				<a className="underline" href={row.remoteUrl} rel="noreferrer">
					Join remotely
				</a>
			)}
			<h3 className="font-semibold">Agenda</h3>
			<Body text={row.agenda} />
			{row.fileHref && (
				<a className="underline" href={row.fileHref}>
					{row.fileName}
				</a>
			)}
			{row.minutes && (
				<>
					<h3 className="font-semibold">Approved minutes</h3>
					<Body text={row.minutes} />
					{row.decisions.map((r) => (
						<p key={r.title + r.rationale}>
							<strong>
								{r.title} · {r.decision}
							</strong>{" "}
							{r.rationale}
						</p>
					))}
				</>
			)}
			{row.results.length > 0 && (
				<>
					<h3 className="font-semibold">Votes</h3>
					<PublishedResults results={row.results} />
				</>
			)}
			<div className="flex flex-wrap items-center gap-2">
				{(["ics", "pdf"] as const).map((format) => (
					<a
						key={format}
						href={fileOf("meeting", row.id, { format })}
						className={button}
					>
						{format === "ics" ? "Add to calendar" : "Packet PDF"}
					</a>
				))}
				<Reference id={row.id} />
			</div>
		</RecordDetails>
	);
}
