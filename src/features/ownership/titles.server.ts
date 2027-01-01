import { and, asc, eq, inArray, type SQL, type SQLWrapper } from "drizzle-orm";
import {
	propertyRelationships as links,
	migrationRuns,
	migrationSources,
	people,
	properties,
	titleDecisions,
	titleSources,
	titleTransfers,
} from "#/db/schema";
import { currentLink, type Database } from "../properties/access.server";
import {
	byDay,
	combine,
	examine,
	type RosterOwner,
	type Source,
} from "./chain";

type Reader = Pick<Database, "select">;
// The record of title and the roster of every home the rule lets through. The
// rule takes the property of each row, so a grant for one home shows one home.
export async function readTitles(
	db: Reader,
	rule: (propertyId: SQLWrapper) => SQL<boolean>,
	only?: string[],
) {
	const scope = (column: SQLWrapper) =>
		and(
			rule(column),
			only ? inArray(column as typeof properties.id, only) : undefined,
		);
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
			closedOn: titleSources.closedOn,
			contractOn: titleSources.contractOn,
			cents: titleSources.cents,
			instrument: titleSources.instrument,
			book: titleSources.book,
			grantors: titleSources.grantors,
			grantees: titleSources.grantees,
			mailing: titleSources.mailing,
			kind: titleSources.kind,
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
		})
		.from(links)
		.innerJoin(people, eq(people.id, links.personId))
		.where(and(scope(links.propertyId), eq(links.role, "owner"), currentLink))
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
	return homes.map((home) => {
		const chain = (byHome.get(home.id) ?? [])
			.map(({ id, kind, revision }) => {
				const from = bySource.get(id) ?? [];
				const facts = from.map(
					(s): Source => ({ ...s, order: +s.at * 10000 + s.row }),
				);
				return { ...combine(id, kind, facts), revision, sources: from };
			})
			.sort(byDay);
		const current: (RosterOwner & {
			email: string | null;
			phone: string | null;
			mailing: string | null;
		})[] = owners.get(home.id) ?? [];
		const title = examine(chain, current);
		// The newest answer about the newest deed.
		const decision =
			decided
				.get(home.id)
				?.filter((d) => d.transferId === title.last?.id)
				.at(-1) ?? null;
		return {
			...home,
			transfers: chain,
			roster: current,
			title,
			decision,
			pending: title.state === "differs" && !!title.proposal && !decision,
		};
	});
}
export type HomeTitle = Awaited<ReturnType<typeof readTitles>>[number];
