import { and, eq, or, sql } from "drizzle-orm";
import type { db } from "#/db";
import {
	association,
	accessGrants as grants,
	invitations,
	offices,
	session,
	sessionOffice,
} from "#/db/schema";
import { today } from "../properties/access.server";
import { type Actor, assigned, serves, verified } from "./access-sql.server";
import type { Context, ContextRights } from "./contexts";

type Reader = Pick<typeof db, "select" | "selectDistinct">;
export const officeMembership = (actor: Actor) =>
	serves(actor.userId, offices.id);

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
			office: sql<boolean>`exists(select 1 from ${offices} where ${officeMembership(actor)})`,
			// A claim for a home is made and followed in the personal account.
			invited: sql<boolean>`exists(select 1 from ${invitations} where ${invitations.userId}=${actor.userId}
 and ${invitations.approvedAt} is null and ${invitations.revokedAt} is null and ${invitations.expiresOn}>${today})`,
			nominee: sql<boolean>`exists(select 1 from ${association} where ${association.administratorId}=${actor.userId} and ${association.acceptedAt} is null)`,
		})
		.from(sql`(values(1)) as person`)
		.where(verified(actor));
	const rights: ContextRights = {};
	if (also?.office) rights.board = [];
	if (also?.invited) rights.homeowner = [];
	if (also?.nominee) rights.administrator = [];
	for (const { context, action } of rows) {
		rights[context] ??= [];
		rights[context].push(action);
	}
	return rights;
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
