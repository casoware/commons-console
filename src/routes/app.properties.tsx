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
import { DeliveryList, Household } from "#/features/properties/delivery";
import {
	type Action,
	button,
	Editor,
	field,
	link,
	primary,
	type Register,
	type Relationship,
	relationshipLabel,
} from "#/features/properties/editor";
import { Preferences, Problems } from "#/features/properties/preferences";
import { readRegister } from "#/features/properties/register.functions";
import { Transfer } from "#/features/properties/transfer-view";

export const Route = createFileRoute("/app/properties")({
	validateSearch: z.object({
		person: z.uuid().optional(),
		property: z.uuid().optional(),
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
function Properties() {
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
	const active = (row: Relationship) =>
		row.startsOn <= asOf && (!row.endsOn || row.endsOn > asOf);
	const current = data.relationships.filter(active);
	const term = search.toLowerCase().trim();
	const matches = (...values: (string | null | undefined)[]) =>
		values.some((v) => v?.toLowerCase().includes(term));
	const lots = data.lots.filter((row) =>
		matches(row.lotId, row.streetAddress, row.section, row.mailingAddress),
	);
	const parties = data.parties.filter((row) =>
		matches(row.name, row.mailingAddress, row.email, row.phone),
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
		<label className="inline-flex items-center gap-2 text-sm font-medium">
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
									Lot {property.lotId} · {property.streetAddress}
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
								{displayDate(row.startsOn)} ·{" "}
								{row.endsOn ? `Ends ${displayDate(row.endsOn)}` : "Open-ended"}
							</p>
						</div>
						{!row.endsOn && lot?.canEdit && (
							<button
								type="button"
								className={button}
								onClick={() =>
									setEditor({ action: "endRelationship", relationship: row })
								}
							>
								End relationship
							</button>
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
										? "Search lot, address or section"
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
														<strong>Lot {row.lotId}</strong>
														{row.section ? ` · ${row.section}` : ""}
														<span className="block text-muted-foreground">
															{row.streetAddress}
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
													{current
														.filter((r) => r.personId === row.id)
														.map(
															(r) =>
																`Lot ${data.lots.find((l) => l.id === r.propertyId)?.lotId} · ${r.role}`,
														)
														.join(", ") || "No active relationships"}
												</span>
											</button>
										))}
								{!(showingLots ? lots : parties).length && (
									<p className="p-6 text-center text-sm text-muted-foreground">
										{term ? "No matching records." : "No records yet."}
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
										{lot ? `Lot ${lot.lotId}` : party?.name}
										{lot && (
											<button
												type="button"
												aria-label="Copy lot ID"
												className="ml-1 p-2"
												onClick={() =>
													navigator.clipboard.writeText(lot.lotId).then(
														() => toast.success("Copied"),
														() => toast.error("Copy failed"),
													)
												}
											>
												<IconCopy size={16} aria-hidden />
											</button>
										)}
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
										<p>{lot.streetAddress}</p>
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
											"Not recorded"}
									</p>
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
								{relevant.some((row) => !active(row)) && (
									<details className="my-3">
										<summary className="cursor-pointer text-sm font-medium">
											Past and future relationships
										</summary>
										{relationships(relevant.filter((row) => !active(row)))}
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
							{lot && <PropertyMoney id={lot.id} key={`money-${lot.id}`} />}
							{party && data.manageAll && (
								<>
									<Preferences profile={party} data={data} staff />
									<Problems profile={party} data={data} />
								</>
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
