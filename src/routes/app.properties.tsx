import {
	IconArrowLeft,
	IconCopy,
	IconDownload,
	IconPlus,
} from "@tabler/icons-react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { useState } from "react";
import { toast } from "sonner";
import { z } from "zod";
import { PropertyMoney } from "#/features/billing/property-money";
import { Correspondence } from "#/features/correspondence/panel";
import { MattersAbout } from "#/features/matters/view";
import { HomeTitle } from "#/features/ownership/home-title";
import { finder, homeNames, shortAddress } from "#/features/properties/address";
import { DeliveryList, Household } from "#/features/properties/delivery";
import {
	type Action,
	activeOn,
	button,
	Editor,
	field,
	link,
	primary,
	type Register,
	type Relationship,
	relationshipLabel,
	relationshipRole,
} from "#/features/properties/editor";
import { oneDay } from "#/features/properties/interval";
import { Merge } from "#/features/properties/merge-view";
import { Preferences, Problems } from "#/features/properties/preferences";
import { readRegister } from "#/features/properties/register.functions";
import { Transfer } from "#/features/properties/transfer-view";

export const Route = createFileRoute("/app/properties")({
	validateSearch: z.object({
		person: z.uuid().optional(),
		property: z.uuid().optional(),
		// Another record of that person, to merge.
		merge: z.uuid().optional(),
	}),
	component: Properties,
});
type Selection = { tab: "Properties" | "People" | "Delivery"; id?: string };
const panel = "rounded-xl border bg-card p-4";
const heading = "text-lg font-semibold tracking-tight";
function occupancy(links: Relationship[]) {
	if (links.some((row) => row.role === "vacancy")) return "Vacant";
	if (
		links.some(
			(row) =>
				row.residence === "resident" ||
				row.role === "tenant" ||
				row.role === "occupant",
		)
	)
		return "Occupied";
	return "Unknown";
}
function displayDate(value: string) {
	return new Date(`${value}T12:00:00Z`).toLocaleDateString("en-US", {
		month: "short",
		year: "numeric",
		day: "numeric",
		timeZone: "UTC",
	});
}
// A link to another record on this page starts over with that record.
function Properties() {
	const { person, property, merge } = Route.useSearch();
	return <Records key={[person, property, merge].join()} />;
}
function Records() {
	const { user, access } = Route.useRouteContext();
	const initial = Route.useSearch();
	const [selection, select] = useState<Selection>(
		initial.person
			? { tab: "People", id: initial.person }
			: { tab: "Properties", id: initial.property },
	);
	const propertyId = selection.tab === "Properties" ? selection.id : undefined;
	const query = useQuery({
		queryKey: ["property-register", user.id, access.officeId, propertyId],
		queryFn: () => readRegister({ data: { propertyId } }),
		gcTime: 0,
		retry: false,
	});
	const [date, setDate] = useState<string>();
	const [search, setSearch] = useState("");
	if (query.isError)
		return (
			<div role="alert" className={panel}>
				Property records unavailable.{" "}
				<button type="button" className={link} onClick={() => query.refetch()}>
					Try again
				</button>
			</div>
		);
	if (!query.data) return <p role="status">Loading property records…</p>;
	return (
		<RegisterPage
			data={query.data}
			selected={selection}
			select={select}
			search={search}
			setSearch={setSearch}
			asOf={date ?? query.data.today}
			setDate={setDate}
		/>
	);
}
function RegisterPage({
	data,
	selected,
	select,
	asOf,
	setDate,
	search,
	setSearch,
}: {
	data: Register;
	selected: Selection;
	select: (value: Selection) => void;
	asOf: string;
	setDate: (value: string) => void;
	search: string;
	setSearch: (value: string) => void;
}) {
	const client = useQueryClient();
	const initial = Route.useSearch();
	const [editor, setEditor] = useState<{
		action: Action;
		relationship?: Relationship;
	}>();
	const showingLots = selected.tab === "Properties";
	const lot = showingLots
		? data.lots.find((item) => item.id === selected.id)
		: undefined;
	const party = !showingLots
		? data.parties.find((item) => item.id === selected.id)
		: undefined;
	const relevant = data.relationships.filter((row) =>
		lot
			? row.propertyId === lot.id
			: row.personId === party?.id || row.representsId === party?.id,
	);
	const active = (row: Relationship) => activeOn(row, asOf);
	const formerOwner = (row: Relationship) =>
		row.role === "owner" && !!row.endsOn && row.endsOn <= asOf;
	const homes = homeNames(
		data.lots.map((row) => ({
			id: row.id,
			street: row.streetAddress,
			lot: row.lotId,
		})),
		{ lots: true },
	);
	const standing = (id: string) => {
		const links = data.relationships.filter((row) => row.personId === id);
		const now = links.filter(active);
		return (now.length ? now : links.filter(formerOwner))
			.map(
				(row) =>
					`${now.length ? relationshipRole(row) : "Former owner"} · ${homes.get(row.propertyId)}`,
			)
			.join(", ");
	};
	const current = data.relationships.filter(active);
	const matches = finder(search);
	const others = relevant.filter(
		(row) => !active(row) && !(lot && formerOwner(row)),
	);
	const lots = data.lots.filter((row) =>
		matches(row.streetAddress, row.lotId, row.section, row.mailingAddress),
	);
	const parties = data.parties.filter((row) =>
		matches(
			row.name,
			row.mailingAddress,
			row.homeAddress,
			row.email,
			row.phone,
		),
	);
	const open = (tab: Selection["tab"], id?: string) => {
		if (tab !== selected.tab) setSearch("");
		select({ tab, id });
	};
	const name = (id: string | null) =>
		data.parties.find((person) => person.id === id)?.name;
	const edit = (action: Action, text: string) => (
		<button
			type="button"
			className={button}
			onClick={() => setEditor({ action })}
		>
			{text}
		</button>
	);
	const dateControl = (
		<label className="inline-flex items-center gap-2 whitespace-nowrap text-sm font-medium">
			As of
			<input
				className={field}
				type="date"
				value={asOf}
				onBlur={() => {
					if (!asOf) setDate(data.today);
				}}
				onChange={(event) => setDate(event.target.value)}
			/>
		</label>
	);
	const relationships = (rows: Relationship[]) => (
		<ul className="divide-y">
			{rows.map((row) => {
				const property = data.lots.find((item) => item.id === row.propertyId);
				return (
					<li
						key={row.id}
						className="flex flex-wrap items-center justify-between gap-2 py-3 text-sm"
					>
						<div>
							{party && property && (
								<button
									className={link}
									type="button"
									onClick={() => open("Properties", property.id)}
								>
									{homes.get(property.id)}
								</button>
							)}
							{lot && row.personId ? (
								<button
									className={link}
									type="button"
									onClick={() => open("People", row.personId ?? undefined)}
								>
									{relationshipLabel(row, data)}
								</button>
							) : (
								<p>{relationshipLabel(row, data)}</p>
							)}
							<p className="mt-1 text-muted-foreground">
								{row.startsOn && oneDay(row)
									? `${displayDate(row.startsOn)} · Held for one day`
									: `${row.startsOn ? displayDate(row.startsOn) : "Start date not recorded"} · ${
											row.endsOn
												? `${row.endsOn <= asOf ? "Ended" : "Ends"} ${displayDate(row.endsOn)}`
												: row.expectedEnd
													? `${row.due ? "Past its expected end," : "Expected to end"} ${displayDate(row.expectedEnd)}`
													: "Open-ended"
										}`}
							</p>
							{row.due && (
								<p className="mt-1 font-medium">
									Access continues. End the relationship or set a new expected
									end.
								</p>
							)}
						</div>
						{!row.endsOn && lot?.canEdit && (
							<div className="flex flex-wrap gap-2">
								{row.role !== "vacancy" && (
									<button
										type="button"
										className={button}
										onClick={() =>
											setEditor({ action: "expectEnd", relationship: row })
										}
									>
										Expected end
									</button>
								)}
								<button
									type="button"
									className={button}
									onClick={() =>
										setEditor({ action: "endRelationship", relationship: row })
									}
								>
									End relationship
								</button>
							</div>
						)}
					</li>
				);
			})}
		</ul>
	);
	return (
		<section className="min-w-0 space-y-5 [overflow-wrap:anywhere]">
			{!selected.id ? (
				<>
					<div className="flex flex-wrap items-center justify-between gap-3">
						<h1 className="text-3xl font-semibold tracking-tight">
							{selected.tab}
						</h1>
						{data.manageAll && selected.tab !== "Delivery" && (
							<button
								type="button"
								className={primary}
								onClick={() =>
									setEditor({
										action: showingLots ? "addProperty" : "addPerson",
									})
								}
							>
								<IconPlus size={17} aria-hidden />
								{showingLots ? "New property" : "New person or entity"}
							</button>
						)}
					</div>
					<div className="flex flex-wrap items-center justify-between gap-3">
						<div className="inline-flex gap-1 rounded-lg border bg-card p-1">
							{(data.manageAll
								? (["Properties", "People", "Delivery"] as const)
								: (["Properties", "People"] as const)
							).map((tab) => (
								<button
									type="button"
									key={tab}
									className="rounded-md px-3 py-2 text-sm font-medium aria-pressed:bg-primary aria-pressed:text-primary-foreground"
									aria-pressed={selected.tab === tab}
									onClick={() => open(tab)}
								>
									{tab}
								</button>
							))}
						</div>
						{selected.tab !== "Delivery" && dateControl}
					</div>
					{selected.tab === "Delivery" ? (
						<DeliveryList
							data={data}
							openLot={(id) => open("Properties", id)}
							openPerson={(id) => open("People", id)}
						/>
					) : (
						<>
							<input
								className={field}
								type="search"
								aria-label={`Search ${selected.tab}`}
								placeholder={
									showingLots
										? "Search address, section or lot ID"
										: "Search name, address, phone or email"
								}
								value={search}
								onChange={(e) => setSearch(e.target.value)}
							/>
							<div className="divide-y rounded-xl border bg-card">
								{showingLots
									? lots.map((row) => {
											const links = current.filter(
												(item) => item.propertyId === row.id,
											);
											const owners = links
												.filter((item) => item.role === "owner")
												.map((item) => name(item.personId));
											return (
												<button
													key={row.id}
													type="button"
													className="grid w-full gap-2 p-4 text-left text-sm hover:bg-muted sm:grid-cols-[1.4fr_1fr_auto]"
													onClick={() => open("Properties", row.id)}
												>
													<span>
														<strong>{shortAddress(row.streetAddress)}</strong>
														<span className="block text-muted-foreground">
															{[row.section, `Lot ${row.lotId}`]
																.filter(Boolean)
																.join(" · ")}
														</span>
													</span>
													<span>
														{owners.join(", ") || "No owner recorded"}
													</span>
													<span className="capitalize text-muted-foreground sm:text-right">
														{row.status} · {occupancy(links)}
													</span>
												</button>
											);
										})
									: parties.map((row) => (
											<button
												key={row.id}
												type="button"
												className="grid w-full gap-2 p-4 text-left text-sm hover:bg-muted sm:grid-cols-3"
												onClick={() => open("People", row.id)}
											>
												<span>
													<strong>{row.name}</strong>
													<span className="block capitalize text-muted-foreground">
														{row.kind}
													</span>
												</span>
												<span>
													{row.email}
													<span className="block">{row.phone}</span>
												</span>
												<span>
													{standing(row.id) || "No active relationships"}
												</span>
											</button>
										))}
								{!(showingLots ? lots : parties).length && (
									<p className="p-6 text-center text-sm text-muted-foreground">
										{search.trim() ? "No matching records." : "No records yet."}
									</p>
								)}
							</div>
						</>
					)}
				</>
			) : (
				<>
					<button
						type="button"
						className={link}
						onClick={() => open(selected.tab)}
					>
						<IconArrowLeft className="inline" size={17} aria-hidden /> All{" "}
						{selected.tab.toLowerCase()}
					</button>
					{!(lot || party) ? (
						<p role="alert">Record unavailable.</p>
					) : (
						<>
							<div className="flex flex-wrap items-start justify-between gap-3">
								<div>
									<h1 className="text-2xl font-semibold tracking-tight">
										{lot ? shortAddress(lot.streetAddress) : party?.name}
									</h1>
									<p className="capitalize text-muted-foreground">
										{lot
											? [lot.status, lot.section].filter(Boolean).join(" · ")
											: party?.kind}
									</p>
								</div>
								{lot?.canEdit && edit("editProperty", "Edit property")}
								{party &&
									data.manageAll &&
									edit("editContact", "Edit contact details")}
							</div>
							{lot ? (
								<Correspondence kind="property" id={lot.id} />
							) : party ? (
								<Correspondence kind="person" id={party.id} />
							) : null}
							<div className={`${panel} grid gap-4 text-sm sm:grid-cols-2`}>
								{lot ? (
									<div>
										<strong>Street address</strong>
										<p className="whitespace-pre-line">{lot.streetAddress}</p>
										<p className="mt-2 flex flex-wrap items-center gap-x-2 text-muted-foreground">
											Lot ID · {lot.lotId}
											<button
												type="button"
												aria-label="Copy lot ID"
												className="p-2"
												onClick={() =>
													navigator.clipboard.writeText(lot.lotId).then(
														() => toast.success("Copied"),
														() => toast.error("Copy failed"),
													)
												}
											>
												<IconCopy size={16} aria-hidden />
											</button>
											{lot.canEdit && (
												<button
													type="button"
													className={link}
													onClick={() => setEditor({ action: "correctLot" })}
												>
													Correct lot ID
												</button>
											)}
										</p>
									</div>
								) : (
									<div>
										<strong>Contact</strong>
										<p>{party?.email || "No email recorded"}</p>
										<p>{party?.phone || "No phone recorded"}</p>
									</div>
								)}
								<div>
									<strong>Mailing address</strong>
									<p className="whitespace-pre-wrap">
										{lot?.mailingAddress ||
											party?.mailingAddress ||
											party?.homeAddress ||
											(lot ? "Same as street address" : "Not recorded")}
									</p>
									{party?.homeAddress && (
										<p className="text-muted-foreground">Home address</p>
									)}
								</div>
							</div>
							<div className={panel}>
								<div className="flex flex-wrap items-center justify-between gap-2">
									<h2 className={heading}>Relationships</h2>
									{dateControl}
								</div>
								{lot && (
									<p className="my-2 text-sm">
										Occupancy · {occupancy(relevant.filter(active))}
									</p>
								)}
								{relevant.some(active) ? (
									relationships(relevant.filter(active))
								) : (
									<p className="py-3 text-sm text-muted-foreground">
										No active relationships on this date.
									</p>
								)}
								{lot && relevant.some(formerOwner) && (
									<section className="mt-3 border-t pt-3">
										<h3 className="text-sm font-semibold">Ownership history</h3>
										{relationships(relevant.filter(formerOwner))}
									</section>
								)}
								{others.length > 0 && (
									<details className="my-3">
										<summary className="cursor-pointer text-sm font-medium">
											{lot
												? "Other past and future relationships"
												: "Past and future relationships"}
										</summary>
										{relationships(others)}
									</details>
								)}
								{lot?.canEdit && (
									<div className="mt-3 flex flex-wrap gap-2">
										{edit("addRelationship", "Record relationship or vacancy")}
										{data.manageAll &&
											edit("addPerson", "New person or entity")}
									</div>
								)}
							</div>
							{lot && (
								<HomeTitle
									key={`title-${lot.id}`}
									id={lot.id}
									panel={panel}
									heading={heading}
								/>
							)}
							{lot && (
								<MattersAbout
									key={`matters-${lot.id}`}
									kind="property"
									id={lot.id}
									panel={panel}
									heading={heading}
								/>
							)}
							{lot && <PropertyMoney id={lot.id} key={`money-${lot.id}`} />}
							{party && data.manageAll && (
								<>
									<Preferences profile={party} data={data} staff />
									<Problems profile={party} data={data} />
								</>
							)}
							{party && data.canMerge && (
								<Merge
									key={`merge-${party.id}`}
									party={party}
									parties={data.parties}
									initial={party.id === initial.person ? initial.merge : ""}
									panel={panel}
									heading={heading}
									done={() =>
										client.invalidateQueries({
											queryKey: ["property-register"],
										})
									}
								/>
							)}
							{lot?.canTransfer && lot.status === "active" && (
								<Transfer id={lot.id} key={lot.id} />
							)}
							{lot && <Household data={data} lot={lot} />}
							{lot && (
								<div className={panel}>
									<div className="flex flex-wrap items-center justify-between gap-3">
										<h2 className={heading}>Correspondence and evidence</h2>
										{lot.canEdit && edit("addRecord", "Add record")}
									</div>
									<ul className="divide-y">
										{data.history.map((record) => {
											const row = relevant.find(
												(r) => r.id === record.relationshipId,
											);
											return (
												<li key={record.id} className="space-y-1 py-3 text-sm">
													<p className="text-muted-foreground">
														<span className="capitalize">{record.kind}</span> ·{" "}
														{displayDate(record.occurredOn)}
														{row && ` · ${relationshipLabel(row, data)}`}
													</p>
													<p className="whitespace-pre-wrap">
														{record.summary}
													</p>
													{record.documentVersionId && (
														<a
															href={`/api/documents?version=${record.documentVersionId}`}
															className={link}
															download
														>
															<IconDownload
																size={16}
																className="inline"
																aria-hidden
															/>{" "}
															{record.documentName} · v{record.version}
														</a>
													)}
												</li>
											);
										})}
									</ul>
									{!data.history.length && (
										<p className="mt-3 text-sm text-muted-foreground">
											No records available.
										</p>
									)}
								</div>
							)}
						</>
					)}
				</>
			)}
			{editor && (
				<Editor
					{...editor}
					data={data}
					lot={lot}
					party={party}
					asOf={asOf}
					close={() => setEditor(undefined)}
					done={async (id) => {
						setEditor(undefined);
						await client.invalidateQueries({ queryKey: ["property-register"] });
						if (editor.action === "addProperty") open("Properties", id);
						if (editor.action === "addPerson" && !lot) open("People", id);
					}}
				/>
			)}
		</section>
	);
}
