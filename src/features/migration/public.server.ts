import { randomUUID } from "node:crypto";
import { and, asc, eq, isNull, sql } from "drizzle-orm";
import {
	assessments,
	association,
	documents,
	documentVersions,
	entityFilings,
	entityRecord,
	instrumentLinks,
	instruments,
	ownershipNames,
	parcels,
	properties,
	titleSources,
	titleTransfers,
} from "#/db/schema";
import { formatAmount } from "../accounting/journal";
import { fingerprint } from "../billing/context.server";
import { libraryVersion } from "../documents/publications.server";
import {
	changes,
	combine,
	find,
	type Source,
	type SourceFacts,
	suggestKind,
	type Transfer,
} from "../ownership/chain";
import {
	displayDay,
	type InstrumentKind,
	instrumentKinds,
	isPaper,
	lotKey,
	parcelKey,
	referenceKey,
	type TransferKind,
	transferKinds,
} from "../ownership/model";
import {
	isLender,
	judge,
	listed,
	nameKey,
	parties,
	sameName,
	union,
} from "../ownership/names";
import { readTitles } from "../ownership/titles.server";
import { shortAddress } from "../properties/address";
import { type Batch, type Context, empty } from "./batch.server";
import {
	bareStreet,
	choose,
	columnsOf,
	groupBy,
	key,
	normalize,
	readCents,
	readDate,
	readField,
	streetKey,
} from "./cells";
import { author, check, widest } from "./files.server";
import type { Outcome } from "./history-model";
import type { PublicColumn, PublicPlan, RowChoice } from "./public-model";

const maxName = 200;
function table(c: Context, plan: PublicPlan) {
	const sheet = c.data[plan.sheet]?.data;
	check(
		sheet?.[plan.header] &&
			Object.values(plan.mapping).every((from) =>
				columnsOf(from).every((i) => i < widest(sheet)),
			),
		"Check the header and selected columns.",
	);
	const choices = new Map((plan.rows ?? []).map((r) => [r.row, r]));
	const lines = sheet.slice(plan.header + 1).flatMap((cells, i) => {
		if (!cells.some((x) => x.trim())) return [];
		const row = i + plan.header + 2;
		const issues: string[] = [];
		const choice = choices.get(row);
		const read = (field: PublicColumn) =>
			normalize(readField(cells, plan.mapping[field]));
		return [
			{
				row,
				issues,
				notes: [] as string[],
				skip: choice && "skip" in choice ? choice.skip : undefined,
				choice:
					choice && !("skip" in choice)
						? (choice as Exclude<RowChoice, { skip: string }>)
						: undefined,
				read,
				text: (field: PublicColumn, max = 500) => {
					const text = read(field);
					if (text.length > max) issues.push("A value is too long");
					return text.slice(0, max);
				},
				date: (field: PublicColumn, label: string) => {
					const text = read(field);
					if (!text) return null;
					const { value, problem } = readDate(text, plan.dates);
					if (!value) issues.push(problem ?? `Check the ${label} "${text}"`);
					else if (value > c.today)
						issues.push(`The ${label} is in the future`);
					return value;
				},
				money: (field: PublicColumn) => {
					const text = read(field);
					if (!text) return null;
					const { value, problem } = readCents(text);
					if (value === null || value < 0n)
						issues.push(problem ?? `Check the amount "${text}"`);
					return value === null ? null : Number(value);
				},
				flag: (field: "ordinary" | "newHome") => {
					const text = read(field);
					if (!text) return null;
					const value = choose(field, text);
					if (!value) issues.push(`Choose yes or no for "${text}"`);
					return value === "yes";
				},
				names: (...fields: PublicColumn[]) =>
					union(
						[],
						fields.flatMap((f) => parties(read(f), !!plan.surnameFirst)),
					),
			},
		];
	});
	check(lines.length, "No data rows.");
	check(
		[...choices.keys()].every((row) => lines.some((l) => l.row === row)),
		"A decision names a row this file does not have.",
	);
	return lines;
}
type Line = ReturnType<typeof table>[number];

type Place = { id: string; lot: string; street: string };
const everyHome = ({ tx, allowed }: Context): Promise<Place[]> =>
	tx
		.select({
			id: properties.id,
			lot: properties.lotId,
			street: properties.streetAddress,
		})
		.from(properties)
		.where(allowed)
		.orderBy(asc(properties.id));
// Finds the home of a row: by its parcel number, else its address, else the lot
// of the recorded map.
async function places({ tx, allowed }: Context, homes: Place[]) {
	const known = await tx
		.select()
		.from(parcels)
		.where(allowed)
		.orderBy(asc(parcels.key));
	const byId = new Map(homes.map((h) => [h.id, h]));
	const byParcel = new Map(known.map((p) => [p.key, p]));
	const byStreet = groupBy(homes, (h) => streetKey(h.street));
	const byName = groupBy(homes, (h) => bareStreet(h.street).bare);
	const byLot = groupBy(
		known.filter((p) => p.lot && p.propertyId),
		(p) => lotKey(p.lot ?? ""),
	);
	const byId2 = groupBy(homes, (h) => lotKey(h.lot));
	const name = (id: string) => shortAddress(byId.get(id)?.street ?? "");
	function locate(line: Line) {
		const number = line.text("parcel", 80);
		const street = line.text("street");
		const lot = line.text("lot", 80);
		const parcel = number ? byParcel.get(parcelKey(number)) : undefined;
		const place = { number, street, lot, parcel };
		const { choice } = line;
		if (choice?.home) {
			if (!byId.has(choice.home)) line.issues.push("Choose the home again");
			return { ...place, home: choice.home, common: false };
		}
		if (choice?.common) return { ...place, home: null, common: true };
		if (parcel?.common) return { ...place, home: null, common: true };
		let here = street ? (byStreet.get(streetKey(street)) ?? []) : [];
		if (street && !here.length && !parcel) {
			const { bare, ending } = bareStreet(street);
			const near = byName.get(bare) ?? [];
			if (near.length === 1)
				line.notes.push(
					`Only the end of the street differs from ${shortAddress(near[0].street)}. Check the home`,
				);
			// Without an ending the file cannot mean another street.
			if (!ending) here = near;
		}
		if (here.length > 1 && lot)
			here = here.filter((h) => lotKey(h.lot) === lotKey(lot));
		const home = parcel?.propertyId ?? (here.length === 1 ? here[0].id : null);
		if (parcel?.propertyId && here.length && !here.some((h) => h.id === home))
			line.issues.push(
				`The parcel number belongs to ${name(parcel.propertyId)}, the address to ${shortAddress(here[0].street)}. Choose the home`,
			);
		if (!home && here.length > 1)
			line.issues.push("Several homes share this address. Choose the home");
		if (home || street || number || !lot)
			return { ...place, home, common: false };
		const mapped = [
			...new Set((byLot.get(lotKey(lot)) ?? []).map((p) => p.propertyId)),
		];
		const same = mapped.length
			? mapped
			: (byId2.get(lotKey(lot)) ?? []).map((h) => h.id);
		if (same.length === 1)
			line.notes.push(
				mapped.length
					? "Matched by the lot on the recorded map"
					: "Matched by lot ID only. Check the home",
			);
		return {
			...place,
			home: same.length === 1 ? same[0] : null,
			common: false,
		};
	}
	return { known, name, locate };
}
type Places = Awaited<ReturnType<typeof places>>;

function report(
	lines: Line[],
	outcomes: Map<number, Partial<Outcome>>,
	totals: Batch["totals"],
): { rows: Outcome[]; blockers: string[] } {
	const rows = lines.map(
		(line): Outcome => ({
			row: line.row,
			label: [line.read("street"), line.read("parcel")]
				.filter(Boolean)
				.join(" · "),
			outcome: line.skip === undefined ? "" : `Left out · ${line.skip}`,
			notes: line.notes,
			issues: line.skip === undefined ? [...new Set(line.issues)] : [],
			...outcomes.get(line.row),
		}),
	);
	const left = rows.filter((r) => r.outcome.startsWith("Left out")).length;
	totals.skipped = left;
	totals.rows = lines.length - left;
	const blockers = rows.flatMap((r) =>
		r.issues.map((issue) => `Row ${r.row}: ${issue}`),
	);
	const { known = 0 } = totals.counts;
	if (!totals.rows) blockers.push("Every row is left out.");
	else if (known === totals.rows && !blockers.length)
		blockers.push("Every row is already recorded. There is nothing to add.");
	return { rows, blockers };
}
// What ties a row to others in the file, so that a choice can hold for all.
function alike(place: ReturnType<Places["locate"]>, reference?: string | null) {
	const found: NonNullable<Outcome["ask"]>["like"] = [];
	if (place.number)
		found.push({ what: "parcel", key: parcelKey(place.number) });
	else if (place.street)
		found.push({ what: "address", key: streetKey(place.street) });
	if (reference) found.push({ what: "deed", key: referenceKey(reference) });
	return found;
}
const counter = (totals: Batch["totals"]) => (what: string) => {
	totals.counts[what] = (totals.counts[what] ?? 0) + 1;
};
// A row of a longer list that is about nobody here.
const stranger = (plan: PublicPlan, line: Line) => {
	if (plan.strangers !== "skip" || line.choice) return false;
	line.issues.length = 0;
	return true;
};
const lost = "No home matches. Choose the home or leave the row out";

// New parcel numbers, for the rolls and for deeds that carry one.
function parcelBook(c: Context, known: Places) {
	const added = new Map<
		string,
		{
			id: string;
			number: string;
			home: string | null;
			lot: string;
			label: string;
		}
	>();
	const lots = new Map<string, string>();
	function need(
		place: ReturnType<Places["locate"]>,
		line: Line,
	): string | undefined {
		if (!place.number) return;
		const at = parcelKey(place.number);
		const earlier = added.get(at);
		if (earlier) {
			if (earlier.home !== place.home)
				line.issues.push(
					"Another row gives this parcel number to another home",
				);
			return earlier.id;
		}
		if (place.parcel) {
			if (place.parcel.propertyId !== place.home)
				line.issues.push(
					place.parcel.propertyId
						? `This parcel number belongs to ${known.name(place.parcel.propertyId)}`
						: "This parcel is association land",
				);
			if (!place.parcel.lot && place.lot) lots.set(place.parcel.id, place.lot);
			return place.parcel.id;
		}
		const other = known.known.filter(
			(p) => place.home && p.propertyId === place.home,
		);
		if (other.length)
			line.notes.push(
				`Adds a parcel. The home already has ${other.map((p) => p.number).join(", ")}`,
			);
		const id = randomUUID();
		added.set(at, {
			id,
			number: place.number,
			home: place.home,
			lot: place.lot,
			label: place.home ? "" : place.street,
		});
		return id;
	}
	async function write(runId: string) {
		const { tx, a, created, allowed } = c;
		if (added.size)
			await tx.insert(parcels).values(
				[...added].map(([at, p]) => ({
					...author(a),
					id: p.id,
					number: p.number,
					key: at,
					propertyId: p.home,
					common: !p.home,
					lot: p.lot || null,
					label: p.label || null,
					runId,
				})),
			);
		for (const [id, lot] of lots)
			await tx
				.update(parcels)
				.set({ lot })
				.where(
					sql`${allowed} and ${eq(parcels.id, id)} and ${isNull(parcels.lot)}`,
				);
		if (added.size) created.parcels = added.size;
		if (lots.size) created.lots = [...lots.keys()];
	}
	return { need, write, added, lots };
}

async function roll(c: Context, plan: PublicPlan): Promise<Batch> {
	const { tx, a, allowed, created, options } = c;
	const lines = table(c, plan);
	const known = await places(c, await everyHome(c));
	const book = parcelBook(c, known);
	const earlier = groupBy(
		await tx
			.select()
			.from(assessments)
			.where(allowed)
			.orderBy(asc(assessments.createdAt), asc(assessments.row)),
		(r) => `${r.parcelId} ${r.year}`,
	);
	const [self] = await tx
		.select({ name: association.displayName, legal: association.legalName })
		.from(association)
		.where(allowed);
	const [filed] = await tx
		.select({ name: entityRecord.legalName })
		.from(entityRecord)
		.where(allowed);
	const ours = [self?.name, self?.legal, filed?.name].flatMap((name) =>
		name ? [name] : [],
	);
	const ownerOf = (line: Line) => line.names("taxOwner", "taxOwner2");
	// Names the operator marks here as the association hold for every row.
	const marked = lines.flatMap((line) =>
		line.skip === undefined && line.choice?.alias
			? ownerOf(line).slice(0, 1)
			: [],
	);
	const answers = await tx
		.select({
			home: ownershipNames.propertyId,
			name: ownershipNames.name,
			other: ownershipNames.other,
			same: ownershipNames.same,
		})
		.from(ownershipNames)
		.where(and(allowed, isNull(ownershipNames.propertyId)))
		.orderBy(asc(ownershipNames.key));
	const compare = judge([
		...answers,
		...marked.map((other) => ({
			home: null,
			name: ours[0] ?? other,
			other,
			same: true,
		})),
	]);
	const isOurs = (name: string) => listed(name, ours, compare);
	const aliases = new Map(
		marked
			.filter((name) => ours[0] && !listed(name, ours, judge(answers)))
			.map((other) => [
				[nameKey(ours[0]), nameKey(other)].sort().join(" | "),
				other,
			]),
	);
	const totals = empty();
	const count = counter(totals);
	const outcomes = new Map<number, Partial<Outcome>>();
	// The newest roll before a year, to say what the next one changes.
	const rolls: Map<
		string,
		{ year: number; owners: string[]; cents: number | null }[]
	> = groupBy(
		[...earlier.values()].flatMap((list) => list.slice(-1)),
		(r) => r.parcelId,
	);
	const prior = (parcelId: string | undefined, year: number) =>
		(parcelId ? (rolls.get(parcelId) ?? []) : [])
			.filter((r) => r.year < year)
			.sort((x, y) => x.year - y.year)
			.at(-1);
	const seen = new Set<string>();
	const homes = new Set<string>();
	const rows: (typeof assessments.$inferInsert)[] = [];
	// Oldest first, so that each year of one file is compared with the year before.
	const inYears = [...lines].sort(
		(x, y) => Number(x.read("year")) - Number(y.read("year")),
	);
	for (const line of inYears) {
		if (line.skip !== undefined) continue;
		const place = known.locate(line);
		const owners = ownerOf(line);
		const year = Number(line.read("year"));
		if (!Number.isInteger(year) || year < 1800 || year > 2200)
			line.issues.push(`Check the roll year "${line.read("year")}"`);
		const cents = line.money("assessed");
		const mailing = line.text("taxMailing") || null;
		const type = line.text("class", 120) || null;
		if (!place.number) line.issues.push("No parcel number");
		if (!owners.length) line.issues.push("No owner of record");
		if (!place.home && !place.common && owners[0] && isOurs(owners[0])) {
			place.common = true;
			line.notes.push("Owned by the association");
		}
		const label = [
			place.home ? known.name(place.home) : place.street,
			place.number,
			year || "",
		]
			.filter(Boolean)
			.join(" · ");
		const ask = {
			home: place.home,
			common: place.common,
			kind: null,
			same: [],
			like: alike(place),
			owner: owners[0] && !isOurs(owners[0]) ? owners[0] : undefined,
		};
		if (!place.home && !place.common) {
			if (stranger(plan, line)) {
				outcomes.set(line.row, {
					label,
					ask,
					outcome: "Left out · No home matches",
				});
				continue;
			}
			line.issues.push(
				"No home matches. Choose the home, mark association land or leave the row out",
			);
			outcomes.set(line.row, { label, ask });
			continue;
		}
		const parcelId = book.need(place, line);
		const at = `${parcelKey(place.number)} ${year}`;
		if (seen.has(at)) line.issues.push("This parcel and year are repeated");
		seen.add(at);
		if (place.home) homes.add(place.home);
		const before =
			(parcelId && earlier.get(`${parcelId} ${year}`)?.at(-1)) || null;
		const differs = before
			? [
					before.owners.map(key).join() !== owners.map(key).join() && "owner",
					key(before.mailing ?? "") !== key(mailing ?? "") &&
						"tax bill address",
					key(before.class ?? "") !== key(type ?? "") && "class",
					before.cents !== cents && "assessed value",
				].filter(Boolean)
			: [];
		if (before && !differs.length) {
			count("known");
			outcomes.set(line.row, { label, ask, outcome: "Already recorded" });
			continue;
		}
		const last = before ? undefined : prior(parcelId, year);
		if (
			last &&
			!(
				last.owners.length === owners.length &&
				owners.every((name) => listed(name, last.owners, compare))
			)
		) {
			count("sold");
			line.notes.push(
				`The ${last.year} roll named ${last.owners.join(", ")} as owner`,
			);
		}
		if (parcelId && Number.isInteger(year))
			rolls.set(parcelId, [
				...(rolls.get(parcelId) ?? []).filter((r) => r.year !== year),
				{ year, owners, cents },
			]);
		if (last && last.cents !== cents)
			line.notes.push(
				`Assessed value was ${last.cents === null ? "not given" : formatAmount(BigInt(last.cents))} in ${last.year}`,
			);
		count(before ? "changed" : "assessment");
		outcomes.set(line.row, {
			label,
			ask,
			outcome: before
				? `Changes the ${year} roll: ${differs.join(", ")}`
				: `${place.common ? "Association land" : owners.join(", ")} · ${type ?? "No class"}`,
		});
		if (parcelId)
			rows.push({
				...author(a),
				runId: "",
				sourceId: options.sourceId,
				row: line.row,
				parcelId,
				year,
				owners,
				mailing,
				class: type,
				cents,
			});
	}
	if (book.added.size) totals.counts.parcel = book.added.size;
	if (aliases.size) totals.counts.alias = aliases.size;
	totals.lots = homes.size;
	const { rows: reported, blockers } = report(lines, outcomes, totals);
	return {
		totals,
		rows: reported,
		blockers,
		financial: false,
		signature: fingerprint({
			reported,
			names: answers.map((n) => [n.name, n.other, n.same]),
			parcels: known.known.map((p) => [p.key, p.propertyId, p.lot]),
			earlier: [...earlier].map(([at, list]) => [at, list.at(-1)?.id]),
		}),
		write: async (runId) => {
			await book.write(runId);
			if (rows.length)
				await tx.insert(assessments).values(
					rows.map((r) => ({
						...r,
						runId,
						createdAt: sql`clock_timestamp()`,
					})),
				);
			created.assessments = rows.length;
			if (aliases.size)
				await tx.insert(ownershipNames).values(
					[...aliases].map(([at, other]) => ({
						...author(a),
						propertyId: null,
						name: ours[0],
						other,
						key: at,
						same: true,
						runId,
					})),
				);
		},
	};
}

async function deeds(c: Context, plan: PublicPlan): Promise<Batch> {
	const { tx, a, created, options } = c;
	const { basis } = plan;
	check(basis, "Say whether this is an index of deeds or a list of sales.");
	const lines = table(c, plan);
	const homes = await readTitles(tx, () => c.allowed);
	const known = await places(c, homes);
	const book = parcelBook(c, known);
	type Known = {
		id: string;
		row: number | null;
		merged: Transfer;
		sources: Source[];
		kind: TransferKind | null;
	};
	const chains = new Map<string, Known[]>(
		homes.map((home) => [
			home.id,
			home.transfers.map(({ sources, revision: _revision, ...merged }) => ({
				id: merged.id,
				row: null,
				merged,
				sources: sources.map((s, i) => ({ ...s, order: i })),
				kind: null,
			})),
		]),
	);
	// Names as people answered about them at each home.
	const judges = new Map(homes.map((h) => [h.id, judge(h.names)]));
	const totals = empty();
	const count = counter(totals);
	const outcomes = new Map<number, Partial<Outcome>>();
	const touched = new Set<string>();
	const added: { id: string; home: string }[] = [];
	const rows: (typeof titleSources.$inferInsert)[] = [];
	const describe = (t: Known) =>
		[
			t.row ? `Row ${t.row}` : "On record",
			displayDay(t.merged.day),
			t.merged.instrument ?? t.merged.book,
			t.merged.grantees.join(", "),
		]
			.filter(Boolean)
			.join(" · ");
	for (const line of lines) {
		if (line.skip !== undefined) continue;
		const place = known.locate(line);
		const grantors = line.names("grantor", "grantor2");
		const grantees = line.names("grantee", "grantee2");
		const recordedOn = line.date("recorded", "recording date");
		const deedOn = line.date("deedDate", "deed date");
		const closedOn = line.date("closed", "closing date");
		const contractOn = line.date("contract", "contract date");
		const cents = line.money("price");
		const words = line.text("memo", 1000);
		const mapped = line.read("transferKind");
		const given = mapped
			? ((choose("transferKind", mapped) as TransferKind | null) ??
				(isPaper(mapped) ? "none" : null))
			: null;
		const ordinary = line.flag("ordinary");
		const guess = suggestKind({
			grantors,
			grantees,
			cents,
			ordinary,
			memo: `${words} ${mapped}`,
		});
		// An index without document types lists a mortgage as if the bank bought
		// the home. Only a person can tell.
		const lender =
			!line.choice?.kind &&
			!given &&
			ordinary !== true &&
			grantees.length > 0 &&
			grantees.every(isLender);
		const facts: SourceFacts = {
			basis,
			recordedOn,
			deedOn,
			closedOn,
			contractOn,
			cents,
			instrument: line.text("instrument", 80) || null,
			book: line.text("book", 80) || null,
			grantors,
			grantees,
			mailing: line.text("buyerMailing") || null,
			kind: line.choice?.kind ?? given ?? (lender ? "none" : guess),
			// The file's own mark for an ordinary sale says what the deed did.
			stated: !!given || (ordinary === true && guess === "sale"),
			chosen: !!line.choice?.kind,
			newHome: line.flag("newHome") ?? false,
			memo: words || null,
		};
		if ([...grantors, ...grantees].some((n) => n.length > maxName))
			line.issues.push("A name is too long");
		const label = [
			place.home ? known.name(place.home) : place.street || place.number,
			displayDay(closedOn ?? deedOn ?? recordedOn),
			grantees.join(", "),
		]
			.filter(Boolean)
			.join(" · ");
		const chain = place.home ? (chains.get(place.home) ?? []) : [];
		const ask = {
			home: place.home,
			common: false,
			kind: facts.kind,
			same: chain.map((t) => ({
				value: t.row ? String(t.row) : t.id,
				label: describe(t),
			})),
			like: alike(place, facts.instrument ?? facts.book),
		};
		if (facts.kind === "none" && !lender) {
			line.issues.length = 0;
			outcomes.set(line.row, {
				label,
				ask,
				outcome: `Left out · ${mapped || "Mortgage or other paper"}, not a transfer of the home`,
			});
			continue;
		}
		if (!place.home) {
			if (place.common || stranger(plan, line)) {
				line.issues.length = 0;
				outcomes.set(line.row, {
					label,
					ask,
					outcome: place.common
						? "Left out · Association land. Import its deed under Recorded documents"
						: "Left out · No home matches",
				});
				continue;
			}
			line.issues.push(lost);
			outcomes.set(line.row, { label, ask });
			continue;
		}
		if (!recordedOn && !deedOn && !closedOn && !line.issues.length)
			line.issues.push("No recording, deed or closing date");
		if (!grantees.length) line.issues.push("No buyer");
		if (lender)
			line.issues.push(
				`${grantees.join(", ")} may be a lender. Say what the deed did, or that it is not a transfer`,
			);
		if (line.issues.length) {
			outcomes.set(line.row, { label, ask });
			continue;
		}
		const { same } = line.choice ?? {};
		const named =
			same === undefined || same === "new"
				? undefined
				: chain.find((t) =>
						typeof same === "number" ? t.row === same : t.id === same,
					);
		if (same !== undefined && same !== "new" && !named)
			line.issues.push("Choose the transfer again");
		const { home } = place;
		const { same: exact, likely } = find(facts, chain, judges.get(home));
		if (same === undefined && !exact && likely.length)
			line.issues.push(
				`This may be a transfer already listed (${describe(likely[0])}), with another reference. Say whether it is the same`,
			);
		const target = same === "new" ? undefined : (named ?? exact);
		if (line.issues.length) {
			outcomes.set(line.row, { label, ask });
			continue;
		}
		touched.add(place.home);
		book.need(place, line);
		const source: Source = {
			...facts,
			run: "new",
			order: 1000000 + line.row,
			file: "",
		};
		const older = target?.sources.filter((s) => s.run !== "new") ?? [];
		const differs = target ? changes(facts, older) : null;
		const rekinded =
			!!target && facts.chosen && facts.kind !== target.merged.kind;
		if (target && differs && !differs.length && !rekinded) {
			count("known");
			outcomes.set(line.row, { label, ask, outcome: "Already recorded" });
			continue;
		}
		const list = [...(target?.sources ?? []), source];
		const id = target?.id ?? randomUUID();
		const next: Known = {
			id,
			row: target ? target.row : line.row,
			merged: combine(id, null, list, target?.merged.position ?? null),
			sources: list,
			kind: null,
		};
		if (target) chain[chain.indexOf(target)] = next;
		else {
			chain.push(next);
			added.push({ id, home: place.home });
		}
		chains.set(place.home, chain);
		count(!target ? "transfer" : differs || rekinded ? "changed" : "joined");
		outcomes.set(line.row, {
			label,
			ask,
			outcome: !target
				? `New transfer · ${transferKinds[facts.kind]}`
				: differs || rekinded
					? `Changes a known transfer: ${[...new Set([...(differs ?? []), ...(rekinded ? ["kind"] : [])])].join(", ")}`
					: target.row
						? `Same transfer as row ${target.row}`
						: `Adds this file to the transfer of ${displayDay(target.merged.day)}`,
		});
		rows.push({
			...author(a),
			...facts,
			runId: "",
			sourceId: options.sourceId,
			row: line.row,
			transferId: id,
		});
	}
	if (book.added.size) totals.counts.parcel = book.added.size;
	totals.lots = touched.size;
	const { rows: reported, blockers } = report(lines, outcomes, totals);
	return {
		totals,
		rows: reported,
		blockers,
		financial: false,
		signature: fingerprint({
			reported: reported.map(({ ask: _ask, ...r }) => r),
			facts: rows.map(({ transferId: _transferId, ...r }) => r),
			homes: homes.map((h) => [
				h.id,
				h.transfers.map((t) => [t.id, t.sources.length]),
			]),
			parcels: known.known.map((p) => [p.key, p.propertyId, p.lot]),
		}),
		write: async (runId) => {
			await book.write(runId);
			if (added.length)
				await tx.insert(titleTransfers).values(
					added.map(({ id, home }) => ({
						...author(a),
						id,
						propertyId: home,
						runId,
					})),
				);
			if (rows.length)
				await tx
					.insert(titleSources)
					.values(rows.map((r) => ({ ...r, runId })));
			created.transfers = added.length;
			// What the roster looks like beside the titles, now that they are in.
			const after = await readTitles(tx, () => c.allowed, [...touched]);
			const pending = after.filter((h) => h.pending).length;
			if (pending) totals.counts.pending = pending;
		},
	};
}

async function register(c: Context, plan: PublicPlan): Promise<Batch> {
	const { tx, a, allowed, created } = c;
	const lines = table(c, plan);
	const homes = await everyHome(c);
	const known = await places(c, homes);
	const existing = await tx
		.select()
		.from(instruments)
		.where(allowed)
		.orderBy(asc(instruments.createdAt), asc(instruments.id));
	const files = plan.mapping.file
		? groupBy(
				await tx
					.select({ id: documents.id, name: documentVersions.name })
					.from(documentVersions)
					.innerJoin(documents, eq(documents.id, documentVersions.documentId))
					.where(sql`${allowed} and ${libraryVersion(a)}`),
				(d) => key(d.name),
			)
		: new Map<string, { id: string; name: string }[]>();
	type Item = typeof instruments.$inferInsert & { id: string };
	const items: Item[] = [];
	// A reference finds its record in the register or earlier in the file.
	const references = new Map<string, Pick<Item, "id">>();
	const unnumbered = new Map<string, Pick<Item, "id">>();
	const twin = (r: {
		kind: string;
		recordedOn: string;
		grantors: string[];
		grantees: string[];
	}) =>
		JSON.stringify([
			r.kind,
			r.recordedOn,
			[...r.grantors, ...r.grantees].map(key).sort(),
		]);
	const index = (r: Item | (typeof existing)[number]) => {
		if (r.instrumentKey) references.set(r.instrumentKey, r);
		if (r.bookKey) references.set(r.bookKey, r);
		if (!r.instrumentKey && !r.bookKey) unnumbered.set(twin(r), r);
	};
	for (const r of existing) index(r);
	const totals = empty();
	const count = counter(totals);
	const outcomes = new Map<number, Partial<Outcome>>();
	const links = await tx
		.select({
			from: instrumentLinks.instrumentId,
			to: instrumentLinks.refersTo,
		})
		.from(instrumentLinks)
		.where(allowed);
	const linked = new Set(links.map((l) => `${l.from} ${l.to}`));
	const related: { id: string; to: string; line: Line }[] = [];
	const refer = (id: string, line: Line) => {
		const to = line.read("related");
		if (to) related.push({ id, to, line });
	};
	for (const line of lines) {
		if (line.skip !== undefined) continue;
		const place = known.locate(line);
		const word = line.read("documentKind");
		const kind = choose("documentKind", word) as InstrumentKind | "skip" | null;
		const label = [
			word,
			line.read("recorded"),
			line.read("instrument") || line.read("book"),
		]
			.filter(Boolean)
			.join(" · ");
		if (kind === "skip") {
			line.issues.length = 0;
			outcomes.set(line.row, {
				label,
				outcome: "Left out · Type marked to leave out",
			});
			continue;
		}
		const recordedOn = line.date("recorded", "recording date");
		if (!kind) line.issues.push(`Choose a document type for "${word}"`);
		if (!recordedOn && !line.issues.length)
			line.issues.push("No recording date");
		const instrument = line.text("instrument", 80) || null;
		const pages = line.text("book", 80) || null;
		const grantors = line.names("grantor");
		const grantees = line.names("grantee");
		const subject = line.text("subject", 200);
		const file = line.read("file");
		const images = file ? (files.get(key(file)) ?? []) : [];
		const image = new Set(images.map((i) => i.id));
		if (file && image.size !== 1)
			line.notes.push(
				image.size
					? `Several library documents are named "${file}"`
					: `"${file}" is not in the document library`,
			);
		const ask = {
			home: place.home,
			common: place.common,
			kind: null,
			same: [],
			like: alike(place, instrument ?? pages),
		};
		if (line.issues.length || !kind || !recordedOn) {
			outcomes.set(line.row, { label, ask });
			continue;
		}
		const item: Item = {
			...author(a),
			id: randomUUID(),
			kind,
			title: subject || instrumentKinds[kind],
			recordedOn,
			instrument,
			instrumentKey: instrument && referenceKey(instrument),
			book: pages,
			bookKey: pages && referenceKey(pages),
			grantors,
			grantees,
			propertyId: place.home,
			parcelId: place.common ? (place.parcel?.id ?? null) : null,
			documentId: image.size === 1 ? [...image][0] : null,
		};
		const before =
			references.get(item.instrumentKey ?? "") ??
			references.get(item.bookKey ?? "") ??
			(item.instrumentKey || item.bookKey
				? undefined
				: unnumbered.get(twin(item)));
		const same = items.find((i) => i.id === before?.id);
		const stored = existing.find((i) => i.id === before?.id);
		if (same) {
			// An index lists a document once for each name.
			same.grantors = union(same.grantors, grantors);
			same.grantees = union(same.grantees, grantees);
			same.propertyId ??= item.propertyId;
			same.documentId ??= item.documentId;
			refer(same.id, line);
			count("known");
			outcomes.set(line.row, {
				label,
				ask,
				outcome: "Another name on the same document",
			});
			continue;
		}
		if (stored) {
			const differs = [
				stored.kind !== kind && "type",
				stored.recordedOn !== recordedOn && "recording date",
				[...grantors, ...grantees].some(
					(n) =>
						![...stored.grantors, ...stored.grantees].some((o) =>
							sameName(n, o),
						),
				) && "names",
			].filter(Boolean);
			if (differs.length)
				line.notes.push(
					`The file differs: ${differs.join(", ")}. The register keeps its own`,
				);
			refer(stored.id, line);
			count("known");
			outcomes.set(line.row, { label, ask, outcome: "Already recorded" });
			continue;
		}
		items.push(item);
		index(item);
		count("instrument");
		refer(item.id, line);
		outcomes.set(line.row, {
			label,
			ask,
			outcome: [
				`Adds ${instrumentKinds[kind].toLowerCase()}`,
				place.home && known.name(place.home),
				item.documentId && "with its document",
			]
				.filter(Boolean)
				.join(" · "),
		});
	}
	const relations = related.flatMap(({ id, to, line }) => {
		const get = (text: string) => references.get(referenceKey(text));
		// One cell can name several documents. A book and page can hold a comma, so
		// the widest reading that the register knows counts.
		const read = (text: string, cuts: RegExp[]): string[] => {
			if (!text.trim() || get(text)) return [text];
			const [cut, ...rest] = cuts;
			return cut ? text.split(cut).flatMap((t) => read(t, rest)) : [text];
		};
		const names = read(to, [/[;|\n]/, /\s*(?:,|&|\band\b)\s*/i])
			.map((t) => t.trim())
			.filter((t) => /\d/.test(t));
		const missing = names.filter((name) => !get(name));
		if (missing.length || !names.length)
			line.notes.push(
				`The register has no document ${missing.join(", ") || to}`,
			);
		return names.flatMap((name) => {
			const target = get(name);
			if (!target || target.id === id || linked.has(`${id} ${target.id}`))
				return [];
			linked.add(`${id} ${target.id}`);
			if (existing.some((i) => i.id === id)) {
				// The row adds something after all.
				totals.counts.known = (totals.counts.known ?? 1) - 1;
				count("linked");
				outcomes.set(line.row, {
					...outcomes.get(line.row),
					outcome: "Already recorded. Adds what it refers to",
				});
			}
			return [{ id, to: target.id }];
		});
	});
	const { rows, blockers } = report(lines, outcomes, totals);
	return {
		totals,
		rows,
		blockers,
		financial: false,
		signature: fingerprint({
			rows,
			items: items.map(({ id: _id, ...i }) => i),
			existing: existing.map((i) => [i.id, i.revision]),
			links: links.map((l) => `${l.from} ${l.to}`).sort(),
			homes: homes.map((h) => h.id),
		}),
		write: async (runId) => {
			if (items.length)
				await tx
					.insert(instruments)
					.values(items.map((i) => ({ ...i, runId })));
			if (relations.length)
				await tx.insert(instrumentLinks).values(
					relations.map(({ id, to }) => ({
						instrumentId: id,
						refersTo: to,
						runId,
					})),
				);
			created.instruments = items.length;
		},
	};
}

async function filings(c: Context, plan: PublicPlan): Promise<Batch> {
	const { tx, a, allowed, created } = c;
	const lines = table(c, plan);
	const existing = await tx
		.select()
		.from(entityFilings)
		.where(allowed)
		.orderBy(asc(entityFilings.filedOn), asc(entityFilings.id));
	const identity = (r: {
		filedOn: string | null;
		kind: string;
		number?: string | null;
	}) => `${r.filedOn} ${r.number ? referenceKey(r.number) : key(r.kind)}`;
	const seen = new Map(existing.map((r) => [identity(r), r.address]));
	const totals = empty();
	const count = counter(totals);
	const outcomes = new Map<number, Partial<Outcome>>();
	const items: (typeof entityFilings.$inferInsert)[] = [];
	for (const line of lines) {
		if (line.skip !== undefined) continue;
		const filedOn = line.date("filed", "filing date");
		const kind = line.text("filingKind", 200);
		const number = line.text("number", 80) || null;
		const address = line.text("address") || null;
		const label = [displayDay(filedOn), kind, number]
			.filter(Boolean)
			.join(" · ");
		if (!filedOn && !line.issues.length) line.issues.push("No filing date");
		if (!kind) line.issues.push("No type of filing");
		if (!filedOn || line.issues.length) {
			outcomes.set(line.row, { label });
			continue;
		}
		const at = identity({ filedOn, kind, number });
		if (seen.has(at)) {
			if (address && key(seen.get(at) ?? "") !== key(address))
				line.notes.push(
					"The file gives another address. The register keeps its own",
				);
			count("known");
			outcomes.set(line.row, { label, outcome: "Already recorded" });
			continue;
		}
		seen.set(at, address);
		count("entityFiling");
		outcomes.set(line.row, { label, outcome: "New filing" });
		items.push({
			...author(a),
			filedOn,
			kind,
			number,
			address,
			memo: line.text("memo", 1000) || null,
		});
	}
	const { rows, blockers } = report(lines, outcomes, totals);
	return {
		totals,
		rows,
		blockers,
		financial: false,
		signature: fingerprint({
			rows,
			items,
			existing: existing.map((r) => r.id),
		}),
		write: async (runId) => {
			if (items.length)
				await tx
					.insert(entityFilings)
					.values(items.map((i) => ({ ...i, runId })));
			created.filings = items.length;
		},
	};
}

export async function publicRecords(c: Context): Promise<Batch> {
	const { plan } = c.options;
	switch (plan.type) {
		case "parcels":
			return roll(c, plan);
		case "transfers":
			return deeds(c, plan);
		case "instruments":
			return register(c, plan);
		case "filings":
			return filings(c, plan);
		default:
			throw new Error("Unexpected batch");
	}
}
