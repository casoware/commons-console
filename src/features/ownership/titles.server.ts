import {
	and,
	asc,
	eq,
	isNull,
	or,
	type SQL,
	type SQLWrapper,
	sql,
} from "drizzle-orm";
import {
	propertyRelationships as links,
	migrationRuns,
	migrationSources,
	ownershipNames,
	people,
	properties,
	titleDecisions,
	titleSources,
	titleTransfers,
} from "#/db/schema";
import { currentLink, type Database } from "../properties/access.server";
import {
	combine,
	examine,
	inOrder,
	type Neighbor,
	type RosterOwner,
	type Source,
} from "./chain";
import { referenceKey } from "./model";
import { judge } from "./names";

export type Reader = Pick<Database, "select" | "$with" | "with">;
// The record of title and the roster of every home the rule lets through. The
// rule takes the property of each row, so a grant for one home shows one home.
export async function readTitles(
	db: Reader,
	rule: (propertyId: SQLWrapper) => SQL<boolean>,
	only?: string[],
) {
	// A deed can cover several homes, so each home is read beside the others that
	// the rule shows, and the ones asked for are picked at the end.
	const scope = rule;
	const homes = await db
		.select({
			id: properties.id,
			lot: properties.lotId,
			street: properties.streetAddress,
			status: properties.status,
			mailing: properties.mailingAddress,
		})
		.from(properties)
		.where(scope(properties.id))
		.orderBy(asc(properties.id));
	const transfers = await db
		.select({
			id: titleTransfers.id,
			propertyId: titleTransfers.propertyId,
			kind: titleTransfers.kind,
			position: titleTransfers.position,
			revision: titleTransfers.revision,
		})
		.from(titleTransfers)
		.where(scope(titleTransfers.propertyId))
		.orderBy(asc(titleTransfers.id));
	const sources = await db
		.select({
			transferId: titleSources.transferId,
			run: titleSources.runId,
			sourceId: titleSources.sourceId,
			row: titleSources.row,
			at: migrationRuns.createdAt,
			file: migrationSources.label,
			basis: titleSources.basis,
			recordedOn: titleSources.recordedOn,
			deedOn: titleSources.deedOn,
			closedOn: titleSources.closedOn,
			contractOn: titleSources.contractOn,
			cents: titleSources.cents,
			instrument: titleSources.instrument,
			book: titleSources.book,
			grantors: titleSources.grantors,
			grantees: titleSources.grantees,
			mailing: titleSources.mailing,
			kind: titleSources.kind,
			stated: titleSources.stated,
			chosen: titleSources.chosen,
			newHome: titleSources.newHome,
			memo: titleSources.memo,
		})
		.from(titleSources)
		.innerJoin(titleTransfers, eq(titleTransfers.id, titleSources.transferId))
		.innerJoin(migrationRuns, eq(migrationRuns.id, titleSources.runId))
		.innerJoin(migrationSources, eq(migrationSources.id, titleSources.sourceId))
		.where(scope(titleTransfers.propertyId))
		.orderBy(asc(migrationRuns.createdAt), asc(titleSources.row));
	const roster = await db
		.select({
			id: links.id,
			propertyId: links.propertyId,
			personId: people.id,
			name: people.name,
			kind: people.kind,
			startsOn: links.startsOn,
			email: people.email,
			phone: people.phone,
			mailing: people.mailingAddress,
			current: sql<boolean>`${currentLink}`,
		})
		.from(links)
		.innerJoin(people, eq(people.id, links.personId))
		.where(and(scope(links.propertyId), eq(links.role, "owner")))
		.orderBy(asc(links.startsOn), asc(people.name), asc(links.id));
	const decisions = await db
		.select({
			propertyId: titleDecisions.propertyId,
			transferId: titleDecisions.transferId,
			action: titleDecisions.action,
			reason: titleDecisions.reason,
			at: titleDecisions.createdAt,
		})
		.from(titleDecisions)
		.innerJoin(migrationRuns, eq(migrationRuns.id, titleDecisions.runId))
		.where(scope(titleDecisions.propertyId))
		.orderBy(asc(migrationRuns.createdAt));
	// Named once: a second copy of the rule makes the database work it out again.
	const shown = db
		.$with("shown")
		.as(
			db
				.select({ id: properties.id })
				.from(properties)
				.where(scope(properties.id)),
		);
	const names = await db
		.with(shown)
		.select({
			id: ownershipNames.id,
			home: ownershipNames.propertyId,
			name: ownershipNames.name,
			other: ownershipNames.other,
			same: ownershipNames.same,
		})
		.from(ownershipNames)
		// A name that holds for every home is an organization, never a resident.
		.where(
			or(
				sql`${ownershipNames.propertyId} in (select id from ${shown})`,
				and(
					isNull(ownershipNames.propertyId),
					sql`exists(select 1 from ${shown})`,
				),
			),
		)
		.orderBy(asc(ownershipNames.createdAt), asc(ownershipNames.id));
	const group = <T>(rows: T[], key: (row: T) => string) => {
		const map = new Map<string, T[]>();
		for (const row of rows) {
			const list = map.get(key(row));
			if (list) list.push(row);
			else map.set(key(row), [row]);
		}
		return map;
	};
	const bySource = group(sources, (s) => s.transferId);
	const byHome = group(transfers, (t) => t.propertyId);
	const owners = group(roster, (r) => r.propertyId);
	const decided = group(decisions, (d) => d.propertyId);
	const merged = new Map(
		homes.map((home) => [
			home.id,
			(byHome.get(home.id) ?? []).map(({ id, kind, position, revision }) => {
				const from = bySource.get(id) ?? [];
				const facts = from.map(
					(s): Source => ({ ...s, order: +s.at * 10000 + s.row }),
				);
				return {
					...combine(id, kind, facts, position),
					revision,
					sources: from,
				};
			}),
		]),
	);
	// The homes of each reference. Two homes with one are on the same deed.
	const references = group(
		[...merged].flatMap(([home, list]) =>
			list.flatMap((t) =>
				[
					...new Set(
						[t.instrument, t.book].flatMap((r) =>
							r
								? [
										`${(t.recorded?.value ?? t.day).slice(0, 4)} ${referenceKey(r)}`,
									]
								: [],
						),
					),
				].map((reference) => ({ home, reference, id: t.id })),
			),
		),
		(r) => r.reference,
	);
	const neighbors = new Map<string, Neighbor[]>();
	const beside = (home: string) => {
		const list = neighbors.get(home) ?? [];
		neighbors.set(home, list);
		return list;
	};
	for (const list of references.values())
		for (const mine of list)
			for (const r of list)
				if (r.home !== mine.home)
					beside(mine.home).push({
						transfer: mine.id,
						home: r.home,
						names: [
							...(owners.get(r.home) ?? []).map((o) => o.name),
							...(merged.get(r.home) ?? [])
								.filter((t) => t.id !== r.id)
								.flatMap((t) => t.grantees),
						],
					});
	const wanted = only ? homes.filter((h) => only.includes(h.id)) : homes;
	return wanted.map((home) => {
		const answers = names.filter((n) => !n.home || n.home === home.id);
		const current: (RosterOwner & {
			email: string | null;
			phone: string | null;
			mailing: string | null;
		})[] = owners.get(home.id)?.filter((r) => r.current) ?? [];
		const list = merged.get(home.id) ?? [];
		const title = examine(list, current, {
			past: owners.get(home.id)?.flatMap((r) => (r.current ? [] : [r.name])),
			answers,
			neighbors: neighbors.get(home.id),
		});
		const { chain } = inOrder(
			list,
			judge(answers, [
				current.map((r) => r.name),
				...list.flatMap((t) => [t.grantees, t.grantors]),
			]),
		);
		// The newest answer about the newest deed.
		const decision =
			decided
				.get(home.id)
				?.filter(
					(d) => d.transferId === title.last?.id && d.action !== "history",
				)
				.at(-1) ?? null;
		const pending = title.state === "differs" && !!title.proposal && !decision;
		// Keeping the roster also settles what older deeds say, until a later file
		// adds to them.
		const settled =
			decision?.action === "kept" &&
			chain.every((t) => t.sources.every((s) => s.at <= decision.at));
		return {
			...home,
			// What people said about the names here, and the names that hold
			// everywhere.
			names: answers,
			transfers: chain,
			roster: current,
			title,
			decision,
			pending,
			history:
				(title.former.length > 0 || title.corrections.length > 0) && !settled,
		};
	});
}
export type HomeTitle = Awaited<ReturnType<typeof readTitles>>[number];
