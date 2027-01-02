import { randomInt, randomUUID } from "node:crypto";
import { base32 } from "@better-auth/utils/base32";
import { createOTP } from "@better-auth/utils/otp";
import { eq, inArray, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { db } from "#/db";
import {
	accessGrants,
	account,
	accountAttempts,
	auditEvents,
	heldMail,
	mailRestriction,
	offices,
	officeTerms,
	personalSettings,
	properties,
	protectionSettings,
	session,
	sessionOffice,
	user,
	verification,
} from "#/db/schema";
import { createJobsBoss } from "#/integrations/jobs/boss.server";
import {
	getJobsClient,
	stopJobsClient,
} from "#/integrations/jobs/client.server";
import { getLogger } from "#/integrations/observability/runtime.server";
import { auth, handleAuth, signInState, verifiedSession } from "#/lib/auth";
import { closeApplicationEmail } from "#/lib/email.server";
import { requireActor } from "../access/access.server";
import { checkout } from "../payments/checkout.server";
import { stillClock } from "../protection/testing";
import {
	accountOverview,
	endSessions,
	finishReplacement,
	removeAuthenticator,
	removeMethod,
	savePassword,
	startReplacement,
} from "./account.server";
import { acceptConfirmationCode, sendConfirmationCode } from "./confirm.server";
import { type AccountMail, openMail, withMail } from "./mail.server";
import { confirmFirst } from "./step-up";

const base = new URL(auth.options.baseURL).origin;
const made: string[] = [];
const secrets: string[] = [];
const { pace } = stillClock();
let output = "";
const write = process.stdout.write.bind(process.stdout);

function browser() {
	const jar = new Map<string, string>();
	const headers = (origin = base) =>
		new Headers({
			"content-type": "application/json",
			origin,
			cookie: [...jar].map(([name, value]) => `${name}=${value}`).join("; "),
		});
	return {
		headers,
		async post(path: string, body: object, origin = base) {
			const response = await handleAuth(
				new Request(`${base}/api/auth/${path}`, {
					method: "POST",
					headers: headers(origin),
					body: JSON.stringify(body),
				}),
				undefined,
				pace,
			);
			for (const cookie of response.headers.getSetCookie()) {
				const [name, value] = cookie.split(";")[0].split("=");
				if (value) jar.set(name, value);
				else jar.delete(name);
			}
			return response;
		},
		verified: async () => !!(await verifiedSession(headers())),
		state: () => signInState(headers()),
		actor: () => requireActor(headers()),
	};
}
type Browser = ReturnType<typeof browser>;

/** Open what the queue holds for an address, as the worker would. */
async function mailFor(address: string) {
	const { rows } = await db.execute<{ sealed: string }>(
		sql`select data->>'sealed' sealed from pgboss.job where name='account.email' order by created_on`,
	);
	const found: AccountMail[] = [];
	for (const { sealed } of rows)
		await openMail(sealed, async (mail) => {
			if (mail.to === address) found.push(mail);
		});
	return found;
}
/** The newest message for an address. Stops at it, so it opens few others. */
async function lastMail(address: string) {
	const { rows } = await db.execute<{ sealed: string }>(
		sql`select data->>'sealed' sealed from pgboss.job where name='account.email' order by created_on desc`,
	);
	let found: AccountMail | undefined;
	for (const { sealed } of rows) {
		await openMail(sealed, async (mail) => {
			if (mail.to === address) found = mail;
		});
		if (found) return found;
	}
}
async function lastCode(address: string) {
	const code = (await lastMail(address))?.text.match(/\b\d{6}\b/)?.[0];
	if (!code) throw new Error("No code was sent");
	secrets.push(code);
	return code;
}
function readLink(mail?: AccountMail) {
	const link = new URL(mail?.text.match(/https?:\S+/)?.[0] ?? "");
	expect(link.pathname).toBe("/sign-in");
	// Nothing where a proxy or a mail program could drop it.
	expect(link.hash).toBe("");
	const otp = link.searchParams.get("code") ?? "";
	secrets.push(otp);
	return {
		email: link.searchParams.get("email"),
		otp,
		redirect: link.searchParams.get("redirect"),
	};
}
async function person(elevated = false) {
	const id = randomUUID(),
		email = `${id}@example.test`;
	made.push(id);
	await db.insert(user).values({ id, email, name: "Fixture" });
	if (elevated) await promote(id);
	return { id, email };
}
const promote = (userId: string) =>
	db
		.insert(accessGrants)
		.values({ userId, role: "accountant", action: "accounting.view" });
async function byCode(email: string, client = browser()) {
	expect(
		(
			await client.post("email-otp/send-verification-otp", {
				email,
				type: "sign-in",
			})
		).status,
	).toBe(200);
	const otp = await lastCode(email);
	expect((await client.post("sign-in/email-otp", { email, otp })).status).toBe(
		200,
	);
	return client;
}
const stale = (userId: string) =>
	db
		.update(session)
		.set({ verifiedAt: sql`statement_timestamp()-interval '11 minutes'` })
		.where(eq(session.userId, userId));
async function enroll(client: Browser, password?: string) {
	const setup = await client.post("two-factor/enable", { password });
	expect(setup.status).toBe(200);
	const { totpURI, backupCodes } = await setup.json();
	const app = read(totpURI);
	expect(
		(await client.post("two-factor/verify-totp", { code: await app.totp() }))
			.status,
	).toBe(200);
	secrets.push(...backupCodes);
	return { app, backupCodes: backupCodes as string[] };
}
function read(uri: string) {
	const key = new URL(uri).searchParams.get("secret") ?? "";
	secrets.push(key);
	return createOTP(base32.decode(key));
}
const password = () => {
	const value = randomUUID();
	secrets.push(value);
	return value;
};

describe("account lifecycle", () => {
	beforeAll(async () => {
		process.stdout.write = ((chunk: string | Uint8Array, ...rest: never[]) => {
			output += chunk.toString();
			return write(chunk, ...rest);
		}) as typeof process.stdout.write;
		// Nothing here is delivered, but a message needs a configured sender.
		vi.stubEnv("SMTP_HOST", "127.0.0.1");
		vi.stubEnv("SMTP_PORT", "1");
		vi.stubEnv("SMTP_SECURITY", "opportunistic");
		vi.stubEnv("EMAIL_FROM_ADDRESS", "office@example.test");
		const boss = createJobsBoss("migration");
		await boss.start();
		await boss.stop({ graceful: true });
	});
	afterAll(async () => {
		process.stdout.write = write;
		vi.unstubAllEnvs();
		closeApplicationEmail();
		await db.delete(accountAttempts);
		await db.delete(verification).where(inArray(verification.value, made));
		await db.delete(accessGrants).where(inArray(accessGrants.userId, made));
		await db.delete(user).where(inArray(user.id, made));
		await stopJobsClient();
	});

	it("signs a resident in with one message, whose code and link are one", async () => {
		const { id, email } = await person();
		const client = browser();
		const ask = async (redirect = "/app") => {
			expect(
				(
					await client.post(
						`email-otp/send-verification-otp?redirect=${encodeURIComponent(redirect)}`,
						{ email, type: "sign-in" },
					)
				).status,
			).toBe(200);
			const mail = await lastMail(email);
			const link = readLink(mail);
			const typed = mail?.text.match(/^Code: (\d{6})$/m)?.[1];
			// One credential in two forms, and neither where a phone shows it.
			expect(link).toEqual({ email, otp: typed, redirect: link.redirect });
			expect(mail?.subject).not.toContain(typed);
			expect(mail?.html?.match(/<div[^>]*>([^&]*)/)?.[1]).not.toContain(typed);
			return link;
		};
		const enter = (who: Browser, { email, otp }: typeof first, from = base) =>
			who.post("sign-in/email-otp", { email, otp }, from);

		const first = await ask("/app/voting?view=open");
		expect(first.redirect).toBe("/app/voting?view=open");
		expect((await ask("https://elsewhere.example.test")).redirect).toBeNull();
		// The newer message replaced the first.
		expect((await enter(client, first)).ok).toBe(false);

		// Typed where it was asked for. Then the link in another browser is used up.
		const second = await ask();
		expect((await enter(client, second)).status).toBe(200);
		expect(await client.verified()).toBe(true);
		const other = browser();
		expect((await enter(other, second)).ok).toBe(false);
		expect(await other.verified()).toBe(false);

		// The link in another browser first. Then the code is used up.
		const third = await ask();
		// Opening it, or posting from another site, signs nobody in.
		const opened = await handleAuth(
			new Request(
				`${base}/api/auth/sign-in/email-otp?email=${email}&otp=${third.otp}`,
			),
			undefined,
			pace,
		);
		expect(opened.ok).toBe(false);
		expect(opened.headers.getSetCookie()).toEqual([]);
		expect(
			(await enter(other, third, "https://elsewhere.example.test")).status,
		).toBe(403);
		expect((await enter(other, third)).status).toBe(200);
		expect(await other.verified()).toBe(true);
		expect((await enter(browser(), third)).ok).toBe(false);

		// It expires.
		const late = await ask();
		await db
			.update(verification)
			.set({ expiresAt: new Date(Date.now() - 1000) });
		expect((await enter(browser(), late)).ok).toBe(false);
		const [row] = await db
			.select({ verified: user.emailVerified })
			.from(user)
			.where(eq(user.id, id));
		expect(row.verified).toBe(true);
	});

	it("answers the same for an address without an account", async () => {
		const { email } = await person();
		const unknown = `${randomUUID()}@example.test`;
		const queued = async () =>
			(
				await db.execute<{ n: number }>(
					sql`select count(*)::int n from pgboss.job where name='account.email'`,
				)
			).rows[0].n;
		for (const [path, extra] of [
			["email-otp/send-verification-otp", { type: "sign-in" }],
			["request-password-reset", {}],
			["sign-in/email", { password: "not the password" }],
			["sign-in/email-otp", { otp: "000000" }],
		] as const) {
			const answers = [];
			for (const address of [email, unknown]) {
				const before = await queued();
				const response = await browser().post(path, {
					email: address,
					...extra,
				});
				answers.push([
					response.status,
					await response.text(),
					(await queued()) - before,
				]);
			}
			expect(answers[1]).toEqual(answers[0]);
		}
		expect((await mailFor(email)).length).toBe(2);
		expect(await mailFor(unknown)).toEqual([]);
	}, 60000);

	it("answers at the same beat, and counts a network whatever a request claims", async () => {
		const { email } = await person();
		const unknown = `${randomUUID()}@example.test`;
		// On the real clock, the way the route calls it.
		const ask = (
			path: string,
			body: object,
			ip: string,
			headers: Record<string, string> = {},
		) =>
			handleAuth(
				Object.assign(
					new Request(`${base}/api/auth/${path}`, {
						method: "POST",
						headers: {
							"content-type": "application/json",
							origin: base,
							...headers,
						},
						body: JSON.stringify(body),
					}),
					{ ip },
				),
			);
		const shape = async (path: string, body: object) => {
			const start = performance.now();
			const response = await ask(path, body, "192.0.2.10");
			const spent = performance.now() - start;
			return {
				status: response.status,
				body: await response.text(),
				headers: [...response.headers.keys()].sort(),
				// Never sooner than one beat, so the work inside does not show.
				even: spent >= 245,
			};
		};
		for (const [path, body] of [
			["email-otp/send-verification-otp", { type: "sign-in" }],
			["request-password-reset", { redirectTo: "/sign-in" }],
			["sign-in/email-otp", { otp: "000000" }],
			["sign-in/email", { password: "wrong password" }],
		] as [string, object][]) {
			const known = await shape(path, { ...body, email });
			expect(known.even).toBe(true);
			expect(await shape(path, { ...body, email: unknown })).toEqual(known);
		}

		await db.update(protectionSettings).set({ limits: { signIn: 10 } });
		try {
			const attempt = (i: number, ip = "192.0.2.20") =>
				ask(
					"sign-in/email",
					{ email: `${randomUUID()}@example.test`, password: "wrong" },
					ip,
					{
						"x-forwarded-for": `203.0.113.${i}`,
						"x-real-ip": `203.0.113.${i}`,
						"x-client-address": `203.0.113.${i}`,
					},
				);
			// At the same time, so none of them may slip past the count.
			const all = await Promise.all(
				Array.from({ length: 16 }, (_, i) => attempt(i)),
			);
			const refused = all.filter((response) => response.status === 429);
			expect(refused).toHaveLength(6);
			for (const response of refused) {
				expect(Number(response.headers.get("retry-after"))).toBeGreaterThan(0);
				expect(await response.json()).toEqual({
					ok: false,
					message: expect.stringMatching(
						/^Too many requests\. Wait \d+ minutes/,
					),
				});
			}
			expect((await attempt(99, "192.0.2.21")).status).toBe(401);
		} finally {
			await db.update(protectionSettings).set({ limits: {} });
		}
	}, 60000);

	it("limits attempts per account, whether or not it exists", async () => {
		const { email } = await person();
		for (const address of [email, `${randomUUID()}@example.test`]) {
			const client = browser();
			const spend = async (path: string, body: object, allowed: number) => {
				for (let i = 0; i < allowed; i++)
					expect((await client.post(path, body)).status).not.toBe(429);
				expect((await client.post(path, body)).status).toBe(429);
			};
			await spend(
				"sign-in/email",
				{ email: address, password: "not the password" },
				10,
			);
			await spend(
				"sign-in/email-otp",
				{ email: address, otp: String(randomInt(100000, 999999)) },
				10,
			);
			// Sign-in messages and resets share one allowance.
			const message = { email: address, type: "sign-in" };
			await spend("email-otp/send-verification-otp", message, 6);
			expect(
				(await client.post("request-password-reset", { email: address }))
					.status,
			).toBe(429);
			await db
				.update(accountAttempts)
				.set({ resetsAt: new Date(Date.now() - 1000) });
			expect(
				(await client.post("email-otp/send-verification-otp", message)).status,
			).toBe(200);
		}
	}, 60000);

	it("keeps every sign-in of an officer outside until the second factor", async () => {
		const { id, email } = await person();
		const client = await byCode(email);
		expect(await client.verified()).toBe(true);
		// New authority closes the session that is already open.
		await promote(id);
		expect(await client.verified()).toBe(false);
		expect((await client.state()).phase).toBe("enroll");
		await expect(client.actor()).rejects.toThrow();
		const { backupCodes } = await enroll(client);
		expect(await client.verified()).toBe(true);

		const link = await byCode(email);
		expect(await link.verified()).toBe(false);
		expect((await link.state()).phase).toBe("challenge");
		for (const [path, body] of [
			["link-social", { provider: "google", callbackURL: "/app/security" }],
			["two-factor/generate-backup-codes", {}],
			["two-factor/enable", {}],
			["two-factor/disable", {}],
			["email-otp/request-email-change", { newEmail: "new@example.test" }],
			["change-password", { currentPassword: "x", newPassword: "x" }],
			["update-user", { name: "Other" }],
		] as const)
			expect((await link.post(path, body)).ok, path).toBe(false);
		expect(await link.verified()).toBe(false);
		expect(
			(
				await link.post("two-factor/verify-backup-code", {
					code: backupCodes[0],
				})
			).status,
		).toBe(200);
		expect(await link.verified()).toBe(true);

		// Losing the authority leaves the authenticator and ends the demand for it.
		await db
			.update(accessGrants)
			.set({ revokedAt: new Date() })
			.where(eq(accessGrants.userId, id));
		const after = await byCode(email);
		expect(await after.verified()).toBe(true);
		const [kept] = await db.select().from(user).where(eq(user.id, id));
		expect(kept.twoFactorEnabled).toBe(true);
	}, 60000);

	it("never takes an email for the second factor", async () => {
		const { email } = await person(true);
		const client = await byCode(email);
		const first = password();
		const { app, backupCodes } = await enroll(client);
		await savePassword(await client.actor(), first);
		const signIn = async (secret: string) => {
			const officer = browser();
			const answer = await officer.post("sign-in/email", {
				email,
				password: secret,
			});
			expect(await answer.json()).toEqual({
				twoFactorRedirect: true,
				twoFactorMethods: ["totp"],
			});
			return officer;
		};
		const queued = async () =>
			(
				await db.execute<{ n: number }>(
					sql`select count(*)::int n from pgboss.job where name='account.email'`,
				)
			).rows[0].n;
		const refused = async (who: Browser) => {
			const sent = await queued();
			for (const [path, body] of [
				["two-factor/send-otp", {}],
				["two-factor/verify-otp", { code: "000000" }],
			] as const)
				expect((await who.post(path, body)).status, path).toBe(403);
			expect(await queued()).toBe(sent);
			expect(await who.verified()).toBe(false);
		};
		// After a password, after a message, and in a session that is complete.
		const officer = await signIn(first);
		await refused(officer);
		const mailed = await byCode(email);
		await refused(mailed);
		const unasked = await queued();
		for (const headers of [mailed.headers(), client.headers()]) {
			for (const answer of [
				await sendConfirmationCode(headers),
				await acceptConfirmationCode(headers, "000000"),
			])
				expect(answer).toEqual({
					ok: false,
					message: "Use your authenticator or a recovery code.",
				});
		}
		expect(await queued()).toBe(unasked);
		const use = (who: Browser) =>
			who.post("two-factor/verify-backup-code", { code: backupCodes[0] });
		expect((await use(officer)).status).toBe(200);
		expect(await officer.verified()).toBe(true);
		// A recovery code works once.
		expect((await use(mailed)).ok).toBe(false);
		expect(await mailed.verified()).toBe(false);

		await officer.post("request-password-reset", { email });
		const mail = await lastMail(email);
		const token = new URLSearchParams(
			new URL(mail?.text.match(/https?:\S+/)?.[0] ?? "").hash.slice(1),
		).get("reset");
		const second = password();
		expect(
			(await officer.post("reset-password", { token, newPassword: second }))
				.status,
		).toBe(200);
		const thief = await signIn(second);
		await refused(thief);
		expect(
			(await thief.post("two-factor/verify-totp", { code: await app.totp() }))
				.status,
		).toBe(200);
		expect(await thief.verified()).toBe(true);
	});

	it("asks for a fresh code before sensitive changes, on the server", async () => {
		const { id, email } = await person();
		const client = await byCode(email);
		const actor = await client.actor();
		await stale(id);
		const replacement = password();
		// Automatic payments keep a payment method. The invoice does not exist, and
		// the answer does not tell.
		const invoiceId = randomUUID();
		const automatic: Parameters<typeof checkout>[1] = {
			parts: [{ invoiceId, cents: 100 }],
			method: "card",
			gross: 100,
			revision: 1,
			automatic: {
				invoiceId,
				terms: {
					limit: 100,
					until: "2099-12-31",
					noticeDays: 10,
					confirmed: true,
				},
			},
		};
		const refusals = [
			() => savePassword(actor, replacement),
			() => removeMethod(actor, "google"),
			() => removeAuthenticator(actor),
			() => checkout(actor, automatic),
		];
		for (const refusal of refusals)
			await expect(refusal()).rejects.toThrow(confirmFirst);
		for (const [path, body] of [
			["email-otp/request-email-change", { newEmail: "new@example.test" }],
			["email-otp/change-email", { newEmail: "new@example.test", otp: "1" }],
			["link-social", { provider: "google", callbackURL: "/app/security" }],
			["two-factor/enable", {}],
		] as const) {
			const response = await client.post(path, body);
			expect(response.status, path).toBe(403);
			expect((await response.json()).message).toBe(confirmFirst);
		}
		expect((await sendConfirmationCode(client.headers())).ok).toBe(true);
		const code = await lastCode(email);
		const other = await byCode(email);
		await stale(id);
		expect((await acceptConfirmationCode(client.headers(), code)).ok).toBe(
			true,
		);
		// One use, for one session.
		expect((await acceptConfirmationCode(other.headers(), code)).ok).toBe(
			false,
		);
		await expect(
			savePassword(await other.actor(), replacement),
		).rejects.toThrow(confirmFirst);
		await expect(checkout(actor, automatic)).rejects.not.toThrow(confirmFirst);
		await savePassword(actor, replacement);
		expect(await other.verified()).toBe(false);
		expect(
			(await browser().post("sign-in/email", { email, password: replacement }))
				.status,
		).toBe(200);
	}, 60000);

	it("never takes away the last way in", async () => {
		const { id, email } = await person(true);
		const client = await byCode(email);
		await enroll(client);
		const actor = await client.actor();
		await expect(removeAuthenticator(actor)).rejects.toThrow("replace");
		await savePassword(actor, password());
		await expect(removeMethod(actor, "credential")).rejects.toThrow(
			"Add another one first",
		);
		// An account linked with a provider that is switched off does not count.
		await db.insert(account).values({
			id: randomUUID(),
			userId: id,
			accountId: randomUUID(),
			providerId: "facebook",
		});
		await expect(removeMethod(actor, "credential")).rejects.toThrow(
			"Add another one first",
		);
		await removeMethod(actor, "facebook");
		await db
			.update(accessGrants)
			.set({ revokedAt: new Date() })
			.where(eq(accessGrants.userId, id));
		// A resident always has the mailbox.
		await removeMethod(actor, "credential");
		await removeAuthenticator(actor);
		expect(await client.verified()).toBe(true);
		expect(await (await byCode(email)).verified()).toBe(true);
	}, 60000);

	it("replaces an authenticator without a gap", async () => {
		const { email } = await person(true);
		const client = await byCode(email);
		const { app, backupCodes } = await enroll(client);
		const secret = password();
		const actor = await client.actor();
		await savePassword(actor, secret);
		const start = (proof: Parameters<typeof startReplacement>[1]) =>
			startReplacement(actor, proof, client.headers());
		await expect(
			start({ kind: "authenticator", code: "000000" }),
		).rejects.toThrow();
		await start({ kind: "authenticator", code: await app.totp() });
		const next = read(await start({ kind: "recovery", code: backupCodes[0] }));
		await expect(
			start({ kind: "recovery", code: backupCodes[0] }),
		).rejects.toThrow();
		// Until the new entry is confirmed, the old one keeps working.
		await expect(finishReplacement(actor, "000000")).rejects.toThrow();
		const during = browser();
		await during.post("sign-in/email", { email, password: secret });
		expect(
			(await during.post("two-factor/verify-totp", { code: await app.totp() }))
				.status,
		).toBe(200);
		const codes = await finishReplacement(actor, await next.totp());
		expect(codes).toHaveLength(10);
		expect(await client.verified()).toBe(true);
		expect(await during.verified()).toBe(false);
		await expect(finishReplacement(actor, await next.totp())).rejects.toThrow(
			"expired",
		);
		const later = browser();
		await later.post("sign-in/email", { email, password: secret });
		expect(
			(await later.post("two-factor/verify-totp", { code: await app.totp() }))
				.ok,
		).toBe(false);
		expect(
			(
				await later.post("two-factor/verify-backup-code", {
					code: backupCodes[1],
				})
			).ok,
		).toBe(false);
		expect(
			(await later.post("two-factor/verify-totp", { code: await next.totp() }))
				.status,
		).toBe(200);
		secrets.push(...codes);
		const spare = browser();
		await spare.post("sign-in/email", { email, password: secret });
		expect(
			(await spare.post("two-factor/verify-backup-code", { code: codes[0] }))
				.status,
		).toBe(200);
	}, 60000);

	it("changes the address, tells the old one and closes other sessions", async () => {
		const { id, email } = await person();
		const taken = await person();
		const client = await byCode(email);
		const other = await byCode(email);
		const newEmail = `new-${email}`;
		for (const address of [newEmail, taken.email])
			expect(
				(
					await client.post("email-otp/request-email-change", {
						newEmail: address,
					})
				).status,
			).toBe(200);
		// Silent about the address that belongs to somebody else.
		expect(await mailFor(taken.email)).toEqual([]);
		const otp = await lastCode(newEmail);
		expect(
			(await client.post("email-otp/change-email", { newEmail, otp })).status,
		).toBe(200);
		const [row] = await db.select().from(user).where(eq(user.id, id));
		expect([row.email, row.emailVerified]).toEqual([newEmail, true]);
		expect(await client.verified()).toBe(true);
		expect(await other.verified()).toBe(false);
		expect((await mailFor(email)).at(-1)?.text).toContain(
			"email address of your account was changed",
		);
		expect(await (await byCode(newEmail)).verified()).toBe(true);
	}, 60000);

	it("starts after a sign-in as the person chose, with what is still held", async () => {
		const { id, email } = await person();
		const [office] = await db
			.insert(offices)
			.values({ title: `Office ${id}`, kind: "officer" })
			.returning();
		const [home] = await db
			.insert(properties)
			.values({
				id: randomUUID(),
				lotId: id,
				section: "",
				status: "active",
				streetAddress: "1 Maple Court",
				createdBy: id,
			})
			.returning();
		await db.insert(officeTerms).values({
			userId: id,
			officeId: office.id,
			startsAt: new Date(0),
		});
		await db.insert(accessGrants).values({
			userId: id,
			role: "owner",
			action: "home.view",
			propertyId: home.id,
		});
		const starts = async () => {
			await db.delete(session).where(eq(session.userId, id));
			await byCode(email);
			return db
				.select({
					// Without an office in it, this row stands for all of them.
					board: sql<boolean>`${sessionOffice.sessionId} is not null`,
					officeId: sessionOffice.officeId,
					homeowner: session.asHomeowner,
				})
				.from(session)
				.leftJoin(sessionOffice, eq(session.id, sessionOffice.sessionId))
				.where(eq(session.userId, id));
		};
		const board = [{ board: true, officeId: null, homeowner: false }];
		const homeowner = [{ board: false, officeId: null, homeowner: true }];
		const choose = (actingAs: "every" | "homeowner") =>
			db
				.insert(personalSettings)
				.values({ userId: id, actingAs })
				.onConflictDoUpdate({
					target: personalSettings.userId,
					set: { actingAs },
				});
		try {
			expect(await starts()).toEqual(board);
			await choose("homeowner");
			expect(await starts()).toEqual(homeowner);
			await choose("every");
			expect(await starts()).toEqual(board);
			// The choice stays, but nobody starts in an office that they left.
			await db
				.update(officeTerms)
				.set({ endsAt: new Date() })
				.where(eq(officeTerms.officeId, office.id));
			expect(await starts()).toEqual(homeowner);
		} finally {
			await db.delete(personalSettings).where(eq(personalSettings.userId, id));
			await db.delete(session).where(eq(session.userId, id));
			await db.delete(accessGrants).where(eq(accessGrants.userId, id));
			await db.delete(properties).where(eq(properties.id, home.id));
			await db.delete(officeTerms).where(eq(officeTerms.officeId, office.id));
			await db.delete(offices).where(eq(offices.id, office.id));
		}
	}, 60000);

	it("lists sessions without their tokens and ends only its own", async () => {
		const { id, email } = await person();
		const stranger = await person();
		const client = await byCode(email);
		const second = await byCode(email);
		const outside = await byCode(stranger.email);
		const actor = await client.actor();
		const overview = await accountOverview(actor);
		expect(overview.sessions).toHaveLength(2);
		const rows = await db.select().from(session).where(eq(session.userId, id));
		for (const { token } of rows)
			expect(JSON.stringify(overview)).not.toContain(token);
		await endSessions(actor, (await outside.actor()).sessionId);
		expect(await outside.verified()).toBe(true);
		await endSessions(actor, null);
		expect(await second.verified()).toBe(false);
		expect(await client.verified()).toBe(true);
	}, 60000);

	it("fails a request whose message cannot be handed over", async () => {
		const { email } = await person();
		const client = await byCode(email);
		const taken = await person();
		const requests = async () => {
			await db.delete(accountAttempts);
			const answers = [];
			for (const address of [email, `${randomUUID()}@example.test`])
				for (const [path, extra] of [
					["email-otp/send-verification-otp", { type: "sign-in" }],
					["request-password-reset", {}],
				] as const)
					answers.push(
						await browser().post(path, { email: address, ...extra }),
					);
			for (const newEmail of [taken.email, `${randomUUID()}@example.test`])
				answers.push(
					await client.post("email-otp/request-email-change", { newEmail }),
				);
			return new Set(
				await Promise.all(
					answers.map(async (r) => `${r.status} ${await r.text()}`),
				),
			);
		};
		const unavailable = {
			message: "Email is not available now. Try again later.",
		};
		const fails = async () => {
			// One answer for every address, known or not.
			expect([...(await requests())]).toEqual([
				`503 ${JSON.stringify(unavailable)}`,
			]);
			expect(await sendConfirmationCode(client.headers())).toEqual({
				ok: false,
				...unavailable,
			});
		};
		const send = vi
			.spyOn(await getJobsClient(), "send")
			.mockRejectedValue(new Error("Queue stopped"));
		await fails();
		send.mockRestore();
		vi.stubEnv("SMTP_HOST", "");
		await fails();
		vi.stubEnv("SMTP_HOST", "127.0.0.1");
		for (const answer of await requests()) expect(answer).toMatch(/^200 /);

		// The operator's command waits for the mail server, which refuses here. It
		// gets that far only for an address that mail is not limited for.
		const setup = () =>
			withMail(() => auth.api.requestPasswordReset({ body: { email } }));
		const [limits] = await db.select().from(mailRestriction);
		await db.update(mailRestriction).set({ limited: true, addresses: [] });
		await expect(setup()).rejects.toThrow("Held. Mail is limited");
		await db.update(mailRestriction).set({ addresses: [email] });
		closeApplicationEmail();
		await expect(setup()).rejects.toThrow(unavailable.message);
		await db.update(mailRestriction).set(limits);
		await db.delete(heldMail).where(eq(heldMail.ref, email));
	}, 60000);

	it("leaves no secret in the log or the audit record", async () => {
		const events = await db
			.select()
			.from(auditEvents)
			.where(inArray(auditEvents.subjectId, made));
		const actions = new Set(events.map((event) => event.action));
		for (const action of ["address", "password", "authenticator"])
			expect(actions).toContain(`account.change.${action}`);
		const { rows } = await db.execute(
			sql`select data from pgboss.job where name='account.email'`,
		);
		getLogger().error({}, "Log capture works");
		expect(output).toContain("Log capture works");
		const written = JSON.stringify([events, rows]) + output;
		// Six digits turn up by chance inside the hex of an encrypted message.
		const words = new Set(written.split(/[^A-Za-z0-9_-]+/));
		for (const secret of secrets)
			expect(
				secret.length > 6 ? written.includes(secret) : words.has(secret),
				"secret written",
			).toBe(false);
		expect(output).not.toContain("@example.test");
	});
});
