import { eq, sql } from "drizzle-orm";
import { accessGrants as grants, sessionOffice } from "#/db/schema";
import { PublicError } from "#/lib/public-error";
import { type Actor, assigned, serves, signedIn } from "./access-sql.server";

export {
	type Actor,
	active,
	assigned,
	can,
	canQueued,
	type JobActor,
	publicSiteEnabled,
	type Scope,
	under,
	verified,
} from "./access-sql.server";
export async function requireActor(headers: Headers): Promise<Actor> {
	const { verifiedSession } = await import("#/lib/auth");
	const current = await verifiedSession(headers);
	if (!current) throw new PublicError("Sign in required");
	return actingAs({ userId: current.user.id, sessionId: current.session.id });
}
/** The actor of a session, with the office or offices it acts for. */
export async function actingAs(person: {
	userId: string;
	sessionId: string;
}): Promise<Actor> {
	const { db } = await import("#/db");
	return readActor(db, person);
}
export async function readActor(
	db: Pick<typeof import("#/db")["db"], "select">,
	person: { userId: string; sessionId: string },
): Promise<Actor> {
	const [chosen] = await db
		.select({
			officeId: sessionOffice.officeId,
			any: sql<
				string | null
			>`(select place.id from office place where ${serves(person.userId, sql`place.id`)} order by place.title,place.id limit 1)`,
		})
		.from(sessionOffice)
		.where(
			sql`${eq(sessionOffice.sessionId, person.sessionId)} and ${signedIn(person)}`,
		);
	if (!chosen) return person;
	if (chosen.officeId) return { ...person, officeId: chosen.officeId };
	// Every office has ended. The personal account remains.
	if (!chosen.any) return { ...person, lapsed: true };
	const every = { ...person, officeId: chosen.any, seats: [] };
	const seats = await db
		.select({
			officeId: sql<string>`${grants.officeId}`,
			action: grants.action,
			propertyId: grants.propertyId,
			mailboxId: grants.mailboxId,
		})
		.from(grants)
		.where(assigned(every));
	return { ...every, seats };
}
