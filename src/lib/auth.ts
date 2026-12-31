import { betterAuth } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import {
	APIError,
	createAuthMiddleware,
	getSessionFromCtx,
} from "better-auth/api";
import { twoFactor } from "better-auth/plugins/two-factor";
import { tanstackStartCookies } from "better-auth/tanstack-start";
import { and, eq, exists, gt, isNull, sql } from "drizzle-orm";
import { db } from "#/db";
import {
	twoFactor as factors,
	recoveries,
	session,
	user,
	verification,
} from "#/db/schema";
import { env } from "#/env";
import { renderPasswordEmail } from "#/integrations/email/password.server";
import { getApplicationEmail } from "./email.server";

const socialProviders = {
	...(env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET
		? {
				google: {
					clientId: env.GOOGLE_CLIENT_ID,
					clientSecret: env.GOOGLE_CLIENT_SECRET,
					disableSignUp: true,
				},
			}
		: {}),
	...(env.FACEBOOK_CLIENT_ID && env.FACEBOOK_CLIENT_SECRET
		? {
				facebook: {
					clientId: env.FACEBOOK_CLIENT_ID,
					clientSecret: env.FACEBOOK_CLIENT_SECRET,
					disableSignUp: true,
				},
			}
		: {}),
};
export const availableProviders = Object.keys(socialProviders) as (
	| "google"
	| "facebook"
)[];

const publicPaths = new Set([
	"/get-session",
	"/sign-out",
	"/sign-in/email",
	"/sign-in/social",
	"/callback/:id",
	"/request-password-reset",
	"/reset-password",
	"/two-factor/verify-totp",
	"/two-factor/verify-backup-code",
	"/error",
]);
const protectedPaths = new Set([
	"/list-sessions",
	"/revoke-session",
	"/revoke-other-sessions",
	"/revoke-sessions",
	"/link-social",
	"/list-accounts",
	"/two-factor/generate-backup-codes",
]);
function deny(): never {
	throw new APIError("FORBIDDEN", { message: "Sign-in required." });
}

// Only the exact session that submitted a valid factor can access application
// data. A social login, or another tab enrolling the user, is insufficient.
async function isVerified(token: string) {
	const [row] = await db
		.select({ id: session.id })
		.from(session)
		.innerJoin(user, eq(user.id, session.userId))
		.where(
			and(
				eq(session.token, token),
				gt(session.expiresAt, sql`now()`),
				eq(session.factorVerified, true),
				eq(user.emailVerified, true),
				eq(user.twoFactorEnabled, true),
			),
		);
	return !!row;
}

export const auth = betterAuth({
	appName: "Commons Console",
	baseURL: env.APP_BASE_URL,
	secret: env.BETTER_AUTH_SECRET,
	database: drizzleAdapter(db, { provider: "pg", transaction: true }),
	verification: { storeIdentifier: "hashed" },
	emailAndPassword: {
		enabled: true,
		disableSignUp: true,
		requireEmailVerification: true,
		minPasswordLength: 12,
		revokeSessionsOnPasswordReset: true,
		resetPasswordTokenExpiresIn: 1800,
		async sendResetPassword({ user: recipient, token }, request) {
			// Keep bearer tokens out of access logs and HTTP referrers.
			const link = new URL("/", env.APP_BASE_URL);
			link.hash = new URLSearchParams({ reset: token }).toString();
			try {
				const result = await getApplicationEmail().sendEmail({
					to: [{ address: recipient.email }],
					...renderPasswordEmail({
						appName: "Commons Console",
						appBaseUrl: env.APP_BASE_URL,
						url: link.href,
					}),
				});
				if (result.outcome !== "accepted") throw new Error();
			} catch {
				// Public reset requests have the same response for every address.
				if (!request)
					throw new APIError("SERVICE_UNAVAILABLE", {
						message: "Account email unavailable.",
					});
			}
		},
		async onPasswordReset({ user: recipient }) {
			// The first emailed password setup proves control of the provisioned address.
			await db.transaction(async (tx) => {
				await tx
					.update(user)
					.set({ emailVerified: true, updatedAt: new Date() })
					.where(eq(user.id, recipient.id));
				await tx
					.update(recoveries)
					.set({ cancelledAt: new Date() })
					.where(
						and(
							eq(recoveries.targetId, recipient.id),
							isNull(recoveries.completedAt),
							isNull(recoveries.cancelledAt),
						),
					);
				await tx
					.delete(verification)
					.where(eq(verification.value, recipient.id));
			});
		},
	},
	socialProviders,
	account: {
		accountLinking: {
			enabled: true,
			disableImplicitLinking: true,
			allowDifferentEmails: false,
		},
		encryptOAuthTokens: true,
	},
	advanced: { useSecureCookies: env.NODE_ENV === "production" },
	plugins: [twoFactor({ issuer: "Commons Console" }), tanstackStartCookies()],
	logger: { disabled: true },
	user: { deleteUser: { enabled: false } },
	hooks: {
		before: createAuthMiddleware(async (ctx) => {
			if (ctx.body?.trustDevice || ctx.body?.disableSession) deny();
			if (ctx.path === "/two-factor/enable") {
				const current = await getSessionFromCtx(ctx);
				if (
					!current?.user.emailVerified ||
					current.user.twoFactorEnabled ||
					ctx.body.method === "otp"
				)
					deny();
				return;
			}
			if (publicPaths.has(ctx.path)) return;
			if (!protectedPaths.has(ctx.path)) deny();
			const current = await getSessionFromCtx(ctx);
			if (!current || !(await isVerified(current.session.token))) deny();
		}),
		after: createAuthMiddleware(async (ctx) => {
			if (
				ctx.path !== "/two-factor/verify-totp" &&
				ctx.path !== "/two-factor/verify-backup-code"
			)
				return;
			const result = ctx.context.returned;
			if (
				!result ||
				typeof result !== "object" ||
				!("token" in result) ||
				typeof result.token !== "string"
			)
				return;
			// Enrollment rotates the session, while an OAuth challenge uses the current one.
			const token = ctx.context.newSession?.session.token ?? result.token;
			const [updated] = await db
				.update(session)
				.set({ factorVerified: true })
				.where(
					and(
						eq(session.token, token),
						gt(session.expiresAt, sql`now()`),
						exists(
							db
								.select({ id: factors.id })
								.from(factors)
								.innerJoin(user, eq(factors.userId, user.id))
								.where(
									and(
										eq(factors.userId, session.userId),
										eq(factors.verified, true),
										eq(user.twoFactorEnabled, true),
										eq(user.emailVerified, true),
									),
								),
						),
					),
				)
				.returning({ id: session.id });
			if (!updated) deny();
		}),
	},
});
export async function verifiedSession(headers: Headers) {
	const current = await auth.api.getSession({ headers });
	return current && (await isVerified(current.session.token)) ? current : null;
}
export async function signInState(headers: Headers) {
	const current = await auth.api.getSession({ headers });
	const phase = !current
		? "password"
		: (await isVerified(current.session.token))
			? "ready"
			: current.user.twoFactorEnabled
				? "challenge"
				: "enroll";
	return { phase, providers: availableProviders };
}

// Enrollment may replace an unfinished setup. Serialize it with confirmation
// so a stale enrollment cannot overwrite the newly confirmed authenticator.
// Only a single app process handles HTTP in this installation.
const enrolling = new Set<string>();
export async function handleAuth(request: Request) {
	if (!new URL(request.url).pathname.includes("/two-factor/"))
		return auth.handler(request);
	const current = await auth.api.getSession({ headers: request.headers });
	if (!current) return auth.handler(request);
	const id = current.user.id;
	if (enrolling.has(id))
		return Response.json(
			{ message: "A verification is already in progress." },
			{ status: 409 },
		);
	enrolling.add(id);
	try {
		return await auth.handler(request);
	} finally {
		enrolling.delete(id);
	}
}
