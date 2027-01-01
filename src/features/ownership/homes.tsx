import { Link } from "@tanstack/react-router";
import { useState } from "react";
import { SectionGroup, SectionLink, SectionMore } from "#/components/section";
import { button, input } from "../accounting/style";
import { finder } from "../properties/address";
import { displayDay, transferKinds } from "./model";
import type { readOwnership } from "./ownership.functions";
import { alertTag, card, dollars, small, tag } from "./view";

export type Ownership = Awaited<ReturnType<typeof readOwnership>>;
type Home = Ownership["homes"][number];
export const homeFilters = [
	"all",
	"unclear",
	"differs",
	"changed",
	"entity",
	"elsewhere",
	"silent",
] as const;
type Filter = (typeof homeFilters)[number];
const filters: Record<Filter, [string, (h: Home) => boolean]> = {
	all: ["All homes", () => true],
	unclear: ["Order of deeds unclear", (h) => h.state === "unclear"],
	differs: [
		"Roster differs",
		(h) => h.state === "differs" || h.state === "pending",
	],
	changed: ["Changed this year", (h) => h.changed],
	entity: ["Trust or company", (h) => h.entity],
	elsewhere: ["Mail goes elsewhere", (h) => h.elsewhere],
	silent: ["No contact on file", (h) => h.silent],
};
export function State({ home: h }: { home: Home }) {
	if (h.kept && h.state === "differs")
		return (
			<span className={tag} title={h.kept}>
				Kept as it is
			</span>
		);
	if (h.state === "pending")
		return <span className={alertTag}>Recorded transfer not applied</span>;
	if (h.state === "unclear")
		return (
			<span
				className={alertTag}
				title="Several deeds have one day, and nothing tells which came first"
			>
				Order of deeds unclear
			</span>
		);
	if (h.state === "differs")
		return <span className={alertTag}>Roster differs</span>;
	if (h.state === "ahead")
		return (
			<span
				className={tag}
				title="Every owner on the roster came after the newest deed on file"
			>
				Roster is newer
			</span>
		);
	if (h.asks)
		return (
			<span
				className={tag}
				title="Two names may be one person. Answer under Roster changes"
			>
				Check names
			</span>
		);
	return null;
}
const lastOf = (h: Home) =>
	h.last
		? [
				// Of two deeds in an unclear order, either can be the last.
				h.state === "unclear" ? "" : transferKinds[h.last.kind],
				displayDay(h.last.day),
				h.last.cents ? dollars(h.last.cents) : "",
			]
				.filter(Boolean)
				.join(" · ")
		: "";

export function Homes({ data, show }: { data: Ownership; show: Filter }) {
	const [term, setTerm] = useState("");
	const found = finder(term);
	const shown = data.homes.filter(
		(h) => filters[show][1](h) && found(h.street, ...h.owners, ...h.roster),
	);
	return (
		<div className="grid min-w-0 gap-4">
			<div className="flex min-w-0 flex-wrap items-end gap-2">
				<label className="min-w-0 grow">
					Search by address or name
					<input
						type="search"
						className={input}
						value={term}
						maxLength={120}
						onChange={(e) => setTerm(e.target.value)}
					/>
				</label>
				<a className={button} href="/api/ownership" download>
					Download CSV
				</a>
			</div>
			<SectionMore>
				<SectionGroup title="Show">
					{homeFilters.map((key) => (
						<SectionLink
							key={key}
							to="/app/ownership"
							search={{ tab: "homes", show: key }}
							current={show === key}
							count={data.homes.filter(filters[key][1]).length}
							countLabel="homes"
						>
							{filters[key][0]}
						</SectionLink>
					))}
				</SectionGroup>
			</SectionMore>
			<div className={`${card} lg:p-2`}>
				<table className="w-full text-sm [overflow-wrap:anywhere]">
					<thead className="hidden lg:table-header-group">
						<tr className="border-b text-left">
							<th className="whitespace-nowrap p-3">Home</th>
							<th className="min-w-36 p-3">Owners of record</th>
							<th className="whitespace-nowrap p-3">Since</th>
							<th className="p-3">Household since</th>
							<th className="whitespace-nowrap p-3">Last transfer</th>
							<th className="min-w-36 p-3">Owners on the roster</th>
						</tr>
					</thead>
					<tbody className="divide-y">
						{shown.map((h) => (
							<tr
								key={h.id}
								className="grid gap-1 py-3 align-top lg:table-row lg:p-0"
							>
								<td className="lg:whitespace-nowrap lg:p-3">
									<Link
										to="/app/properties"
										search={{ property: h.id }}
										className="font-medium underline"
									>
										{h.street}
									</Link>
								</td>
								<td className="lg:p-3">
									{h.owners.join(", ") || (
										<span className="text-muted-foreground">
											{h.state === "unclear" ? "Unclear" : "No public record"}
										</span>
									)}
									{h.source === "roll" && (
										<span className={`block ${small}`}>Assessment roll</span>
									)}
								</td>
								<td className="whitespace-nowrap lg:p-3">
									{h.since && (
										<span className={`${small} lg:hidden`}>Owner since </span>
									)}
									{displayDay(h.since)}
								</td>
								<td className="whitespace-nowrap lg:p-3">
									{h.since && h.householdSince !== h.since && (
										<span className={`${small} lg:hidden`}>
											Household since{" "}
										</span>
									)}
									<span
										className={
											h.householdSince === h.since ? "hidden lg:inline" : ""
										}
									>
										{h.since && !h.householdSince ? (
											<span title="The first deed on file already has this household">
												Not on file
											</span>
										) : (
											displayDay(h.householdSince)
										)}
									</span>
								</td>
								<td className="lg:p-3">{lastOf(h)}</td>
								<td className="lg:p-3">
									{(h.state !== "agrees" || h.asks) && (
										<span className={`${small} lg:hidden`}>On the roster </span>
									)}
									<span
										className={
											h.state === "agrees" && !h.asks
												? "hidden text-muted-foreground lg:inline"
												: ""
										}
									>
										{h.roster.join(", ") || "No owner"}
									</span>{" "}
									<State home={h} />
								</td>
							</tr>
						))}
					</tbody>
				</table>
				{!shown.length && <p>No home matches.</p>}
			</div>
			{data.years.length > 0 && (
				<section className={card}>
					<h2 className="font-semibold">Transfers by year</h2>
					<div className="overflow-x-auto">
						<table className="w-full text-right tabular-nums">
							<thead>
								<tr className="border-b">
									<th className="py-1 pr-3 text-left">Year</th>
									<th className="px-2 py-1">All</th>
									{Object.entries(transferKinds)
										.filter(([kind]) => kind !== "none")
										.map(([kind, label]) => (
											<th key={kind} className="px-2 py-1" title={label}>
												{
													{
														sale: "Sales",
														trust: "Trusts",
														family: "Family",
														correction: "Corrections",
														other: "Other",
													}[kind]
												}
											</th>
										))}
								</tr>
							</thead>
							<tbody>
								{data.years.map(({ year, kinds }) => (
									<tr key={year} className="border-b last:border-0">
										<th className="py-1 pr-3 text-left font-medium">{year}</th>
										<td className="px-2 py-1">
											{Object.values(kinds).reduce((a, b) => a + b, 0)}
										</td>
										{Object.entries(kinds).map(([kind, count]) => (
											<td key={kind} className="px-2 py-1">
												{count || ""}
											</td>
										))}
									</tr>
								))}
							</tbody>
						</table>
					</div>
				</section>
			)}
		</div>
	);
}
