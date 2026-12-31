import { sql } from "drizzle-orm";

export type Actor = { userId: string; sessionId: string; officeId?: string };

export async function requireActor(headers: Headers): Promise<Actor> {
	const { verifiedSession } = await import("#/lib/auth");
	const current = await verifiedSession(headers);
	if (!current) throw new Error("Sign in required");
	return { userId: current.user.id, sessionId: current.session.id };
}

export function verified(actor: Actor) {
	return sql<boolean>`exists(select 1 from "session" s join "user" u on u.id=s.user_id
 where s.id=${actor.sessionId} and s.user_id=${actor.userId} and s.expires_at>statement_timestamp()
 and s.factor_verified and u.email_verified and u.two_factor_enabled)`;
}
