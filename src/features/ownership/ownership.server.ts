import {
	and,
	asc,
	desc,
	eq,
	getTableColumns,
	inArray,
	isNull,
	or,
	sql,
} from "drizzle-orm";
import {
	assessments,
	association,
	documents,
	entityFilings,
	entityRecord,
	documentVersions as files,
	instrumentLinks,
	instruments,
	propertyRelationships as links,
	ownershipNames,
	parcels,
	people,
	properties,
	titleDecisionLinks,
	titleDecisions,
	titleTransfers,
	user,
} from "#/db/schema";
import {
	appendAuditEvent,
	createAuditActor,
	createAuditSubject,
} from "#/integrations/audit-log/audit.server";
import { type Actor, can, under } from "../access/access-sql.server";
import { libraryVersion } from "../documents/publications.server";
import { type Database, ensure, today } from "../properties/access.server";
import { shortAddress, sortHomes, streetKey } from "../properties/address";
import type { Change } from "./input";
import {
	confirmBy,
	parcelKey,
	referenceKey,
	type TransferKind,
	transferKinds,
} from "./model";
import { isOrganization, judge, listed, nameKey, sameName } from "./names";
import { type HomeTitle, type Reader, readTitles } from "./titles.server";

type DeedKind = Exclude<TransferKind, "none">;
const view = (a: Actor) => can(a, "properties.view");
const edit = (a: Actor) =>
	sql<boolean>`(${view(a)} and ${can(a, "properties.correct")})`;
const day = sql<string>`${today}::text`;

// The address tax bills go to is another place than the home.
function elsewhere(mailing: string | null, street: string) {
	if (!mailing) return false;
	const [to, home] = [streetKey(mailing), streetKey(street)];
	return to !== home && !to.startsWith(`${home} `);
}
type Roll = {
	year: number;
	owners: string[];
	mailing: string | null;
	class: string | null;
	cents: number | null;
};
// One line of the dashboard.
function summary(home: HomeTitle, roll: Roll | null, now: string) {
	const { title, roster } = home;
	const owners = title.owners.length ? title.owners : (roll?.owners ?? []);
	const names = roster.map((r) => r.name);
	const compare = judge(home.names);
	// Without a deed the roll is the only word on who owns the home.
	const rolled =
		title.state === "none" &&
		!!roll &&
		!!roster.length &&
		(roll.owners.some((n) => !listed(n, names, compare)) ||
			names.some((n) => !listed(n, roll.owners, compare)));
	const mailing = title.last?.mailing ?? roll?.mailing ?? null;
	const last = title.last;
	return {
		id: home.id,
		street: shortAddress(home.street),
		lot: home.lot,
		owners,
		source: title.last ? ("deed" as const) : roll ? ("roll" as const) : null,
		roster: names,
		since: title.since,
		householdSince: title.householdSince,
		last: last && {
			id: last.id,
			day: last.day,
			kind: last.kind,
			cents: last.price?.value ?? null,
		},
		state: home.pending
			? ("pending" as const)
			: title.state === "unclear"
				? ("unclear" as const)
				: title.state === "differs" || rolled
					? ("differs" as const)
					: title.state === "ahead"
						? ("ahead" as const)
						: title.last || roll
							? ("agrees" as const)
							: ("none" as const),
		asks: title.questions.length > 0,
		kept: home.decision?.action === "kept" ? home.decision.reason : null,
		changed: last?.day.slice(0, 4) === now.slice(0, 4),
		entity:
			owners.some(isOrganization) ||
			roster.some((r) => r.kind !== "individual"),
		elsewhere:
			elsewhere(mailing, home.street) ||
			roster.some((r) => elsewhere(r.mailing, home.street)),
		silent: !roster.some((r) => r.email || r.phone),
	};
}
export type Home = ReturnType<typeof summary>;

async function rolls(db: Pick<Database, "select">, a: Actor, home?: string) {
	const rows = await db
		.select({
			parcelId: parcels.id,
			propertyId: parcels.propertyId,
			number: parcels.number,
			lot: parcels.lot,
			label: parcels.label,
			year: assessments.year,
			owners: assessments.owners,
			mailing: assessments.mailing,
			class: assessments.class,
			cents: assessments.cents,
		})
		.from(parcels)
		.leftJoin(assessments, eq(assessments.parcelId, parcels.id))
		.where(
			home
				? and(
						can(a, "properties.view", { propertyId: home }),
						eq(parcels.propertyId, home),
					)
				: view(a),
		)
		.orderBy(
			asc(parcels.number),
			asc(assessments.year),
			asc(assessments.createdAt),
			asc(assessments.row),
		);
	const all = new Map<
		string,
		{
			id: string;
			propertyId: string | null;
			number: string;
			lot: string | null;
			label: string | null;
			years: Roll[];
		}
	>();
	for (const r of rows) {
		const parcel = all.get(r.parcelId) ?? {
			id: r.parcelId,
			propertyId: r.propertyId,
			number: r.number,
			lot: r.lot,
			label: r.label,
			years: [],
		};
		all.set(r.parcelId, parcel);
		if (r.year === null || !r.owners) continue;
		// The rows come oldest first, so a later file replaces the year.
		const roll = {
			year: r.year,
			owners: r.owners,
			mailing: r.mailing,
			class: r.class,
			cents: r.cents,
		};
		const at = parcel.years.findIndex((y) => y.year === r.year);
		if (at < 0) parcel.years.push(roll);
		else parcel.years[at] = roll;
	}
	return [...all.values()];
}
const latest = (list: Awaited<ReturnType<typeof rolls>>, home: string) =>
	list
		.filter((p) => p.propertyId === home)
		.flatMap((p) => p.years)
		.sort((a, b) => a.year - b.year)
		.at(-1) ?? null;

export async function readOwnership(db: Database, a: Actor) {
	return db.transaction(
		async (tx) => {
			const [rights] = await tx
				.select({
					view: view(a),
					edit: edit(a),
					apply: sql<boolean>`(${edit(a)} and ${can(a, "migration.manage")} and ${can(a, "properties.transfer")})`,
					today: day,
				})
				.from(sql`(values(1)) as rights`);
			ensure(rights.view);
			const titles = await readTitles(tx, () => view(a));
			const land = await rolls(tx, a);
			const homes = sortHomes(
				titles.filter(
					(h) => h.status === "active" || h.transfers.length || h.roster.length,
				),
				(h) => h.street,
			).map((h) => summary(h, latest(land, h.id), rights.today));
			const years = new Map<number, Record<DeedKind, number>>();
			for (const { transfers } of titles)
				for (const t of transfers) {
					if (t.kind === "none") continue;
					const year = Number(t.day.slice(0, 4));
					const counts =
						years.get(year) ??
						(Object.fromEntries(
							Object.keys(transferKinds)
								.filter((k) => k !== "none")
								.map((k) => [k, 0]),
						) as Record<DeedKind, number>);
					counts[t.kind]++;
					years.set(year, counts);
				}
			const open = await library(tx, a);
			const waiting = titles.filter(
				(h) =>
					h.pending ||
					h.history ||
					h.title.state === "unclear" ||
					h.title.questions.length > 0,
			);
			// People with a like name, so that nobody enters one person twice.
			const everybody = waiting.length
				? await tx
						.select({ id: people.id, name: people.name })
						.from(people)
						.where(view(a))
						.orderBy(asc(people.name), asc(people.id))
				: [];
			const streets = new Map(
				titles.map((h) => [h.id, shortAddress(h.street)]),
			);
			const [entity] = await tx
				.select({
					...getTableColumns(entityRecord),
					confirmer: user.name,
				})
				.from(entityRecord)
				.leftJoin(user, eq(user.id, entityRecord.confirmedBy))
				.where(view(a));
			const [named] = await tx
				.select({ name: association.legalName })
				.from(association)
				.where(view(a));
			const due = entity?.serviceAddress ? confirmBy(entity.confirmedOn) : null;
			return {
				rights,
				homes,
				years: [...years]
					.sort(([x], [y]) => y - x)
					.map(([year, kinds]) => ({ year, kinds })),
				changes: sortHomes(waiting, (h) => h.street).map((h) => {
					const compare = judge(h.names);
					const like = (name: string) =>
						everybody.filter((p) => compare(p.name, name));
					return {
						id: h.id,
						// Nothing is proposed until a person sets the order.
						unclear: h.title.state === "unclear",
						questions: h.title.questions,
						ties: h.title.ties,
						elsewhere: h.title.elsewhere.map((e) => ({
							name: e.name,
							street: streets.get(e.home) ?? "",
						})),
						// The owners differ. Without this only older deeds have something to add.
						pending: h.pending,
						street: shortAddress(h.street),
						roster: h.roster.map(({ id, name, kind, startsOn }) => ({
							id,
							name,
							kind,
							startsOn,
						})),
						last: h.title.last && {
							id: h.title.last.id,
							kind: h.title.last.kind,
							day: h.title.last.day,
						},
						transfers: h.transfers.map((t) => ({
							id: t.id,
							day: t.day,
							kind: t.kind,
							revision: t.revision,
							reference: t.instrument ?? t.book,
							grantors: t.grantors,
							grantees: t.grantees,
						})),
						proposal: h.title.proposal && {
							...h.title.proposal,
							starts: h.title.proposal.starts.map((s) => ({
								...s,
								like: like(s.name),
							})),
						},
						former: h.title.former.map((f) => ({ ...f, like: like(f.name) })),
						corrections: h.title.corrections,
						sourceId: h.title.last
							? (h.transfers
									.find((t) => t.id === h.title.last?.id)
									?.sources.at(-1)?.sourceId ?? null)
							: null,
					};
				}),
				// Other names of organizations, which hold for every home.
				aliases: await tx
					.select({
						id: ownershipNames.id,
						name: ownershipNames.name,
						other: ownershipNames.other,
					})
					.from(ownershipNames)
					.where(and(view(a), isNull(ownershipNames.propertyId)))
					.orderBy(asc(ownershipNames.name), asc(ownershipNames.other)),
				instruments: papers(await register(tx, a), open),
				land: land.filter((p) => !p.propertyId),
				entity: entity ? { ...entity, due } : null,
				legalName: named?.name ?? null,
				// Nobody confirmed the address for legal papers within a year.
				overdue: !!entity?.serviceAddress && (!due || due <= rights.today),
				filings: papers(
					await tx
						.select()
						.from(entityFilings)
						.where(view(a))
						.orderBy(desc(entityFilings.filedOn), asc(entityFilings.id)),
					open,
				),
				documents: rights.edit
					? open.map(({ id, name }) => ({ id, name }))
					: [],
			};
		},
		{ isolationLevel: "repeatable read" },
	);
}
// The current version of each library document this person can open. Asked once
// for the page, because the access rule is costly to repeat for each row.
const library = (db: Pick<Database, "select">, a: Actor) =>
	db
		.select({ id: files.documentId, versionId: files.id, name: files.name })
		.from(files)
		.innerJoin(
			documents,
			and(
				eq(documents.id, files.documentId),
				eq(documents.currentVersion, files.version),
			),
		)
		.where(libraryVersion(a))
		.orderBy(asc(files.name), asc(files.id));
function papers<T extends { documentId: string | null }>(
	rows: T[],
	open: Awaited<ReturnType<typeof library>>,
) {
	const versions = new Map(open.map((d) => [d.id, d.versionId]));
	return rows.map((row) => ({
		...row,
		versionId: versions.get(row.documentId ?? "") ?? null,
	}));
}
// The documents each one refers to, and those that refer to it. A person who sees
// one home sees no title of a document about another.
async function register(db: Pick<Database, "select">, a: Actor, home?: string) {
	const rows = await db
		.select({
			...getTableColumns(instruments),
			street: properties.streetAddress,
			parcel: parcels.number,
		})
		.from(instruments)
		.leftJoin(properties, eq(properties.id, instruments.propertyId))
		.leftJoin(parcels, eq(parcels.id, instruments.parcelId))
		.where(
			home
				? and(
						can(a, "properties.view", { propertyId: home }),
						eq(instruments.propertyId, home),
					)
				: view(a),
		)
		.orderBy(desc(instruments.recordedOn), asc(instruments.id));
	const ids = rows.map((r) => r.id);
	const about = {
		id: instruments.id,
		title: instruments.title,
		recordedOn: instruments.recordedOn,
	};
	const seen = home
		? sql`(${view(a)} or (${instruments.propertyId}=${home}::uuid and ${can(a, "properties.view", { propertyId: home })}))`
		: view(a);
	const oldest = [asc(instruments.recordedOn), asc(instruments.id)];
	const refersTo = await db
		.select({ from: instrumentLinks.instrumentId, ...about })
		.from(instrumentLinks)
		.innerJoin(instruments, eq(instruments.id, instrumentLinks.refersTo))
		.where(and(seen, inArray(instrumentLinks.instrumentId, ids)))
		.orderBy(...oldest);
	const referredBy = await db
		.select({ to: instrumentLinks.refersTo, ...about })
		.from(instrumentLinks)
		.innerJoin(instruments, eq(instruments.id, instrumentLinks.instrumentId))
		.where(and(seen, inArray(instrumentLinks.refersTo, ids)))
		.orderBy(...oldest);
	return rows.map(({ relatedId: _relatedId, ...row }) => ({
		...row,
		refersTo: refersTo.flatMap(({ from, ...r }) =>
			from === row.id ? [r] : [],
		),
		referredBy: referredBy.flatMap(({ to, ...r }) =>
			to === row.id ? [r] : [],
		),
	}));
}

export async function readHome(db: Database, a: Actor, id: string) {
	const rule = can(a, "properties.view", { propertyId: id });
	return db.transaction(
		async (tx) => {
			const [rights] = await tx
				.select({
					view: rule,
					edit: edit(a),
					// Typing in a transfer is an import of one row.
					type: sql<boolean>`(${edit(a)} and ${can(a, "migration.manage")})`,
					today: day,
				})
				.from(sql`(values(1)) as rights`);
			ensure(rights.view);
			const [home] = await readTitles(
				tx,
				(property) => can(a, "properties.view", { propertyId: property }),
				[id],
			);
			ensure(home);
			const land = await rolls(tx, a, id);
			const roll = latest(land, id);
			const compare = judge(home.names);
			const others = home.title.elsewhere.map((e) => e.home);
			// A right to one home does not show the address of the next one.
			const near = others.length
				? await tx
						.select({ id: properties.id, street: properties.streetAddress })
						.from(properties)
						.where(
							and(
								can(a, "properties.view", { propertyId: properties.id }),
								inArray(properties.id, others),
							),
						)
				: [];
			return {
				rights,
				summary: summary(home, roll, rights.today),
				title: home.title,
				elsewhere: home.title.elsewhere.map((e) => ({
					...e,
					street: shortAddress(
						near.find((n) => n.id === e.home)?.street ?? "another home",
					),
				})),
				names: home.names.filter((n) => n.home),
				decision: home.decision,
				older: home.history,
				parcels: land,
				// The newest roll names somebody the newest deed does not.
				rollDiffers:
					!!roll &&
					home.title.owners.length > 0 &&
					(roll.owners.some(
						(n) => !home.title.owners.some((o) => sameName(n, o, compare)),
					) ||
						home.title.owners.some(
							(n) => !roll.owners.some((o) => sameName(n, o, compare)),
						)),
				transfers: home.transfers.map(({ sources, ...t }) => ({
					...t,
					sources: sources.map((s) => ({
						sourceId: s.sourceId,
						row: s.row,
						file: s.file,
						basis: s.basis,
					})),
				})),
				history: await tx
					.select({
						id: titleDecisions.id,
						transferId: titleDecisions.transferId,
						action: titleDecisions.action,
						reason: titleDecisions.reason,
						at: titleDecisions.createdAt,
						by: user.name,
					})
					.from(titleDecisions)
					.innerJoin(user, eq(user.id, titleDecisions.actorId))
					.where(and(rule, eq(titleDecisions.propertyId, id)))
					.orderBy(desc(titleDecisions.createdAt)),
				instruments: papers(await register(tx, a, id), await library(tx, a)),
			};
		},
		{ isolationLevel: "repeatable read" },
	);
}

export async function changeOwnership(db: Database, a: Actor, x: Change) {
	a = under(a, "properties.correct");
	return db.transaction(async (tx) => {
		const allowed = edit(a);
		const author = { actorId: a.userId, officeId: a.officeId ?? null };
		const [ok] = await tx
			.select({ id: association.singleton, today: day })
			.from(association)
			.where(allowed)
			.for("share");
		ensure(ok);
		const done = (subject: string, id: string) =>
			appendAuditEvent(tx, {
				actor: createAuditActor("user", a.userId),
				subject: createAuditSubject(subject, id),
				action: `ownership.${x.action}`,
				metadata: { officeId: a.officeId ?? null },
			});
		const document = async (id: string | null) => {
			if (!id) return;
			const [row] = await tx
				.select({ id: files.id })
				.from(files)
				.where(and(eq(files.documentId, id), libraryVersion(a)))
				.limit(1);
			ensure(row, "Choose a document from the library.");
		};
		const home = async (id: string | null) => {
			if (!id) return;
			const [row] = await tx
				.select({ id: properties.id })
				.from(properties)
				.where(and(allowed, eq(properties.id, id)));
			ensure(row);
		};
		const past = (on: string | null) =>
			ensure(!on || on <= ok.today, "A recorded date cannot be in the future.");
		switch (x.action) {
			case "kind": {
				const [saved] = await tx
					.update(titleTransfers)
					.set({ kind: x.kind, revision: x.revision + 1 })
					.where(
						and(
							allowed,
							eq(titleTransfers.id, x.id),
							eq(titleTransfers.revision, x.revision),
						),
					)
					.returning({ id: titleTransfers.id });
				ensure(saved);
				return done("title_transfer", saved.id);
			}
			case "order": {
				const ids = x.transfers.map((t) => t.id);
				const [subject] = await readTitles(tx, () => allowed, [x.propertyId]);
				ensure(
					subject?.title.ties.some(
						(tie) =>
							tie.ids.length === ids.length &&
							tie.ids.every((id) => ids.includes(id)),
					),
					"The deeds of this home changed. Open it again.",
				);
				for (const [position, t] of x.transfers.entries()) {
					const [saved] = await tx
						.update(titleTransfers)
						.set({ position, revision: t.revision + 1 })
						.where(
							and(
								allowed,
								eq(titleTransfers.id, t.id),
								eq(titleTransfers.propertyId, x.propertyId),
								eq(titleTransfers.revision, t.revision),
							),
						)
						.returning({ id: titleTransfers.id });
					ensure(saved);
				}
				return done("property", x.propertyId);
			}
			case "name": {
				await home(x.propertyId);
				const keys = [nameKey(x.name), nameKey(x.other)].sort();
				ensure(
					keys[0] && keys[1] && keys[0] !== keys[1],
					"Give two different names.",
				);
				const [self] = await tx
					.select({
						name: association.displayName,
						legal: association.legalName,
					})
					.from(association)
					.where(allowed);
				ensure(
					x.propertyId ||
						[x.name, x.other].some(
							(name) =>
								isOrganization(name) ||
								name === self?.name ||
								name === self?.legal,
						),
					"Only the name of an organization holds for every home.",
				);
				const [saved] = await tx
					.insert(ownershipNames)
					.values({
						...author,
						propertyId: x.propertyId,
						name: x.name,
						other: x.other,
						key: keys.join(" | "),
						same: x.same,
					})
					.onConflictDoUpdate({
						target: [ownershipNames.propertyId, ownershipNames.key],
						// A person's answer stays when the batch that first gave it goes.
						set: { ...author, same: x.same, runId: null },
						setWhere: allowed,
					})
					.returning({ id: ownershipNames.id });
				ensure(saved);
				return done("ownership_name", saved.id);
			}
			case "forget": {
				const [gone] = await tx
					.delete(ownershipNames)
					.where(and(allowed, eq(ownershipNames.id, x.id)))
					.returning({ id: ownershipNames.id });
				ensure(gone);
				return done("ownership_name", gone.id);
			}
			case "instrument": {
				const { action: _action, existing, refersTo, ...values } = x;
				past(values.recordedOn);
				await document(values.documentId);
				await home(values.propertyId);
				const [land] = values.parcelId
					? await tx
							.select({ id: parcels.id })
							.from(parcels)
							.where(and(allowed, eq(parcels.id, values.parcelId)))
					: [];
				ensure(!values.parcelId || land);
				const named = refersTo.length
					? await tx
							.select({ id: instruments.id })
							.from(instruments)
							.where(and(allowed, inArray(instruments.id, refersTo)))
					: [];
				ensure(
					named.length === refersTo.length &&
						!refersTo.some((id) => id === existing?.id),
				);
				const keyed = {
					...values,
					instrumentKey:
						(values.instrument && referenceKey(values.instrument)) || null,
					bookKey: (values.book && referenceKey(values.book)) || null,
				};
				const [twin] = keyed.instrumentKey
					? await tx
							.select({ id: instruments.id })
							.from(instruments)
							.where(
								and(
									allowed,
									eq(instruments.instrumentKey, keyed.instrumentKey),
								),
							)
					: [];
				ensure(
					!twin || twin.id === existing?.id,
					"The register already has this instrument number.",
				);
				const [saved] = existing
					? await tx
							.update(instruments)
							.set({ ...keyed, revision: existing.revision + 1 })
							.where(
								and(
									allowed,
									eq(instruments.id, existing.id),
									eq(instruments.revision, existing.revision),
								),
							)
							.returning({ id: instruments.id })
					: await tx
							.insert(instruments)
							.values({ ...author, ...keyed })
							.returning({ id: instruments.id });
				ensure(saved);
				await tx
					.delete(instrumentLinks)
					.where(and(allowed, eq(instrumentLinks.instrumentId, saved.id)));
				if (refersTo.length)
					await tx
						.insert(instrumentLinks)
						.values(
							refersTo.map((id) => ({ instrumentId: saved.id, refersTo: id })),
						);
				return done("recorded_instrument", saved.id);
			}
			case "parcel": {
				await home(x.propertyId);
				const values = {
					number: x.number,
					key: parcelKey(x.number),
					propertyId: x.propertyId,
					common: !x.propertyId,
					lot: x.lot,
					label: x.label,
				};
				const [twin] = await tx
					.select({ id: parcels.id })
					.from(parcels)
					.where(and(allowed, eq(parcels.key, values.key)));
				ensure(
					!twin || twin.id === x.id,
					"This parcel number is already on record.",
				);
				const [saved] = x.id
					? await tx
							.update(parcels)
							.set(values)
							.where(and(allowed, eq(parcels.id, x.id)))
							.returning({ id: parcels.id })
					: await tx
							.insert(parcels)
							.values({ ...author, ...values })
							.returning({ id: parcels.id });
				ensure(saved);
				return done("parcel", saved.id);
			}
			case "entity": {
				const { action: _action, revision, ...values } = x;
				past(values.formedOn);
				const [before] = await tx
					.select()
					.from(entityRecord)
					.where(allowed)
					.for("update");
				ensure((before?.revision ?? 0) === revision);
				if (!before)
					await tx.insert(entityRecord).values({ ...author, ...values });
				else
					await tx
						.update(entityRecord)
						.set({
							...values,
							revision: revision + 1,
							// Nobody has checked a new address yet.
							...(before.serviceAddress !== values.serviceAddress && {
								confirmedOn: null,
								confirmedBy: null,
							}),
						})
						.where(allowed);
				return done("entity_record", "association");
			}
			case "confirm": {
				const [saved] = await tx
					.update(entityRecord)
					.set({
						confirmedOn: ok.today,
						confirmedBy: a.userId,
						revision: x.revision + 1,
					})
					.where(
						and(
							allowed,
							eq(entityRecord.revision, x.revision),
							sql`${entityRecord.serviceAddress} is not null`,
						),
					)
					.returning({ id: entityRecord.singleton });
				ensure(saved);
				return done("entity_record", "association");
			}
			case "filing": {
				const { action: _action, ...values } = x;
				past(values.filedOn);
				await document(values.documentId);
				const [twin] = await tx
					.select({ id: entityFilings.id })
					.from(entityFilings)
					.where(
						and(
							allowed,
							eq(entityFilings.filedOn, values.filedOn),
							or(
								values.number
									? eq(entityFilings.number, values.number)
									: undefined,
								and(
									isNull(entityFilings.number),
									eq(entityFilings.kind, values.kind),
								),
							),
						),
					);
				ensure(!twin, "This filing is already on record.");
				const [saved] = await tx
					.insert(entityFilings)
					.values({ ...author, ...values })
					.returning({ id: entityFilings.id });
				return done("entity_filing", saved.id);
			}
		}
	});
}

// The public records of a period for a package of records. Parcels and the
// association's own record have no day and are always part of it.
export async function ownershipRecords(
	tx: Reader,
	a: Actor,
	{ from, through }: { from: string; through: string },
	limit: number,
) {
	const rule = view(a);
	const homes = await readTitles(tx, () => rule);
	const transfers = homes.flatMap((h) =>
		h.transfers
			.filter((t) => t.day >= from && t.day <= through)
			.map((t) => ({ home: h.id, ...t })),
	);
	const chosen = transfers.map((t) => t.id);
	return {
		homes: homes.map(({ id, lot, street, status }) => ({
			id,
			lot,
			street,
			status,
		})),
		transfers,
		decisions: await tx
			.select()
			.from(titleDecisions)
			.where(and(rule, inArray(titleDecisions.transferId, chosen)))
			.orderBy(asc(titleDecisions.createdAt))
			.limit(limit),
		changes: await tx
			.select({
				decisionId: titleDecisionLinks.decisionId,
				transferId: titleDecisionLinks.transferId,
				change: titleDecisionLinks.change,
				home: links.propertyId,
				person: people.name,
				role: links.role,
				startsOn: links.startsOn,
				endsOn: links.endsOn,
			})
			.from(titleDecisionLinks)
			.innerJoin(
				titleDecisions,
				eq(titleDecisions.id, titleDecisionLinks.decisionId),
			)
			.innerJoin(links, eq(links.id, titleDecisionLinks.relationshipId))
			.leftJoin(people, eq(people.id, links.personId))
			.where(and(rule, inArray(titleDecisions.transferId, chosen)))
			.limit(limit),
		parcels: await tx
			.select()
			.from(parcels)
			.where(rule)
			.orderBy(asc(parcels.number))
			.limit(limit),
		rolls: await tx
			.select()
			.from(assessments)
			.where(
				and(
					rule,
					sql`${assessments.year} between ${Number(from.slice(0, 4))} and ${Number(through.slice(0, 4))}`,
				),
			)
			.orderBy(asc(assessments.year), asc(assessments.row))
			.limit(limit),
		names: await tx
			.select()
			.from(ownershipNames)
			.where(rule)
			.orderBy(asc(ownershipNames.createdAt), asc(ownershipNames.id))
			.limit(limit),
		references: await tx
			.select({
				document: instrumentLinks.instrumentId,
				refersTo: instrumentLinks.refersTo,
			})
			.from(instrumentLinks)
			.innerJoin(instruments, eq(instruments.id, instrumentLinks.instrumentId))
			.where(
				and(
					rule,
					sql`${instruments.recordedOn} between ${from}::date and ${through}::date`,
				),
			)
			.orderBy(asc(instrumentLinks.instrumentId), asc(instrumentLinks.refersTo))
			.limit(limit),
		instruments: await tx
			.select()
			.from(instruments)
			.where(
				and(
					rule,
					sql`${instruments.recordedOn} between ${from}::date and ${through}::date`,
				),
			)
			.orderBy(asc(instruments.recordedOn), asc(instruments.id))
			.limit(limit),
		association: await tx.select().from(entityRecord).where(rule),
		filings: await tx
			.select()
			.from(entityFilings)
			.where(
				and(
					rule,
					sql`${entityFilings.filedOn} between ${from}::date and ${through}::date`,
				),
			)
			.orderBy(asc(entityFilings.filedOn), asc(entityFilings.id))
			.limit(limit),
	};
}
