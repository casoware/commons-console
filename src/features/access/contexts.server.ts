import { and, eq, or, type SQL, type SQLWrapper, sql } from "drizzle-orm";
import type { db } from "#/db";
import {
	accessGrants as grants,
	offices,
	session,
	sessionOffice,
} from "#/db/schema";
import { today } from "../properties/access.server";
import {
	type Actor,
	assigned,
	inForce,
	serves,
	verified,
} from "./access-sql.server";
import { type Context, type ContextRights, contexts } from "./contexts";
import { levelNow } from "./levels.server";

type Reader = Pick<typeof db, "select" | "selectDistinct">;
export const officeMembership = (actor: Actor) =>
	serves(actor.userId, offices.id);

type Person = string | SQLWrapper;
// Whether somebody has a context at this moment, for any account.
const has: Record<Context, (person: Person) => SQL> = {
	board: (person) =>
		sql`exists(select 1 from office held where ${serves(person, sql`held.id`)})`,
	// A claim for a home is made and followed in the personal account.
	homeowner: (person) =>
		sql`(exists(select 1 from access_grant home where home.user_id=${person} and home.role in ('owner','resident') and ${inForce("home")})
 or exists(select 1 from home_invitation claim where claim.user_id=${person} and claim.approved_at is null and claim.revoked_at is null and claim.expires_on>${today}))`,
	administrator: (person) =>
		sql`(exists(select 1 from access_grant own where own.user_id=${person} and own.role not in ('owner','resident') and ${inForce("own")})
 or exists(select 1 from association nominee where nominee.administrator_id=${person} and nominee.accepted_at is null))`,
};
/** The contexts somebody has, in the order of `contexts`. */
export const contextsOf = (person: Person) =>
	sql<Context[]>`to_jsonb(array_remove(array[${sql.join(
		contexts.map((c) => sql`case when ${has[c](person)} then ${c}::text end`),
		sql`,`,
	)}],null))`;
/**
 * What somebody starts as: what they chose, as long as they have it. Otherwise
 * a superuser starts as that, somebody in office as board member and everybody
 * else as homeowner. `currentContext` leaves out a home that nobody has.
 */
export const startsAs = (person: Person) => sql<Context>`(select case
 when start.chosen is not null and start.held ? start.chosen then start.chosen
 when start.level='superuser' then 'administrator'
 when start.held ? 'board' then 'board'
 when start.held ? 'homeowner' or not start.held ? 'administrator' then 'homeowner'
 else 'administrator' end
 from (select ${contextsOf(person)} as held, ${levelNow(person)} as level,
 (select case setting.acting_as when 'every' then 'board' else setting.acting_as end from personal_setting setting where setting.user_id=${person}) as chosen) as start)`;

// What the person could work as, with the rights of each. Every row is a
// grant in force at this moment.
export async function contextRights(reader: Reader, actor: Actor) {
	const person = { userId: actor.userId };
	const rows = await reader
		.selectDistinct({
			context: sql<Context>`case when ${grants.officeId} is not null then 'board'
 when ${grants.role} in ('owner','resident') then 'homeowner' else 'administrator' end`,
			action: grants.action,
		})
		.from(grants)
		.where(
			and(
				verified(actor),
				or(assigned(person), assigned({ ...person, officeId: "any" }, true)),
			),
		)
		.orderBy(sql`2`);
	const [also] = await reader
		.select({
			held: contextsOf(actor.userId),
		})
		.from(sql`(values(1)) as person`)
		.where(verified(actor));
	const rights: ContextRights = {};
	for (const context of also?.held ?? []) rights[context] = [];
	for (const { context, action } of rows) {
		rights[context] ??= [];
		rights[context].push(action);
	}
	return rights;
}
/**
 * Lets a new session start as it should. Nothing here gives a right: `verified`
 * and `can` decide at every request.
 */
export async function startSession(
	database: Pick<typeof db, "execute">,
	sessionId: string,
	userId: string,
) {
	await database.execute(sql`with start as materialized (select ${startsAs(userId)} as context),
 seated as (insert into session_office(session_id,office_id) select ${sessionId},null from start where context='board' on conflict do nothing)
 update "session" s set as_homeowner=true from start where s.id=${sessionId} and start.context='homeowner'`);
}
/** What this session works as now. */
export async function currentContext(
	reader: Reader,
	actor: Actor,
	rights?: ContextRights,
): Promise<Context> {
	if (actor.officeId) return "board";
	rights ??= await contextRights(reader, actor);
	if (!rights.administrator) return "homeowner";
	if (!rights.homeowner) return "administrator";
	const [row] = await reader
		.select({ home: session.asHomeowner })
		.from(session)
		.where(and(eq(session.id, actor.sessionId), verified(actor)));
	return row?.home ? "homeowner" : "administrator";
}
/** Work as something else. Only a context that the person has can be chosen. */
export async function selectContext(
	database: typeof db,
	actor: Actor,
	choice: Context,
) {
	return database.transaction(async (tx) => {
		const [current] = await tx
			.select({ id: session.id })
			.from(session)
			.where(and(eq(session.id, actor.sessionId), verified(actor)))
			.for("update");
		if (!current) return false;
		if (choice === "board") {
			const [selected] = await tx
				.select({ id: offices.id })
				.from(offices)
				.where(and(verified(actor), officeMembership(actor)))
				.limit(1);
			if (!selected) return false;
			await tx
				.insert(sessionOffice)
				.values({ officeId: null, sessionId: actor.sessionId })
				.onConflictDoUpdate({
					target: sessionOffice.sessionId,
					set: { officeId: null },
				});
			return true;
		}
		const rights = await contextRights(tx, actor);
		// Everybody has a personal account, if only to claim a home.
		if (choice === "administrator" && !rights.administrator) return false;
		await tx
			.update(session)
			.set({ asHomeowner: choice === "homeowner" })
			.where(and(eq(session.id, actor.sessionId), verified(actor)));
		await tx
			.delete(sessionOffice)
			.where(
				and(eq(sessionOffice.sessionId, actor.sessionId), verified(actor)),
			);
		return true;
	});
}
