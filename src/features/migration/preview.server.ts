import { date, decimal } from "@formless63/messy-table";
import { and, asc, desc, eq, getTableColumns, sql } from "drizzle-orm";
import { z } from "zod";
import {
	association,
	rosterDecisions as decisions,
	propertyRelationships as links,
	people,
	rosterPreviews as previews,
	properties,
	migrationSources as sources,
} from "#/db/schema";
import type { Actor } from "../access/access-sql.server";
import type { LedgerTransaction as Tx } from "../accounting/setup.server";
import {
	access,
	audit,
	author,
	check,
	type Database,
	grids,
	hash,
	store,
	suggested,
} from "./files.server";
import type { Controls, Decision, Edit, Field, Layout } from "./input";

const normalize = (s: string) =>
	s.normalize("NFKC").replace(/\s+/g, " ").trim();
const key = (s: string) => normalize(s).toLowerCase();
const streetKey = (s: string) => key(s).replace(/[.,]/g, "");
const money = decimal();
const iso = date();
function cents(s: string) {
	const parsed = money(s).value;
	if (!parsed || !/^-?\d{1,17}(?:\.\d{1,2})?$/.test(parsed)) return null;
	const [whole, part = ""] = parsed.replace("-", "").split(".");
	return (
		BigInt(whole + part.padEnd(2, "0")) * (parsed.startsWith("-") ? -1n : 1n)
	);
}
type Grid = Awaited<ReturnType<typeof grids>>;
function mapped(data: Grid, layout: Layout, choices: Map<number, Decision>) {
	const sheet = data[layout.sheet]?.data;
	const { header, end, mapping } = layout;
	check(
		sheet &&
			header + 1 < end &&
			end <= sheet.length &&
			Object.values(mapping).every((pos) => pos < (sheet[header]?.length ?? 0)),
		"Check the header, last row and selected columns.",
	);
	const rows = sheet.slice(header + 1, end).flatMap((cells, index) => {
		if (cells.every((c) => !c.trim())) return [];
		const number = header + 2 + index;
		const get = (field: Field) => normalize(cells[mapping[field] ?? -1] ?? "");
		const decision = choices.get(number) ?? null;
		const resolved = decision?.kind === "include" ? decision : null;
		const original = {
			lot: get("lot"),
			street: get("street"),
			name: get("name"),
			person: get("person"),
		};
		return [
			{
				number,
				decision,
				original,
				lot: normalize(resolved?.lot ?? original.lot),
				street: normalize(resolved?.street ?? original.street),
				name: normalize(resolved?.name ?? original.name),
				person: resolved?.person || original.person || `row-${number}`,
				match: resolved?.match ?? null,
				source: get("source") || `row-${number}`,
				email: get("email").toLowerCase(),
				phone: get("phone"),
				mailing: get("mailing"),
				starts: get("starts"),
				amount: get("amount"),
			},
		];
	});
	check(rows.length, "Select at least one data row.");
	return rows;
}
export async function evaluate(
	tx: Tx,
	a: Actor,
	preview: typeof previews.$inferSelect,
	data: Grid,
) {
	const allowed = access(a);
	const changes = await tx
		.select()
		.from(decisions)
		.where(and(allowed, eq(decisions.previewId, preview.id)))
		.orderBy(asc(decisions.revision));
	const rows = mapped(
		data,
		preview.layout,
		new Map(changes.map((c) => [c.row, c.decision])),
	);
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
			revision: people.revision,
		})
		.from(people)
		.where(allowed)
		.orderBy(asc(people.id));
	const owners = await tx
		.select({
			id: links.id,
			lot: links.propertyId,
			person: links.personId,
			startsOn: links.startsOn,
			endsOn: links.endsOn,
		})
		.from(links)
		.where(and(allowed, eq(links.role, "owner")))
		.orderBy(asc(links.id));
	const byLot = new Map(lots.map((l) => [key(l.lot), l]));
	const byPerson = new Map(contacts.map((p) => [p.id, p]));
	const selected = rows.filter((r) => r.decision?.kind !== "skip");
	const group = (
		f: (row: (typeof rows)[number]) => string,
		g: (row: (typeof rows)[number]) => string,
	) => {
		const map = new Map<string, Set<string>>();
		for (const row of selected) {
			const values = map.get(f(row)) ?? new Set();
			values.add(g(row));
			map.set(f(row), values);
		}
		return (row: (typeof rows)[number]) => map.get(f(row))?.size ?? 0;
	};
	const person = (r: (typeof rows)[number]) =>
		r.match ? `existing:${r.match}` : `source:${r.person}`;
	const sourceIds = group(
		(r) => r.source,
		(r) => String(r.number),
	);
	const street = group(
		(r) => key(r.lot),
		(r) => streetKey(r.street),
	);
	const unit = group(
		(r) => streetKey(r.street),
		(r) => key(r.lot),
	);
	const parties = group((r) => key(r.lot), person);
	const repeated = group(
		(r) => JSON.stringify([key(r.lot), person(r)]),
		(r) => String(r.number),
	);
	const conflict = group(person, (r) =>
		JSON.stringify([key(r.name), r.email, r.phone, r.mailing]),
	);
	const similar = group((r) => key(r.name), person);
	let total = 0n;
	const result = rows.map((row) => {
		const known = byLot.get(key(row.lot));
		const issues: string[] = [];
		const coOwner = parties(row) > 1;
		const sum = cents(row.amount);
		const startsOn = iso(row.starts).value;
		if (row.decision?.kind !== "skip") {
			if (
				!row.lot ||
				row.lot.length > 64 ||
				!row.street ||
				row.street.length > 500 ||
				!row.name ||
				row.name.length > 200 ||
				row.person.length > 128
			)
				issues.push("Check lot, address and owner");
			if (sourceIds(row) > 1) issues.push("Repeated source ID");
			if (
				street(row) > 1 ||
				(known && streetKey(known.street) !== streetKey(row.street))
			)
				issues.push("Different addresses for one lot");
			if (known && known.status !== "active") issues.push("Inactive lot");
			if (repeated(row) > 1) issues.push("Repeated owner on lot");
			if (conflict(row) > 1)
				issues.push("Different contacts for one person ID");
			if (row.match && !byPerson.has(row.match))
				issues.push("Missing roster person");
			if (
				known &&
				row.match &&
				owners.some(
					(o) => o.lot === known.id && o.person === row.match && !o.endsOn,
				)
			)
				issues.push("Current owner already linked");
			if (!row.decision) {
				if (
					unit(row) > 1 ||
					lots.some(
						(p) =>
							key(p.lot) !== key(row.lot) &&
							streetKey(p.street) === streetKey(row.street),
					)
				)
					issues.push("Address matches another lot");
				if (
					similar(row) > 1 ||
					contacts.some(
						(p) =>
							key(p.name) === key(row.name) ||
							Boolean(p.email && key(p.email) === row.email),
					)
				)
					issues.push("Possible duplicate person");
			}
			if (
				(row.email && !z.email().safeParse(row.email).success) ||
				row.phone.length > 50 ||
				row.mailing.length > 500
			)
				issues.push("Invalid contact information");
			if (row.starts && !startsOn) issues.push("Ambiguous start date");
			if (preview.layout.mapping.amount !== undefined && sum === null)
				issues.push("Check amount");
			if (sum !== null) total += sum;
		}
		return { ...row, issues, coOwner, startsOn, propertyId: known?.id ?? null };
	});
	const controls: Controls = {
		records: rows.length,
		lots: new Set(selected.map((r) => key(r.lot))).size,
		people: new Set(selected.map(person)).size,
		skipped: rows.length - selected.length,
		amount: preview.layout.mapping.amount === undefined ? null : String(total),
	};
	const snapshot = hash(
		JSON.stringify({ result, lots, contacts, owners, controls }),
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
		sample: data.slice(0, 50).map((row) => row.map((v) => v.slice(0, 120))),
		...suggested(data),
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
			return {
				list,
				sheets,
				plans,
				review: selected ? await evaluate(tx, a, selected, workbook) : null,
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
				mapped(data, input.layout, new Map());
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
			check(current && !current.confirmedAt);
			const revision = current.revision + 1;
			if (input.kind === "decide") {
				check(
					mapped(data, current.layout, new Map()).some(
						(row) => row.number === input.row,
					),
				);
				await tx.insert(decisions).values({
					...author(a),
					previewId: input.id,
					row: input.row,
					decision: input.decision,
					revision,
				});
			} else {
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
