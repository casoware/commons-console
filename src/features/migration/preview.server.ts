import { and, asc, desc, eq, getTableColumns, isNull, sql } from "drizzle-orm";
import { z } from "zod";
import {
	archiveRecords as archive,
	association,
	rosterDecisions as decisions,
	funds,
	ledgerAccounts,
	propertyRelationships as links,
	people,
	rosterPreviews as previews,
	properties,
	migrationRuns as runs,
	migrationSources as sources,
} from "#/db/schema";
import { type Actor, can } from "../access/access-sql.server";
import type { LedgerTransaction as Tx } from "../accounting/setup.server";
import { currentLink, today } from "../properties/access.server";
import { namedHomes, shortAddress, sortHomes } from "../properties/address";
import { overlaps } from "../properties/interval";
import {
	choices,
	choose,
	columnsOf,
	given,
	groupBy,
	interpret,
	key,
	normalize,
	readCents,
	readDate,
	readField,
	sourceText,
	streetKey,
	translated,
} from "./cells";
import {
	access,
	audit,
	author,
	check,
	type Database,
	grids,
	hash,
	overflow,
	store,
	suggested,
	widest,
} from "./files.server";
import type {
	Controls,
	Decision,
	Edit,
	From,
	Kind,
	Layout,
	Preference,
	Relation,
	Trial,
} from "./input";
import { listPresets } from "./presets.server";

type Grid = Awaited<ReturnType<typeof grids>>;
const slots = 10000;
const business =
	/\b(?:trust|trustees?|estate|llc|l\.l\.c|inc|corp|corporation|company|bank|lp|llp|partners(?:hip)?|properties|holdings)\b/i;

function mapped(
	data: Grid,
	layout: Layout,
	changes: Map<number, Decision>,
	sourceId: string,
) {
	const sheet = data[layout.sheet]?.data;
	const { header, end, mapping, others = [] } = layout;
	const width = sheet ? widest(sheet) : 0;
	check(
		sheet &&
			header + 1 < end &&
			end <= sheet.length &&
			[mapping, ...others].every((set) =>
				Object.values(set).every((from) =>
					columnsOf(from).every((position) => position < width),
				),
			),
		"Check the header, last row and selected columns.",
	);
	// Unique across sources and sheets, and the same each time this row is read.
	const origin = `${sourceId.slice(0, 8)}${layout.sheet ? `-${layout.sheet + 1}` : ""}`;
	const rows = sheet.slice(header + 1, end).flatMap((cells, index) => {
		if (cells.every((c) => !c.trim())) return [];
		const number = header + 2 + index;
		return [mapping, ...others].flatMap((fields, slot) => {
			const read = (from?: From) => normalize(readField(cells, from));
			const person = (from?: From) => given(read(from));
			const inSource = (from?: From) =>
				from !== undefined && sourceText(cells, from) ? person(from) : "";
			const name = person(fields.name);
			// A row without a second person is one person's row.
			if (slot && !name) return [];
			const suffix = slot ? `.${slot + 1}` : "";
			const id = `${origin}-${number}${suffix}`;
			const source = read(mapping.source);
			const row = slot * slots + number;
			const decision = changes.get(row) ?? null;
			const resolved = decision?.kind === "include" ? decision : null;
			const original = {
				lot: read(mapping.lot),
				street: read(mapping.street),
				name,
				person: slot ? "" : read(mapping.person),
			};
			return [
				{
					key: row,
					number,
					slot,
					decision,
					original,
					lot: normalize(resolved?.lot || original.lot),
					street: normalize(resolved?.street ?? original.street),
					name: normalize(resolved ? resolved.name : name),
					person: resolved?.person || original.person || id,
					match: resolved?.match ?? null,
					join: resolved?.join ?? false,
					party: resolved?.party,
					role: resolved?.relation,
					source: source ? `${source}${suffix}` : id,
					kindText: read(fields.kind),
					relationText: read(fields.relation),
					preferenceText: person(fields.preference),
					email: person(fields.email).toLowerCase(),
					phone: person(fields.phone),
					mailing: person(fields.mailing),
					starts: person(fields.starts),
					startsGiven: inSource(fields.starts),
					ends: resolved?.ends ?? person(fields.ends),
					endsGiven: resolved?.ends ?? inSource(fields.ends),
					separate: resolved?.separate ?? false,
					amount: slot ? "" : read(mapping.amount),
				},
			];
		});
	});
	check(rows.length, "Select at least one data row.");
	return rows;
}
type Mapped = ReturnType<typeof mapped>[number];

export async function evaluate(
	tx: Tx,
	a: Actor,
	preview: typeof previews.$inferSelect,
	data: Grid,
) {
	const allowed = access(a);
	const { layout } = preview;
	const order = layout.dates;
	const changes = await tx
		.select()
		.from(decisions)
		.where(and(allowed, eq(decisions.previewId, preview.id)))
		.orderBy(asc(decisions.revision));
	const rows = mapped(
		data,
		layout,
		new Map(changes.map((c) => [c.row, c.decision])),
		preview.sourceId,
	);
	const [day] = await tx
		.select({ today: sql<string>`${today}::text` })
		.from(association)
		.where(allowed);
	check(day);
	const lots = await tx
		.select({
			id: properties.id,
			lot: properties.lotId,
			street: properties.streetAddress,
			status: properties.status,
			revision: properties.revision,
		})
		.from(properties)
		.where(allowed)
		.orderBy(asc(properties.id));
	const contacts = await tx
		.select({
			id: people.id,
			name: people.name,
			email: people.email,
			phone: people.phone,
			revision: people.revision,
		})
		.from(people)
		.where(allowed)
		.orderBy(asc(people.id));
	const current = await tx
		.select({
			id: links.id,
			property: links.propertyId,
			person: links.personId,
			role: links.role,
			startsOn: links.startsOn,
			endsOn: links.endsOn,
		})
		.from(links)
		.where(and(allowed, currentLink))
		.orderBy(asc(links.id));
	const past = await tx
		.select({
			property: links.propertyId,
			person: links.personId,
			startsOn: links.startsOn,
			endsOn: links.endsOn,
		})
		.from(links)
		.where(
			and(allowed, eq(links.role, "owner"), sql`${links.endsOn}<=${today}`),
		)
		.orderBy(asc(links.id));
	const prior = await tx
		.select({
			external: archive.external,
			person: archive.person,
			personId: archive.personId,
		})
		.from(archive)
		.where(
			and(
				allowed,
				isNull(archive.undoneAt),
				sql`${archive.category} in ('owner','former owner','resident','home')`,
			),
		)
		.orderBy(asc(archive.external));
	const byLot = new Map(lots.map((l) => [key(l.lot), l]));
	const byStreet = groupBy(lots, (l) => streetKey(l.street));
	const byPerson = new Map(contacts.map((p) => [p.id, p]));
	const byName = groupBy(contacts, (p) => key(p.name));
	const byEmail = groupBy(contacts, (p) => (p.email ? key(p.email) : null));
	const atHome = groupBy(current, (l) => l.property);
	const before = groupBy(past, (l) => l.property);
	const streets = new Map(lots.map((l) => [l.id, shortAddress(l.street)]));
	const homesOf = groupBy(current, (l) => l.person);
	const imported = new Set(prior.map((r) => r.external));
	const identities = new Map(
		prior.flatMap((r) => (r.person ? [[r.person, r.personId]] : [])),
	);
	const selected = rows.filter((r) => r.decision?.kind !== "skip");

	// One person ID is one person. Someone matched to the roster on one row is
	// matched on all. Someone declared different gets an ID of their own.
	const shared = groupBy(
		selected.filter((r) => r.name),
		(r) => r.person,
	);
	for (const same of shared.values()) {
		const own = same.filter((r) => !r.separate);
		for (const row of same)
			if (row.separate && same.length > 1)
				row.person = `${row.person}-${row.key}`;
		const match = own.find((r) => r.match)?.match;
		if (match) for (const row of own) row.match ??= match;
	}
	const parties = groupBy(
		selected.filter((r) => r.name),
		(r) => r.person,
	);
	const namesakes = groupBy(
		selected.filter((r) => r.name),
		(r) => key(r.name),
	);

	// People know a home by its address. Without a lot ID in the source, take the
	// one on record or in another row, or the next free number.
	const taken = new Set([
		...byLot.keys(),
		...selected.flatMap((r) => (r.lot ? [key(r.lot)] : [])),
	]);
	const chosen = new Map<string, string>();
	for (const row of selected)
		if (row.lot && !chosen.has(streetKey(row.street)))
			chosen.set(streetKey(row.street), row.lot);
	const numbered = new Set<Mapped>();
	const ambiguous = new Set<Mapped>();
	let next = layout.sequence?.start ?? 0;
	for (const row of selected) {
		if (row.lot || !row.street) continue;
		const address = streetKey(row.street);
		const here = byStreet.get(address) ?? [];
		if (here.length > 1) {
			ambiguous.add(row);
			continue;
		}
		let lot = here[0]?.lot ?? chosen.get(address);
		if (!lot && layout.sequence) {
			do lot = `${layout.sequence.prefix}${next++}`;
			while (taken.has(key(lot)));
		}
		if (!lot) continue;
		taken.add(key(lot));
		chosen.set(address, lot);
		row.lot = lot;
		numbered.add(row);
	}

	const atLot = groupBy(
		selected.filter((r) => r.name),
		(r) => key(r.lot),
	);
	const group = (f: (row: Mapped) => string, g: (row: Mapped) => string) => {
		const map = new Map<string, Set<string>>();
		for (const row of selected) {
			const values = map.get(f(row)) ?? new Set();
			values.add(g(row));
			map.set(f(row), values);
		}
		return (row: Mapped) => map.get(f(row))?.size ?? 0;
	};
	const person = (r: Mapped) =>
		r.name ? (r.match ? `existing:${r.match}` : `source:${r.person}`) : "";
	const position = (r: Mapped) => String(r.key);
	const sourceIds = group((r) => r.source, position);
	const street = group(
		(r) => key(r.lot),
		(r) => streetKey(r.street),
	);
	const unit = group(
		(r) => streetKey(r.street),
		(r) => key(r.lot),
	);
	// An owner whose ownership has ended is a former owner, whatever the source
	// calls them.
	const role = (r: Mapped): Relation | null => {
		const given =
			r.role ??
			(r.relationText
				? (choose("relation", r.relationText) as Relation | null)
				: "owner");
		const end = readDate(r.endsGiven, order).value;
		return given === "owner" && !r.role && end && end <= day.today
			? "former"
			: given;
	};
	const repeated = group(
		(r) =>
			JSON.stringify([
				key(r.lot),
				person(r),
				role(r) === "former" ? r.ends : "",
			]),
		position,
	);
	// The rows of one person may complete each other. They must not contradict.
	const differ = (r: Mapped) => {
		const same = parties.get(r.person) ?? [];
		return [
			(s: Mapped) => key(s.name),
			(s: Mapped) => s.email,
			(s: Mapped) => s.phone,
			(s: Mapped) => s.mailing,
		].some((f) => new Set(same.map(f).filter(Boolean)).size > 1);
	};
	const coOwners = group(
		(r) => (r.name && role(r) === "owner" ? key(r.lot) : ""),
		person,
	);
	const party = (r: Mapped): Kind | null =>
		r.party ??
		(r.kindText ? (choose("kind", r.kindText) as Kind | null) : "individual");
	let total = 0n;
	const result = rows.map((row) => {
		const known = byLot.get(key(row.lot));
		const issues: string[] = [];
		const notes: string[] = [];
		const { value: sum, problem } = readCents(row.amount);
		const relation = role(row);
		const former = relation === "former";
		// A date set for blank rows is that of the current owners.
		const starts = former ? row.startsGiven : row.starts;
		const startsOn = readDate(starts, order).value;
		const ends = former ? row.ends : row.endsGiven;
		const endsOn = former ? readDate(ends, order).value : null;
		const kind = party(row);
		const residents = known ? (atHome.get(known.id) ?? []) : [];
		const owners = residents
			.filter((l) => l.role === "owner")
			.flatMap((l) => byPerson.get(l.person ?? "") ?? []);
		// A later export lists everyone again. The same name in the same role at
		// the same home is already recorded, so there is nothing to add.
		const isPerson = (id: string | null) =>
			!!id &&
			(row.match
				? id === row.match
				: !row.separate && key(byPerson.get(id)?.name ?? "") === key(row.name));
		const same = !row.name
			? undefined
			: former
				? known &&
					before
						.get(known.id)
						?.find((l) => l.endsOn === endsOn && isPerson(l.person))
				: residents.find((l) => l.role === relation && isPerson(l.person));
		const present = same?.person ?? null;
		const preference = row.preferenceText
			? (choose("preference", row.preferenceText) as Preference | null)
			: null;
		// People with the same name, in the file and on the roster.
		const others = row.name
			? (namesakes.get(key(row.name)) ?? []).filter((r) => r !== row)
			: [];
		// The rows of one person complete each other.
		const own = parties.get(row.person) ?? [row];
		const onRoster = row.name
			? [
					...new Set([
						...(byName.get(key(row.name)) ?? []),
						...(byEmail.get(row.email) ?? []),
					]),
				]
			: [];
		const candidates = [
			...others.map((r) => ({
				row: r.key,
				number: r.number,
				id: null,
				person: r.person,
				name: r.name,
				home: shortAddress(r.street),
			})),
			...onRoster.map((p) => ({
				row: null,
				number: null,
				id: p.id,
				person: null,
				name: p.name,
				home: (homesOf.get(p.id) ?? [])
					.map((l) => streets.get(l.property))
					.join(", "),
			})),
		];
		// Two rows or records of one name stay open until somebody says whether
		// they are one person. Either of two rows settles the pair.
		const undecided =
			(!row.match && !row.separate && onRoster.length > 0) ||
			others.some(
				(r) => person(r) !== person(row) && !r.separate && !row.separate,
			);
		if (row.decision?.kind !== "skip") {
			if (
				row.lot.length > 64 ||
				!row.street ||
				row.street.length > 500 ||
				row.name.length > 200 ||
				row.person.length > 128 ||
				row.source.length > 120
			)
				issues.push("Check the address, name and IDs");
			if (ambiguous.has(row))
				issues.push("Several homes share this address. Enter the lot ID");
			else if (!row.lot && row.street)
				issues.push("No lot ID. Map a column or number homes automatically");
			if (!row.name && (row.email || row.phone))
				issues.push("Contact details without a name");
			if (sourceIds(row) > 1) issues.push("Repeated source ID");
			else if (imported.has(row.source))
				issues.push("This source row is already imported");
			if (
				row.lot &&
				(street(row) > 1 ||
					(known && streetKey(known.street) !== streetKey(row.street)))
			)
				issues.push("Different addresses for one lot");
			if (known && known.status !== "active") issues.push("Inactive lot");
			if (
				row.lot &&
				!row.decision &&
				(unit(row) > 1 ||
					byStreet
						.get(streetKey(row.street))
						?.some((p) => key(p.lot) !== key(row.lot)))
			)
				issues.push("Address matches another lot");
			if (row.name) {
				if (repeated(row) > 1) issues.push("Repeated person on lot");
				if (differ(row)) {
					if (own.some((r) => r.decision))
						notes.push(
							"The rows of this person differ. The first name and details are used",
						);
					else issues.push("Different contacts for one person ID");
				}
				if (row.match && !byPerson.has(row.match))
					issues.push("Missing roster person");
				if (!relation)
					issues.push(`Choose a relationship for "${row.relationText}"`);
				if (!kind) issues.push(`Choose a party type for "${row.kindText}"`);
				if (row.preferenceText && !preference)
					issues.push(
						`Choose a contact preference for "${row.preferenceText}"`,
					);
				if (present) {
					const contact = byPerson.get(present);
					notes.push("Already on the roster. Nothing is added");
					if (
						(row.email && row.email !== key(contact?.email ?? "")) ||
						(row.phone && row.phone !== contact?.phone)
					)
						notes.push("Contact details differ. The roster keeps its own");
				} else {
					if (!row.decision && !row.kindText && business.test(row.name))
						issues.push(
							"This name may be a trust or company. Confirm the type",
						);
					const identity = identities.get(row.person);
					if (identity && identity !== row.match)
						issues.push(
							`This person ID is already ${byPerson.get(identity)?.name ?? "imported"}. Choose that person or change the ID`,
						);
					if (undecided)
						issues.push(
							"Possible duplicate person. Say whether it is the same one",
						);
					if (relation === "owner" && owners.length && !row.join)
						issues.push(
							`Already owned by ${owners.map((p) => p.name).join(", ")}. Confirm a co-owner or skip`,
						);
					if (relation === "occupant" && kind && kind !== "individual")
						issues.push("A resident must be an individual");
					if (
						relation !== "owner" &&
						residents.some((l) => l.role === "vacancy")
					)
						issues.push(
							"This home is recorded as vacant. End that in Properties first",
						);
					if (!starts && former) notes.push("Start date not recorded");
					else if (!starts)
						issues.push("No start date. Map one or set a date for blanks");
					else if (!startsOn) issues.push(`Check the date "${starts}"`);
					else if (startsOn > day.today)
						issues.push("The start date is in the future");
					if (former) {
						if (!ends)
							issues.push("Enter the date the former owner's ownership ended");
						else if (!endsOn) issues.push(`Check the date "${ends}"`);
						else if (endsOn > day.today)
							issues.push("The end date is in the future");
						else if (startsOn && startsOn > endsOn)
							issues.push("The end date is before the start date");
						else if (
							[
								...residents.filter((l) => l.role === "owner"),
								...(known ? (before.get(known.id) ?? []) : []),
							].some(
								(l) => isPerson(l.person) && overlaps(l, { startsOn, endsOn }),
							)
						)
							issues.push(
								"The roster already has this person as an owner for part of that time",
							);
						else if (
							atLot.get(key(row.lot))?.some((r) => {
								if (r === row || person(r) !== person(row)) return false;
								const theirs = role(r);
								if (theirs !== "owner" && theirs !== "former") return false;
								const from =
									readDate(
										theirs === "former" ? r.startsGiven : r.starts,
										order,
									).value ?? "";
								const to =
									theirs === "former" ? readDate(r.ends, order).value : null;
								return overlaps(
									{ startsOn: from, endsOn: to },
									{ startsOn, endsOn },
								);
							})
						)
							issues.push(
								"Another row has this person as an owner for part of that time",
							);
					} else if (ends) {
						const end = readDate(ends, order).value;
						if (!end) issues.push(`Check the date "${ends}"`);
						else if (end <= day.today)
							issues.push("This relationship has ended. Leave the row out");
						else notes.push(`The end date ${end} is not imported`);
					}
				}
				if (
					(row.email && !z.email().max(254).safeParse(row.email).success) ||
					row.phone.length > 50 ||
					row.mailing.length > 500
				)
					issues.push("Invalid contact information");
				if (
					(preference === "email" || preference === "both") &&
					!own.some((r) => r.email) &&
					!byPerson.get(row.match ?? present ?? "")?.email
				)
					issues.push("Email is preferred but no address is given");
				if (
					(preference === "phone" ||
						preference === "text" ||
						preference === "mobile") &&
					!own.some((r) => r.phone) &&
					!byPerson.get(row.match ?? present ?? "")?.phone
				)
					issues.push("Phone is preferred but no number is given");
			}
			if (layout.mapping.amount !== undefined && !row.slot && sum === null)
				issues.push(problem ? `Check the amount: ${problem}` : "Check amount");
			if (sum !== null) total += sum;
		}
		return {
			...row,
			issues,
			notes,
			relation,
			kind,
			preference,
			present,
			numbered: numbered.has(row),
			coOwner: relation === "owner" && !!row.name && coOwners(row) > 1,
			startsOn,
			endsOn,
			candidates,
			propertyId: known?.id ?? null,
			owners: owners.map((p) => p.name),
		};
	});
	const active = result.filter((r) => r.decision?.kind !== "skip");
	const homes = new Set(active.map((r) => key(r.lot)));
	const owned = new Set(
		active.flatMap((r) =>
			r.owners.length || (r.name && r.relation === "owner") ? [key(r.lot)] : [],
		),
	);
	const controls: Controls = {
		records: rows.length,
		lots: homes.size,
		people: new Set(active.flatMap((r) => person(r) || [])).size,
		unowned: homes.size - owned.size,
		skipped: rows.length - selected.length,
		amount: layout.mapping.amount === undefined ? null : String(total),
	};
	const snapshot = hash(
		JSON.stringify({ result, lots, contacts, current, controls }),
	);
	return {
		rows: result,
		controls,
		snapshot,
		contacts,
		changed: !!preview.snapshot && preview.snapshot !== snapshot,
		unresolved: result.filter((r) => r.issues.length).length,
	};
}

const probes = 5;
// Reads every row with the mapping under construction. It saves nothing.
export async function tryMapping(
	database: Database,
	a: Actor,
	input: Trial,
	files = store,
) {
	const { source, bytes } = await files.read(database, a, input.source);
	const sheet = (await grids(source.kind, bytes))[input.sheet]?.data;
	check(sheet && input.header < sheet.length, "Check the sheet and header.");
	const rows = sheet
		.slice(input.header + 1, input.end ?? sheet.length)
		.map((cells, i) => ({ cells, row: input.header + 2 + i }))
		.filter(({ cells }) => cells.some((c) => c.trim()));
	return {
		rows: rows.length,
		fields: Object.fromEntries(
			Object.entries(input.mapping).map(([name, from]) => {
				// Further people of a row use the same readers: name.2 reads as name.
				const field = name.split(".")[0];
				const samples: { row: number; value: string }[] = [];
				const failures: { row: number; problem: string }[] = [];
				const words = new Map<
					string,
					{ text: string; count: number; value: string | null }
				>();
				let failed = 0,
					blank = 0;
				for (const { cells, row } of rows) {
					const text = normalize(readField(cells, from));
					if (field in choices || translated.includes(field)) {
						const word = normalize(sourceText(cells, from)).slice(0, 200);
						const seen = words.get(key(word));
						if (seen) seen.count++;
						else
							words.set(key(word), {
								text: word,
								count: 1,
								value: !text
									? null
									: field in choices
										? choose(field, text)
										: text,
							});
					}
					const { value, problem } = interpret(field, text, input.dates);
					if (problem) {
						failed++;
						if (failures.length < probes) failures.push({ row, problem });
					} else if (!value) blank++;
					else if (
						samples.length < probes &&
						!samples.some((s) => s.value === value)
					)
						samples.push({ row, value: value.slice(0, 160) });
				}
				return [
					name,
					{
						samples,
						failures,
						failed,
						blank,
						words: [...words.values()].slice(0, 200),
					},
				];
			}),
		),
	};
}
export async function loadMigration(
	database: Database,
	a: Actor,
	query: { source?: string; preview?: string },
	files = store,
) {
	const allowed = access(a);
	const { storageKey: _storageKey, ...fields } = getTableColumns(sources);
	const list = await database
		.select(fields)
		.from(sources)
		.where(allowed)
		.orderBy(desc(sources.createdAt));
	const entry = list.find((item) => item.id === query.source);
	const workbook = entry
		? await grids(entry.kind, (await files.read(database, a, entry.id)).bytes)
		: [];
	const sheets = workbook.map(({ sheet, data }) => ({
		name: sheet,
		length: data.length,
		width: widest(data),
		sample: data.slice(0, 50).map((row) => row.map((v) => v.slice(0, 120))),
		overflow: overflow(data),
		suggested: {
			roster: suggested(data, "roster"),
			records: suggested(data, "records"),
			accounts: suggested(data, "accounts"),
			parcels: suggested(data, "parcels"),
			transfers: suggested(data, "transfers"),
			instruments: suggested(data, "instruments"),
			filings: suggested(data, "filings"),
		},
	}));
	return database.transaction(
		async (tx) => {
			const [permit] = await tx
				.select({ ok: sql<boolean>`true` })
				.from(association)
				.where(allowed)
				.limit(1);
			check(permit);
			const plans = entry
				? await tx
						.select()
						.from(previews)
						.where(and(allowed, eq(previews.sourceId, entry.id)))
						.orderBy(desc(previews.createdAt))
				: [];
			const selected = plans.find((p) => p.id === query.preview);
			const applied = entry
				? await tx
						.select({ id: runs.id, options: runs.options })
						.from(runs)
						.where(
							and(allowed, eq(runs.sourceId, entry.id), isNull(runs.undoneAt)),
						)
				: [];
			const books = sql<boolean>`(${allowed} and ${can(a, "accounting.view")})`;
			return {
				list,
				sheets,
				presets: await listPresets(tx, a),
				plans: plans.map((plan) => ({
					...plan,
					applied: applied.some(
						(r) =>
							r.options.plan.type === "roster" &&
							r.options.plan.previewId === plan.id,
					),
				})),
				review: selected ? await evaluate(tx, a, selected, workbook) : null,
				// Every home, for the rows of a file that name none.
				homes: namedHomes(
					await tx
						.select({
							id: properties.id,
							street: properties.streetAddress,
							lot: properties.lotId,
						})
						.from(properties)
						.where(allowed),
					{ lots: true },
				),
				unowned: sortHomes(
					await tx
						.select({
							id: properties.id,
							street: properties.streetAddress,
							lot: properties.lotId,
						})
						.from(properties)
						.where(
							and(
								allowed,
								eq(properties.status, "active"),
								sql`not exists(select 1 from ${links} where ${links.propertyId}=${properties.id} and ${links.role}='owner' and ${currentLink})`,
							),
						)
						.orderBy(asc(properties.id)),
					(home) => home.street,
				),
				funds: await tx
					.select({ id: funds.id, code: funds.code, name: funds.name })
					.from(funds)
					.where(and(books, eq(funds.active, true)))
					.orderBy(asc(funds.code)),
				accounts: await tx
					.select({
						code: ledgerAccounts.code,
						name: ledgerAccounts.name,
						kind: ledgerAccounts.kind,
						// Drizzle would leave both table names out of this selection.
						control: sql<boolean>`exists(select 1 from posting_mapping m where m.account_id="ledger_account"."id" and m.purpose in ('receivables','unapplied'))`,
					})
					.from(ledgerAccounts)
					.where(and(books, eq(ledgerAccounts.active, true)))
					.orderBy(asc(ledgerAccounts.code)),
			};
		},
		{ isolationLevel: "repeatable read", accessMode: "read only" },
	);
}
export async function updateMigration(
	database: Database,
	a: Actor,
	input: Edit,
	files = store,
) {
	const allowed = access(a);
	const [plan] =
		input.kind === "map"
			? []
			: await database
					.select()
					.from(previews)
					.where(and(allowed, eq(previews.id, input.id)));
	const sourceId = input.kind === "map" ? input.id : plan?.sourceId;
	check(sourceId);
	const { source, bytes } = await files.read(database, a, sourceId);
	const data = await grids(source.kind, bytes);
	return database.transaction(
		async (tx) => {
			const [record] = await tx
				.select({ id: sources.id })
				.from(sources)
				.where(
					and(
						allowed,
						eq(sources.id, sourceId),
						eq(sources.digest, source.digest),
					),
				)
				.for("update");
			check(record);
			if (input.kind === "map") {
				mapped(data, input.layout, new Map(), sourceId);
				const fingerprint = hash(JSON.stringify(input.layout));
				const [prior] = await tx
					.select({ id: previews.id })
					.from(previews)
					.where(
						and(
							allowed,
							eq(previews.sourceId, sourceId),
							eq(previews.fingerprint, fingerprint),
						),
					);
				if (prior) return prior.id;
				const [created] = await tx
					.insert(previews)
					.values({ ...author(a), sourceId, layout: input.layout, fingerprint })
					.returning({ id: previews.id });
				await audit(tx, a, "roster_preview", created.id, "map");
				return created.id;
			}
			const [current] = await tx
				.select()
				.from(previews)
				.where(
					and(
						allowed,
						eq(previews.id, input.id),
						eq(previews.revision, input.revision),
					),
				)
				.for("update");
			check(current);
			if (input.kind === "reopen") {
				const [used] = await tx
					.select({ id: runs.id })
					.from(runs)
					.where(
						and(
							allowed,
							isNull(runs.undoneAt),
							sql`${runs.options}->'plan'->>'previewId'=${input.id}`,
						),
					);
				check(
					current.confirmedAt && !used,
					"This mapping was applied. Undo its batch before changing it.",
				);
			} else check(!current.confirmedAt);
			const revision = current.revision + 1;
			if (input.kind === "decide") {
				check(
					mapped(data, current.layout, new Map(), sourceId).some(
						(row) => row.key === input.row,
					),
				);
				await tx.insert(decisions).values({
					...author(a),
					previewId: input.id,
					row: input.row,
					decision: input.decision,
					revision,
				});
			} else if (input.kind === "confirm") {
				const review = await evaluate(tx, a, current, data);
				check(
					input.snapshot === review.snapshot &&
						!review.unresolved &&
						Object.entries(input.controls).every(
							([field, value]) =>
								value === review.controls[field as keyof Controls],
						),
					"Resolve every conflict and match the current control totals.",
				);
			}
			const [saved] = await tx
				.update(previews)
				.set({
					revision,
					...(input.kind === "confirm"
						? {
								confirmedAt: new Date(),
								confirmedBy: a.userId,
								snapshot: input.snapshot,
								controls: input.controls,
							}
						: input.kind === "reopen"
							? {
									confirmedAt: null,
									confirmedBy: null,
									snapshot: null,
									controls: null,
								}
							: {}),
				})
				.where(
					and(
						allowed,
						eq(previews.id, input.id),
						eq(previews.revision, current.revision),
					),
				)
				.returning({ id: previews.id });
			check(saved);
			await audit(tx, a, "roster_preview", input.id, input.kind);
			return saved.id;
		},
		{ isolationLevel: "repeatable read" },
	);
}
