import { and, asc, eq, isNull, type SQL, sql } from "drizzle-orm";
import {
	payableAuthority as authority,
	payables as bills,
	vendorConflicts as conflicts,
	payableHistory as events,
	accessGrants as grants,
	offices,
} from "#/db/schema";
import { type Actor, assigned } from "../access/access-sql.server";
import type { Tx } from "./rights.server";

// The person entered, changed or submitted the bill. It goes by the account,
// so a second office makes nobody a second person.
export const prepared = (a: Actor) =>
	sql<boolean>`${bills.id} in (select ${events.payableId} from ${events} where ${events.actorId}=${a.userId} and ${events.action} in ('draft','edit','submit'))`;
const conflicted = (a: Actor) =>
	sql<boolean>`coalesce(${bills.vendorId} in (select ${conflicts.vendorId} from ${conflicts} where ${conflicts.userId}=${a.userId} and ${conflicts.resolvedAt} is null),false)`;

/** The limits this person may use, and what ties them to a bill in review. */
export async function standing(tx: Tx, a: Actor, scope: SQL<boolean>) {
	const limits = await tx
		.select({
			office: offices.title,
			maximum: authority.maximum,
			allowPreparer: sql<boolean>`coalesce(${authority.allowPreparer},false)`,
			enabled: sql<boolean>`coalesce(${authority.enabled},false)`,
		})
		.from(grants)
		.leftJoin(authority, eq(authority.grantId, grants.id))
		.leftJoin(offices, eq(offices.id, grants.officeId))
		.where(
			and(
				scope,
				eq(grants.action, "accounting.approve"),
				isNull(grants.propertyId),
				isNull(grants.mailboxId),
				assigned(a),
			),
		)
		.orderBy(asc(offices.title), asc(grants.id));
	const facts = (id?: string) =>
		tx
			.select({
				id: bills.id,
				claimed: sql<boolean>`${bills.claimantId} is not distinct from ${a.userId}::text`,
				conflict: conflicted(a),
				prepared: prepared(a),
			})
			.from(bills)
			.where(
				and(
					scope,
					eq(bills.state, "review"),
					id ? eq(bills.id, id) : undefined,
				),
			);
	return { limits, facts };
}
