import {
	IconArrowLeft,
	IconCopy,
	IconDownload,
	IconPlus,
} from "@tabler/icons-react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { z } from "zod";
import { Filter, PageHeader, Section, useOrigin } from "#/components/section";
import { SplitView } from "#/components/split-view";
import { PropertyMoney } from "#/features/billing/property-money";
import { Correspondence } from "#/features/correspondence/panel";
import { HomeClosings, RecordClosing } from "#/features/forms/closings";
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
import {
	formerText,
	type Showing,
	showing,
	shows,
	standing,
} from "#/features/properties/people";
import { Preferences, Problems } from "#/features/properties/preferences";
import { readRegister } from "#/features/properties/register.functions";
import { Transfer } from "#/features/properties/transfer-view";
import { addressOf } from "#/features/references/kinds";
import { fileOf, nameOf } from "#/features/references/names";
import { pageIn, useOpenRecord } from "#/features/references/record";
import { Reference } from "#/features/references/reference";

const views = ["properties", "people", "delivery"] as const;
export const Route = createFileRoute("/app/properties")({
	staticData: { section: true },
	validateSearch: z.object({
		view: z.enum(views).optional().catch(undefined),
	}),
	component: Properties,
});
type Selection = { tab: "properties" | "people" | "delivery"; id?: string };
const panel = "surface";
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
function Properties() {
	const { user, access } = Route.useRouteContext();
	const record = useOpenRecord();
	const tab = pageIn(views, Route.useSearch().view, record) ?? "properties";
	const id = record?.id;
	const navigate = useNavigate();
	const propertyId = tab === "properties" ? id : undefined;
	const query = useQuery({
		queryKey: ["property-register", user.id, access.officeId, propertyId],
		queryFn: () => readRegister({ data: { propertyId } }),
		// The list stays while another record loads.
		placeholderData: (previous) => previous,
		gcTime: 0,
		retry: false,
	});
	const [date, setDate] = useState<string>();
	const [search, setSearch] = useState("");
	// biome-ignore lint/correctness/useExhaustiveDependencies: the words searched one list
	useEffect(() => setSearch(""), [tab]);
	const [who, setWho] = useState<Showing>("current");
	const { data } = query;
	return (
		<Section
			at={tab}
			counts={
				data && {
					properties: data.lots.length,
					people: data.parties.filter((row) =>
						shows(who, standing(data, row.id, date ?? data.today)),
					).length,
				}
			}
			countLabel="listed"
			flush={!!id && !!data}
			without={data && (data.manageAll ? [] : ["delivery"])}
		>
			{query.isError ? (
				<div role="alert" className={panel}>
					Property records unavailable.{" "}
					<button
						type="button"
						className={link}
						onClick={() => query.refetch()}
					>
						Try again
					</button>
				</div>
			) : !data ? (
				<p role="status">Loading property records…</p>
			) : (
				<RegisterPage
					data={data}
					loading={query.isPlaceholderData}
					selected={{ tab, id }}
					select={(next) =>
						void navigate(
							addressOf(nameOf(next.id) ?? "") ?? {
								to: "/app/properties",
								search: { view: next.tab },
							},
						)
					}
					search={search}
					setSearch={setSearch}
					who={who}
					setWho={setWho}
					asOf={date ?? data.today}
					setDate={setDate}
				/>
			)}
		</Section>
	);
}
function RegisterPage({
	data,
	loading,
	selected,
	select,
	asOf,
	setDate,
	search,
	setSearch,
	who,
	setWho,
}: {
	data: Register;
	// What is open is not read yet. The list is.
	loading: boolean;
	selected: Selection;
	select: (value: Selection) => void;
	asOf: string;
	setDate: (value: string) => void;
	search: string;
	setSearch: (value: string) => void;
	who: Showing;
	setWho: (value: Showing) => void;
}) {
	const client = useQueryClient();
	// Another record of that person, to merge.
	const other = useOrigin();
	const [editor, setEditor] = useState<{
		action: Action;
		relationship?: Relationship;
	}>();
	const showingLots = selected.tab === "properties";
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
	const people = new Map(
		data.parties.map((row) => [row.id, standing(data, row.id, asOf)]),
	);
	const standingText = (id: string) => {
		const { now, past = [] } = people.get(id) ?? {};
		return now
			? now
					.map(
						(row) => `${relationshipRole(row)} · ${homes.get(row.propertyId)}`,
					)
					.join(", ")
			: past
					.map((row) => formerText(row, homes.get(row.propertyId)))
					.join(", ") || "No home recorded";
	};
	const former = !!party && shows("former", standing(data, party.id, asOf));
	const current = data.relationships.filter(active);
	const matches = finder(search);
	const others = relevant.filter(
		(row) => !active(row) && !(lot && formerOwner(row)),
	);
	const lots = data.lots.filter((row) =>
		matches(row.streetAddress, row.lotId, row.section, row.mailingAddress),
	);
	const found = data.parties.filter((row) =>
		matches(
			row.name,
			row.mailingAddress,
			row.homeAddress,
			row.email,
			row.phone,
		),
	);
	const among = (choice: Showing) =>
		found.filter((row) => {
			const at = people.get(row.id);
			return !!at && shows(choice, at);
		});
	const parties = among(who);
	const open = (tab: Selection["tab"], id?: string) => select({ tab, id });
	// biome-ignore lint/correctness/useExhaustiveDependencies: the form was about the record that was open
	useEffect(() => setEditor(undefined), [selected.id]);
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
									onClick={() => open("properties", property.id)}
								>
									{homes.get(property.id)}
								</button>
							)}
							{lot && row.personId ? (
								<button
									className={link}
									type="button"
									onClick={() => open("people", row.personId ?? undefined)}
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
	const searchBox = (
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
	);
	const whoFilter = (
		<Filter
			label="Show"
			value={who}
			onChange={setWho}
			choices={(Object.keys(showing) as Showing[]).map((id) => ({
				id,
				label: showing[id],
				count: among(id).length,
			}))}
		/>
	);
	const line =
		"grid w-full gap-2 p-3 text-left text-sm hover:bg-muted aria-[current]:bg-muted";
	// Beside an open record the list is narrow.
	const records = (wide: boolean) => (
		<div className="divide-y border-y">
			{showingLots
				? lots.map((row) => {
						const links = current.filter((item) => item.propertyId === row.id);
						const owners = links
							.filter((item) => item.role === "owner")
							.map((item) => name(item.personId));
						return (
							<button
								key={row.id}
								type="button"
								aria-current={row.id === selected.id ? "true" : undefined}
								className={`${line} ${wide ? "sm:grid-cols-[1.4fr_1fr_auto]" : ""}`}
								onClick={() => open("properties", row.id)}
							>
								<span>
									<strong>{shortAddress(row.streetAddress)}</strong>
									<span className="block text-muted-foreground">
										{[row.section, `Lot ${row.lotId}`]
											.filter(Boolean)
											.join(" · ")}
									</span>
								</span>
								<span>{owners.join(", ") || "No owner recorded"}</span>
								<span
									className={`capitalize text-muted-foreground ${wide ? "sm:text-right" : ""}`}
								>
									{row.status} · {occupancy(links)}
								</span>
							</button>
						);
					})
				: parties.map((row) => (
						<button
							key={row.id}
							type="button"
							aria-current={row.id === selected.id ? "true" : undefined}
							className={`${line} ${wide ? "sm:grid-cols-3" : ""}`}
							onClick={() => open("people", row.id)}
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
							<span
								className={
									people.get(row.id)?.now ? "" : "text-muted-foreground"
								}
							>
								{standingText(row.id)}
							</span>
						</button>
					))}
			{!(showingLots ? lots : parties).length && (
				<p className="p-6 text-center text-sm text-muted-foreground">
					{search.trim() ? "No matching records." : "No records yet."}
				</p>
			)}
			{!showingLots && !!search.trim() && parties.length < found.length && (
				<p className="p-3 text-sm">
					{found.length - parties.length} more outside “{showing[who]}”.{" "}
					<button
						type="button"
						className={link}
						onClick={() => setWho("everyone")}
					>
						Show everyone
					</button>
				</p>
			)}
		</div>
	);
	return (
		<section className="min-w-0 [overflow-wrap:anywhere]">
			{selected.id ? (
				<SplitView
					open
					list={
						<div className="space-y-3 p-3">
							{searchBox}
							{!showingLots && whoFilter}
							{records(false)}
						</div>
					}
				>
					<div className="space-y-5 px-4 py-5 md:px-6">
						<button
							type="button"
							className={`${link} @3xl:hidden`}
							onClick={() => open(selected.tab)}
						>
							<IconArrowLeft className="inline" size={17} aria-hidden /> All{" "}
							{selected.tab.toLowerCase()}
						</button>
						{loading ? (
							<p role="status">Loading the record…</p>
						) : !(lot || party) ? (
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
										<Reference id={(lot ?? party)?.id ?? ""} />
										{former && (
											<p className="mt-1 font-medium">
												{standingText(party.id)}. A historical record: no
												invitation, mail or delivery.
											</p>
										)}
									</div>
									{lot && (
										<div className="flex flex-wrap gap-2">
											{lot.status === "active" && (
												<RecordClosing
													home={{
														id: lot.id,
														name: shortAddress(lot.streetAddress),
													}}
												/>
											)}
											{lot.canEdit && edit("editProperty", "Edit property")}
										</div>
									)}
									{party &&
										data.manageAll &&
										edit("editContact", "Edit contact details")}
								</div>
								{lot && (
									<HomeClosings
										key={`closing-${lot.id}`}
										id={lot.id}
										panel={panel}
										heading={heading}
									/>
								)}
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
											<h3 className="text-sm font-semibold">
												Ownership history
											</h3>
											{relationships(relevant.filter(formerOwner))}
										</section>
									)}
									{others.length > 0 && (
										<details className="my-3" open={former}>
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
											{edit(
												"addRelationship",
												"Record relationship or vacancy",
											)}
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
										<Preferences
											profile={party}
											data={data}
											staff
											former={former}
										/>
										{!former && <Problems profile={party} data={data} />}
									</>
								)}
								{party && data.canMerge && (
									<Merge
										key={`merge-${party.id}`}
										party={party}
										parties={data.parties}
										initial={other}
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
													<li
														key={record.id}
														className="space-y-1 py-3 text-sm"
													>
														<p className="text-muted-foreground">
															<span className="capitalize">{record.kind}</span>{" "}
															· {displayDate(record.occurredOn)}
															{row && ` · ${relationshipLabel(row, data)}`}
														</p>
														<p className="whitespace-pre-wrap">
															{record.summary}
														</p>
														{record.documentVersionId && (
															<a
																href={fileOf(
																	"documents",
																	record.documentVersionId,
																)}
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
					</div>
				</SplitView>
			) : (
				<div className="space-y-5">
					<PageHeader>
						{showingLots && <RecordClosing />}
						{/* The homes of an association are fixed. Only the superuser adds one. */}
						{(showingLots
							? data.canRegister
							: data.manageAll && selected.tab === "people") && (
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
					</PageHeader>
					{selected.tab === "delivery" ? (
						<DeliveryList
							data={data}
							openLot={(id) => open("properties", id)}
							openPerson={(id) => open("people", id)}
						/>
					) : (
						<>
							<div className="flex flex-wrap items-center gap-3">
								<div className="min-w-0 flex-1 basis-64">{searchBox}</div>
								{!showingLots && whoFilter}
								{dateControl}
							</div>
							{records(true)}
						</>
					)}
				</div>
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
						if (editor.action === "addProperty") open("properties", id);
						if (editor.action === "addPerson" && !lot) open("people", id);
					}}
				/>
			)}
		</section>
	);
}
