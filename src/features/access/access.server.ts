import { eq, sql } from "drizzle-orm";
import { sessionOffice } from "#/db/schema";
import { PublicError } from "#/lib/public-error";
import { type Actor, signedIn } from "./access-sql.server";

export {
	type Actor,
	active,
	assigned,
	can,
	canQueued,
	type JobActor,
	publicSiteEnabled,
	type Scope,
	verified,
} from "./access-sql.server";
export async function requireActor(headers: Headers): Promise<Actor> {
	const { verifiedSession } = await import("#/lib/auth");
	const current = await verifiedSession(headers);
	if (!current) throw new PublicError("Sign in required");
	const { db } = await import("#/db");
	const actor = { userId: current.user.id, sessionId: current.session.id };
	const [selection] = await db
		.select({ officeId: sessionOffice.officeId })
		.from(sessionOffice)
		.where(
			sql`${eq(sessionOffice.sessionId, actor.sessionId)} and ${signedIn(actor)}`,
		);
	return { ...actor, ...selection };
}
