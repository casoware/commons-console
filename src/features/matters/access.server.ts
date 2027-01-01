import { type SQLWrapper, sql } from "drizzle-orm";
import {
	type Actor,
	can,
	elevated,
	reaches,
	verified,
} from "../access/access-sql.server";
import { today } from "../properties/access.server";
import { debts } from "./input";

// Somebody named on a matter opens it whatever office they hold. Their account
// must still have authority beyond a home, so it has a second factor, and the
// matter closes to them when that authority ends.
const party = (a: Actor, writes = false) =>
	sql<boolean>`(mt.id in (select p.matter_id from matter_party p where p.user_id=${a.userId} and p.revoked_at is null
 and (p.ends_on is null or p.ends_on>${today}) and ${writes ? sql`p.may_write` : sql`true`}) and ${verified(a)} and ${elevated(a.userId)})`;
// The offices a matter is for. What it says about a debt needs the right to see
// the accounts, and what it says about a home or person the right to see those.
const staff = (a: Actor) => {
	const reach = a.officeId
		? sql`(${reaches(a, "matters.view", sql`mt.office_id`)} or mt.sensitivity='officers')`
		: sql`mt.sensitivity in ('board','officers')`;
	return sql<boolean>`(${can(a, "matters.view")} and ${reach}
 and (mt.kind not in (${sql.join(
		debts.map((kind) => sql`${kind}`),
		sql`,`,
 )}) or ${can(a, "accounting.view")})
 and (${can(a, "properties.view")} or not exists(select 1 from matter_subject x where x.matter_id=mt.id and x.removed_at is null and num_nonnulls(x.property_id,x.person_id)>0)))`;
};
// Each rule is a list of matters, so the database works it out once.
const among = (id: string | SQLWrapper, rule: SQLWrapper) =>
	sql<boolean>`${typeof id === "string" ? sql`${id}::uuid` : id} in (select mt.id from matter mt where ${rule})`;
export const readable = (a: Actor, id: string | SQLWrapper) =>
	among(id, sql`(${staff(a)} or ${party(a)})`);
// Adds to the log. An outside party does this and nothing else.
export const writable = (a: Actor, id: string | SQLWrapper) =>
	among(
		id,
		sql`((${can(a, "matters.manage")} and ${staff(a)}) or ${party(a, true)})`,
	);
export const manageable = (a: Actor, id: string | SQLWrapper) =>
	among(
		id,
		sql`(${can(a, "matters.manage")} and (${staff(a)} or ${party(a, true)}))`,
	);
// Whether the person can add to any matter, before they pick one.
export const writesAny = (a: Actor) =>
	sql<boolean>`(${can(a, "matters.manage")} or exists(select 1 from matter mt where ${party(a, true)}))`;
export const readsAny = (a: Actor) =>
	sql<boolean>`(${can(a, "matters.view")} or exists(select 1 from matter mt where ${party(a)}))`;
