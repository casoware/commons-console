import { createServerFn } from "@tanstack/react-start";
import { getRequestHeaders } from "@tanstack/react-start/server";

export const getSignInState = createServerFn({ method: "GET" }).handler(
	async () => {
		const { signInState } = await import("#/lib/auth");
		return signInState(getRequestHeaders());
	},
);

export const getAccountSettings = createServerFn({ method: "GET" }).handler(
	async () => {
		const { verifiedSession, availableProviders } = await import("#/lib/auth");
		const current = await verifiedSession(getRequestHeaders());
		if (!current) throw new Error("UNAUTHORIZED");
		const { db } = await import("#/db");
		const { account, session } = await import("#/db/schema");
		const { and, eq, gt, ne, count } = await import("drizzle-orm");
		const linked = await db
			.select({ provider: account.providerId })
			.from(account)
			.where(eq(account.userId, current.user.id));
		const [sessions] = await db
			.select({ count: count() })
			.from(session)
			.where(
				and(
					eq(session.userId, current.user.id),
					ne(session.id, current.session.id),
					gt(session.expiresAt, new Date()),
				),
			);
		return {
			otherSessions: sessions.count,
			providers: availableProviders.map((provider) => ({
				provider,
				linked: linked.some((row) => row.provider === provider),
			})),
		};
	},
);

export const getCurrentUser = createServerFn({ method: "GET" }).handler(
	async () => {
		const { verifiedSession } = await import("#/lib/auth");
		const current = await verifiedSession(getRequestHeaders());
		if (!current) return null;
		const { id, name, email } = current.user;
		return { id, name, email };
	},
);
