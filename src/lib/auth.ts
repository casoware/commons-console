import { betterAuth } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import {
	APIError,
	createAuthMiddleware,
	getSessionFromCtx,
} from "better-auth/api";
import { emailOTP } from "better-auth/plugins/email-otp";
import { magicLink } from "better-auth/plugins/magic-link";
import { twoFactor } from "better-auth/plugins/two-factor";
import { tanstackStartCookies } from "better-auth/tanstack-start";
import { and, eq, exists, gt, isNull, ne, sql } from "drizzle-orm";
import { z } from "zod";
import { db } from "#/db";
import {
	account,
	twoFactor as factors,
	recoveries,
	session,
	user,
	verification,
} from "#/db/schema";
import { env } from "#/env";
import { signedIn } from "#/features/access/access-sql.server";
import {
	codeMail,
	deliverMail,
	fromAdministrator,
	MailUnavailable,
	nothingMailed,
	passwordMail,
	requireMail,
	signInLink,
	withMail,
} from "#/features/account/mail.server";
import { cancelPending } from "#/features/account/pending.server";
import { recordChange } from "#/features/account/record.server";
import { confirmFirst } from "#/features/account/step-up";
import { recentlyConfirmed } from "#/features/account/step-up.server";
import { count, forgive, ruleOf } from "#/features/account/throttle.server";
import { startSession } from "#/features/personal/personal.server";
import {
	admit,
	network,
	refused,
	steady,
	tooMany,
} from "#/features/protection/guard.server";
import { type Rule, waitText } from "#/features/protection/model";
import { boundedBody } from "#/integrations/import-export/csv.server";
import { getLogger } from "#/integrations/observability/runtime.server";
import {
	additionalOrigins,
	atAdditionalOrigin,
	fromOwnPage,
} from "#/lib/origin.server";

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
/** What a page can offer. The providers return to the primary address only. */
export const offered = (headers: Headers) =>
	atAdditionalOrigin(headers) ? [] : availableProviders;

const publicPaths = new Set([
	"/get-session",
	"/sign-out",
	"/sign-in/email",
	"/sign-in/social",
	"/sign-in/magic-link",
	"/magic-link/verify",
	"/email-otp/send-verification-otp",
	"/sign-in/email-otp",
	"/callback/:id",
	"/request-password-reset",
	"/reset-password",
	"/two-factor/verify-totp",
	"/two-factor/verify-backup-code",
	"/two-factor/send-otp",
	"/two-factor/verify-otp",
	"/error",
]);
const protectedPaths = new Set(["/revoke-other-sessions"]);
// These change how the account signs in.
const sensitivePaths = new Set([
	"/link-social",
	"/two-factor/generate-backup-codes",
	"/email-otp/request-email-change",
	"/email-otp/change-email",
]);
const factorPaths = new Set([
	"/two-factor/verify-totp",
	"/two-factor/verify-backup-code",
	"/two-factor/verify-otp",
]);
function deny(message = "Sign-in required."): never {
	throw new APIError("FORBIDDEN", { message });
}
type HookContext = Parameters<Parameters<typeof createAuthMiddleware>[0]>[0];
// `handleAuth` writes the visitor's address here and drops what came with the
// request. Better Auth keeps it with the session.
const addressHeader = "x-client-address";
/** Refuse once the limit for this account or address is spent. */
async function within(
	ctx: HookContext,
	kind: Parameters<typeof count>[0],
	subject: string,
) {
	const result = await count(kind, subject);
	if (result.allowed) return;
	await refused(
		db,
		ruleOf(kind),
		ctx.request?.headers.get(addressHeader) ?? "unknown",
		result,
	);
	throw new APIError(
		"TOO_MANY_REQUESTS",
		{ message: waitText(result.wait) },
		{ "Retry-After": String(result.wait) },
	);
}

// Residents need a session. An account with more authority also needs the
// second factor in this exact session. Another tab, a social login or an
// emailed link is not enough. The register decides, not the sign-in method.
async function isVerified(current: { id: string; userId: string }) {
	const [row] = await db
		.select({ id: session.id })
		.from(session)
		.where(
			and(
				eq(session.id, current.id),
				signedIn({ userId: current.userId, sessionId: current.id }),
			),
		);
	return !!row;
}
const isRecent = async (id: string) => {
	const [row] = await db
		.select({ recent: recentlyConfirmed(id) })
		.from(session)
		.where(eq(session.id, id));
	return !!row?.recent;
};
async function hasPassword(userId: string) {
	const [row] = await db
		.select({ id: account.id })
		.from(account)
		.where(
			and(eq(account.userId, userId), eq(account.providerId, "credential")),
		);
	return !!row;
}

// An emailed code is a second factor only after a password or a social
// sign-in. After an emailed link, code or password reset it would prove the
// same mailbox twice.
async function emailedCodeAllowed(ctx: HookContext) {
	const current = await getSessionFromCtx(ctx);
	if (current) {
		if (!current.user.twoFactorEnabled) return false;
		const [row] = await db
			.select({ by: session.signedInBy })
			.from(session)
			.where(eq(session.id, current.session.id));
		return row?.by === "password" || row?.by === "social";
	}
	const pending = await pendingUser(ctx);
	if (!pending) return true; // The endpoint reports the missing challenge.
	const [row] = await db
		.select({ byMail: user.passwordByMail })
		.from(user)
		.where(eq(user.id, pending));
	return !!row && !row.byMail;
}
// After a password, Better Auth holds the challenge in a signed cookie.
async function pendingUser(ctx: HookContext) {
	const challenge = await ctx.getSignedCookie(
		ctx.context.createAuthCookie("two_factor").name,
		ctx.context.secret,
	);
	const found =
		challenge &&
		(await ctx.context.internalAdapter.findVerificationValue(challenge));
	return found ? found.value : null;
}

// Requests that finish setting up an authenticator.
const enrolling = new WeakSet<Request>();

export const auth = betterAuth({
	appName: "Commons Console",
	baseURL: env.APP_BASE_URL,
	trustedOrigins: additionalOrigins,
	secret: env.BETTER_AUTH_SECRET,
	database: drizzleAdapter(db, { provider: "pg", transaction: true }),
	verification: { storeIdentifier: "hashed" },
	session: {
		additionalFields: {
			signedInBy: {
				type: "string",
				required: false,
				input: false,
				returned: false,
			},
			verifiedAt: {
				type: "date",
				required: false,
				input: false,
				returned: false,
			},
		},
	},
	databaseHooks: {
		session: {
			create: {
				async before(created, ctx) {
					// Every way to sign in ends here, also one that was under way while
					// an administrator closed the account.
					const [open] = await db
						.select({ id: user.id })
						.from(user)
						.where(and(eq(user.id, created.userId), isNull(user.closedAt)));
					if (!open) return false;
					switch (ctx?.path) {
						case "/magic-link/verify":
						case "/sign-in/email-otp":
							return { data: { signedInBy: "email", verifiedAt: new Date() } };
						case "/callback/:id":
							return { data: { signedInBy: "social" } };
						case "/sign-in/email": {
							const [row] = await db
								.select({ byMail: user.passwordByMail })
								.from(user)
								.where(eq(user.id, created.userId));
							return {
								data: { signedInBy: row?.byMail ? "email" : "password" },
							};
						}
					}
				},
				async after(created) {
					await db
						.update(user)
						.set({ lastSignInAt: created.createdAt })
						.where(eq(user.id, created.userId));
					// Somebody who cannot start as they chose still signs in.
					await startSession(db, created.id, created.userId).catch(() =>
						getLogger().error({}, "The office to act for could not be set"),
					);
				},
			},
		},
		account: {
			create: {
				async after(linked) {
					if (linked.providerId !== "credential")
						await (await recordChange(db, linked.userId, "social"))();
				},
			},
		},
	},
	emailAndPassword: {
		enabled: true,
		disableSignUp: true,
		requireEmailVerification: true,
		minPasswordLength: 12,
		revokeSessionsOnPasswordReset: true,
		resetPasswordTokenExpiresIn: 1800,
		async sendResetPassword({ user: recipient, token }, request) {
			const mail = passwordMail(recipient.email, token);
			// Operators wait for the answer of their mail server.
			await requireMail(
				mail,
				request || fromAdministrator() ? undefined : deliverMail,
			);
		},
		async onPasswordReset({ user: recipient }) {
			// The first emailed password setup proves control of the provisioned address.
			const changed = await db.transaction(async (tx) => {
				await tx
					.update(user)
					.set({
						emailVerified: true,
						passwordByMail: true,
						updatedAt: new Date(),
					})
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
				return recordChange(tx, recipient.id, "password");
			});
			// Nothing changed for somebody who sets a first password.
			if (recipient.emailVerified) await changed();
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
	advanced: {
		useSecureCookies: env.NODE_ENV === "production",
		ipAddress: { ipAddressHeaders: [addressHeader] },
	},
	// `handleAuth` counts per network in PostgreSQL, where a restart or a second
	// process cannot reset it. The hook below counts per account.
	rateLimit: { enabled: false },
	plugins: [
		magicLink({
			disableSignUp: true,
			expiresIn: 900,
			storeToken: "hashed",
			async sendMagicLink({ email, token, url }) {
				const destination = new URL(url).searchParams.get("callbackURL");
				await requireMail(signInLink(email, token, destination ?? "/app"));
			},
		}),
		emailOTP({
			disableSignUp: true,
			expiresIn: 600,
			otpLength: 6,
			storeOTP: "hashed",
			changeEmail: { enabled: true },
			async sendVerificationOTP({ email, otp, type }) {
				await requireMail(
					codeMail(
						email,
						otp,
						type === "sign-in"
							? "sign-in"
							: type === "change-email"
								? "address"
								: "confirm",
					),
				);
			},
		}),
		twoFactor({
			issuer: "Commons Console",
			allowPasswordless: true,
			otpOptions: {
				period: 10,
				storeOTP: "hashed",
				async sendOTP({ user: recipient, otp }) {
					await requireMail(codeMail(recipient.email, otp, "factor"));
				},
			},
		}),
		tanstackStartCookies(),
	],
	logger: { disabled: true },
	user: { deleteUser: { enabled: false } },
	hooks: {
		before: createAuthMiddleware(async (ctx) => {
			if (ctx.body?.trustDevice || ctx.body?.disableSession) deny();
			// Server functions call the API directly and check access themselves.
			if (!ctx.request) return;
			const email = typeof ctx.body?.email === "string" ? ctx.body.email : "";
			switch (ctx.path) {
				case "/sign-in/email":
					await within(ctx, "password", email);
					return;
				case "/email-otp/send-verification-otp":
					if (ctx.body.type !== "sign-in") deny();
					await within(ctx, "mail", email);
					return;
				case "/sign-in/magic-link":
				case "/request-password-reset":
					await within(ctx, "mail", email);
					return;
				case "/sign-in/email-otp":
					await within(ctx, "code", email);
					return;
				case "/two-factor/send-otp": {
					if (!(await emailedCodeAllowed(ctx)))
						deny(
							"An emailed code is not enough here. Use your authenticator or a recovery code.",
						);
					const current = await getSessionFromCtx(ctx);
					const id = current?.user.id ?? (await pendingUser(ctx));
					if (id) await within(ctx, "confirm", id);
					return;
				}
				case "/two-factor/verify-otp":
				case "/two-factor/verify-totp":
				case "/two-factor/verify-backup-code": {
					const current = await getSessionFromCtx(ctx);
					// Better Auth locks out repeated failures only during sign-in.
					if (current) await within(ctx, "factor", current.user.id);
					if (ctx.path === "/two-factor/verify-otp") {
						if (!(await emailedCodeAllowed(ctx))) deny();
					} else if (current && !current.user.twoFactorEnabled)
						enrolling.add(ctx.request);
					return;
				}
				case "/two-factor/enable": {
					const current = await getSessionFromCtx(ctx);
					if (
						!current?.user.emailVerified ||
						current.user.twoFactorEnabled ||
						ctx.body.method === "otp"
					)
						deny();
					// The endpoint asks for the password of an account that has one.
					if (
						!(await isRecent(current.session.id)) &&
						((await isVerified(current.session)) ||
							!(await hasPassword(current.user.id)))
					)
						deny(confirmFirst);
					return;
				}
			}
			if (publicPaths.has(ctx.path)) return;
			if (!protectedPaths.has(ctx.path) && !sensitivePaths.has(ctx.path))
				deny();
			const current = await getSessionFromCtx(ctx);
			if (!current || !(await isVerified(current.session))) deny();
			if (sensitivePaths.has(ctx.path) && !(await isRecent(current.session.id)))
				deny(confirmFirst);
			// This one writes to any address the account owner types.
			if (ctx.path === "/email-otp/request-email-change")
				await within(ctx, "mail", current.user.id);
		}),
		after: createAuthMiddleware(async (ctx) => {
			const result = ctx.context.returned;
			if (
				ctx.path === "/email-otp/send-verification-otp" ||
				ctx.path === "/email-otp/request-email-change" ||
				ctx.path === "/request-password-reset"
			) {
				// Queue a message that delivery drops, so an address that gets none
				// takes the same work and fails the same way.
				const email = z
					.email()
					.safeParse(ctx.body?.email ?? ctx.body?.newEmail);
				if (
					ctx.request &&
					nothingMailed() &&
					email.success &&
					!(result instanceof Error)
				)
					await requireMail((name) => ({
						...codeMail(email.data, "000000", "sign-in")(name),
						expiresAt: 1,
					}));
				return;
			}
			if (ctx.path === "/sign-in/email" && !(result instanceof Error)) {
				await forgive("password", String(ctx.body?.email ?? ""));
				return;
			}
			if (ctx.path === "/two-factor/generate-backup-codes") {
				const current = await getSessionFromCtx(ctx);
				if (!(result instanceof Error) && current)
					await (await recordChange(db, current.user.id, "recovery codes"))();
				return;
			}
			if (ctx.path === "/email-otp/change-email") {
				const current = ctx.context.session;
				if (!(result instanceof Error) && current)
					await finishAddressChange(current.session, current.user.email);
				return;
			}
			if (!factorPaths.has(ctx.path)) return;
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
				.set({ factorVerified: true, verifiedAt: new Date() })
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
				.returning({ userId: session.userId });
			if (!updated) deny();
			await forgive("factor", updated.userId);
			// A factor other than the mailbox now stands behind the password.
			if (ctx.path !== "/two-factor/verify-otp")
				await db
					.update(user)
					.set({ passwordByMail: false })
					.where(eq(user.id, updated.userId));
			if (ctx.request && enrolling.has(ctx.request))
				await (await recordChange(db, updated.userId, "authenticator"))();
		}),
	},
});
// Better Auth has confirmed the code sent to the new address and stored it.
// Links and sessions that relied on the old one end here.
async function finishAddressChange(
	current: { id: string; userId: string },
	previous: string,
) {
	const changed = await db.transaction(async (tx) => {
		await tx
			.delete(session)
			.where(
				and(eq(session.userId, current.userId), ne(session.id, current.id)),
			);
		await cancelPending(tx, current.userId, previous);
		return recordChange(tx, current.userId, "address", previous);
	});
	await changed();
}
export async function verifiedSession(headers: Headers) {
	const current = await auth.api.getSession({ headers });
	return current && (await isVerified(current.session)) ? current : null;
}
export async function signInState(headers: Headers) {
	const current = await auth.api.getSession({ headers });
	if (!current)
		return {
			phase: "start" as const,
			providers: offered(headers),
			password: false,
			recent: false,
			emailedCode: true,
		};
	const [row] = await db
		.select({ by: session.signedInBy })
		.from(session)
		.where(eq(session.id, current.session.id));
	return {
		phase: (await isVerified(current.session))
			? ("ready" as const)
			: current.user.twoFactorEnabled
				? ("challenge" as const)
				: ("enroll" as const),
		providers: offered(headers),
		password: await hasPassword(current.user.id),
		recent: await isRecent(current.session.id),
		emailedCode: row?.by === "password" || row?.by === "social",
	};
}

// The link in the message opens a page, and its button posts the token here.
// Better Auth reads it from the query of a GET, which would put it in logs.
const linkToken = z.strictObject({ token: z.string().min(16).max(128) });
async function verifyLink(request: Request, handler: typeof auth.handler) {
	const expired = (status = 400) =>
		Response.json(
			{ message: "This link has expired or was already used." },
			{ status, headers: { "Cache-Control": "no-store" } },
		);
	if (request.method !== "POST" || !fromOwnPage(request)) return expired(403);
	const body = linkToken.safeParse(await request.json().catch(() => null));
	if (!body.success) return expired();
	const url = new URL("/api/auth/magic-link/verify", env.APP_BASE_URL);
	url.searchParams.set("token", body.data.token);
	const headers = new Headers(request.headers);
	for (const name of ["content-type", "content-length"]) headers.delete(name);
	const response = await handler(new Request(url, { headers }));
	// Failures come back as a redirect to an error page.
	return response.ok || response.status === 429 ? response : expired();
}

// What a request costs. Everything not named here is a step of signing in.
const sends = new Set([
	"/sign-in/magic-link",
	"/email-otp/send-verification-otp",
	"/email-otp/request-email-change",
	"/request-password-reset",
	"/two-factor/send-otp",
]);
const free = new Set(["/get-session", "/sign-out"]);
// An account and an address without one take different work here.
const even = new Set([
	...sends,
	"/sign-in/email",
	"/sign-in/email-otp",
	"/reset-password",
]);
const authPath = (request: Request) =>
	new URL(request.url).pathname.replace(/^\/api\/auth/, "").replace(/\/+$/, "");

/** The same request with the address we believe and a small, complete body. */
async function checked(request: Request) {
	const headers = new Headers(request.headers);
	headers.set(addressHeader, network(request));
	if (!request.body || request.method === "GET" || request.method === "HEAD")
		return new Request(request.url, { method: request.method, headers });
	const { bytes } = await boundedBody(
		request.body as unknown as AsyncIterable<Uint8Array>,
		64 * 1024,
		AbortSignal.any([request.signal, AbortSignal.timeout(15_000)]),
	);
	headers.delete("content-length");
	headers.delete("transfer-encoding");
	return new Request(request.url, {
		method: request.method,
		headers,
		body: new Uint8Array(bytes),
	});
}
const answer = (status: number, message: string) =>
	Response.json(
		{ message },
		{ status, headers: { "Cache-Control": "no-store" } },
	);

// Enrollment may replace an unfinished setup. Serialize it with confirmation
// so a stale enrollment cannot overwrite the newly confirmed authenticator.
// Only a single app process handles HTTP in this installation.
const verifying = new Set<string>();
export async function handleAuth(
	request: Request,
	handler = auth.handler,
	// Only a test passes another one, whose clock does not run.
	pace = steady,
) {
	const path = authPath(request);
	if (!free.has(path)) {
		const rule: Rule = sends.has(path) ? "mail" : "signIn";
		const limited = await admit(db, rule, request);
		if (limited) return limited;
	}
	let inner: Request;
	try {
		inner = await checked(request);
	} catch {
		return answer(400, "The request could not be read.");
	}
	const work = async () => {
		try {
			const response = await withMail(() => route(inner, handler));
			// Whoever refused, the answer is the same.
			return response.status === 429
				? tooMany(Number(response.headers.get("Retry-After")) || 900)
				: response;
		} catch (error) {
			if (!(error instanceof MailUnavailable)) throw error;
			return answer(503, error.message);
		}
	};
	return even.has(path) ? pace(work) : work();
}
// The provider's answer says in the address why it was refused, which would tell
// an account that was closed from one that never existed.
function sameRefusal(response: Response) {
	const location = response.headers.get("location");
	if (!location || !URL.canParse(location, env.APP_BASE_URL)) return response;
	const target = new URL(location, env.APP_BASE_URL);
	if (!target.searchParams.has("error")) return response;
	target.searchParams.set("error", "provider");
	target.searchParams.delete("error_description");
	const headers = new Headers(response.headers);
	headers.set("location", target.href);
	return new Response(null, { status: response.status, headers });
}
async function route(request: Request, handler: typeof auth.handler) {
	const { pathname } = new URL(request.url);
	if (pathname.endsWith("/magic-link/verify"))
		return verifyLink(request, handler);
	if (pathname.includes("/callback/"))
		return sameRefusal(await handler(request));
	if (!pathname.includes("/two-factor/")) return handler(request);
	const current = await auth.api.getSession({ headers: request.headers });
	if (!current) return handler(request);
	const id = current.user.id;
	if (verifying.has(id))
		return Response.json(
			{ message: "A verification is already in progress." },
			{ status: 409 },
		);
	verifying.add(id);
	try {
		return await handler(request);
	} finally {
		verifying.delete(id);
	}
}
