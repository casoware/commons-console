import { randomUUID } from "node:crypto";
import { base32 } from "@better-auth/utils/base32";
import { createOTP } from "@better-auth/utils/otp";
import { betterAuth } from "better-auth";
import { eq } from "drizzle-orm";
import { expect, it } from "vitest";
import { db } from "#/db";
import { accessGrants, user, verification } from "#/db/schema";
import { auth, verifiedSession } from "./auth";

it("requires verified email and a per-session factor, including after a password reset", async () => {
	const email = `security-${randomUUID()}@example.test`;
	const id = randomUUID(),
		password = randomUUID();
	let reset = "";
	const instance = betterAuth({
		...auth.options,
		emailAndPassword: {
			...auth.options.emailAndPassword,
			async sendResetPassword({ token }) {
				reset = token;
			},
		},
	});
	const base = auth.options.baseURL;
	function browser() {
		const jar = new Map<string, string>();
		function headers() {
			return new Headers({
				"content-type": "application/json",
				origin: base,
				cookie: [...jar].map(([name, value]) => `${name}=${value}`).join("; "),
			});
		}
		return {
			async post(path: string, body: object) {
				const response = await instance.handler(
					new Request(`${base}/api/auth/${path}`, {
						method: "POST",
						headers: headers(),
						body: JSON.stringify(body),
					}),
				);
				for (const cookie of response.headers.getSetCookie()) {
					const [name, value] = cookie.split(";")[0].split("=");
					if (value) jar.set(name, value);
					else jar.delete(name);
				}
				return response;
			},
			async verified() {
				return !!(await verifiedSession(headers()));
			},
		};
	}
	const first = browser(),
		other = browser();
	try {
		expect(
			(await first.post("sign-up/email", { name: "Example", email, password }))
				.ok,
		).toBe(false);
		await db.insert(user).values({ id, email, name: "Fixture" });
		await db.insert(accessGrants).values({
			userId: id,
			role: "accountant",
			action: "accounting.view",
		});
		await first.post("request-password-reset", { email });
		expect(!!reset).toBe(true);
		const stored = await db
			.select()
			.from(verification)
			.where(eq(verification.value, id));
		expect(stored.some((row) => row.identifier.includes(reset))).toBe(false);
		expect(
			(
				await first.post("reset-password", {
					token: reset,
					newPassword: password,
				})
			).ok,
		).toBe(true);
		expect(
			(
				await first.post("reset-password", {
					token: reset,
					newPassword: password,
				})
			).ok,
		).toBe(false);
		expect((await first.post("sign-in/email", { email, password })).ok).toBe(
			true,
		);
		expect(await first.verified()).toBe(false);
		expect((await other.post("sign-in/email", { email, password })).ok).toBe(
			true,
		);
		const setup = await first.post("two-factor/enable", { password });
		expect(setup.status).toBe(200);
		const { totpURI, backupCodes } = await setup.json();
		const key = new URL(totpURI).searchParams.get("secret") ?? "";
		const otp = createOTP(base32.decode(key));
		expect(
			(await first.post("two-factor/verify-totp", { code: await otp.totp() }))
				.status,
		).toBe(200);
		expect(await first.verified()).toBe(true);
		// Also covers the pending session shape used by social callbacks.
		expect(await other.verified()).toBe(false);
		expect(
			(
				await other.post("link-social", {
					provider: "google",
					callbackURL: "/app/security",
				})
			).status,
		).toBe(403);
		expect(
			(await other.post("two-factor/verify-totp", { code: "invalid" })).ok,
		).toBe(false);
		expect(await other.verified()).toBe(false);
		expect(
			(await other.post("two-factor/generate-backup-codes", { password })).ok,
		).toBe(false);
		expect((await other.post("two-factor/enable", { password })).ok).toBe(
			false,
		);
		expect((await other.post("two-factor/disable", { password })).ok).toBe(
			false,
		);
		expect(
			(await other.post("two-factor/verify-totp", { code: await otp.totp() }))
				.ok,
		).toBe(true);
		expect(await other.verified()).toBe(true);
		const next = browser();
		const challenge = await next.post("sign-in/email", { email, password });
		expect((await challenge.json()).twoFactorRedirect).toBe(true);
		expect(await next.verified()).toBe(false);
		expect(
			(
				await next.post("two-factor/verify-backup-code", {
					code: backupCodes[0],
				})
			).status,
		).toBe(200);
		expect(await next.verified()).toBe(true);
		const replay = browser();
		await replay.post("sign-in/email", { email, password });
		expect(
			(
				await replay.post("two-factor/verify-backup-code", {
					code: backupCodes[0],
				})
			).ok,
		).toBe(false);
		expect(await replay.verified()).toBe(false);
		expect(
			(await replay.post("two-factor/verify-totp", { code: await otp.totp() }))
				.status,
		).toBe(200);
		expect(await replay.verified()).toBe(true);
		expect((await replay.post("revoke-other-sessions", {})).ok).toBe(true);
		expect(await first.verified()).toBe(false);
		await replay.post("request-password-reset", { email });
		const newPassword = randomUUID();
		expect(
			(await replay.post("reset-password", { token: reset, newPassword })).ok,
		).toBe(true);
		expect(await replay.verified()).toBe(false);
		expect(
			(
				await (
					await replay.post("sign-in/email", { email, password: newPassword })
				).json()
			).twoFactorRedirect,
		).toBe(true);
	} finally {
		await db.delete(verification).where(eq(verification.value, id));
		await db.delete(accessGrants).where(eq(accessGrants.userId, id));
		await db.delete(user).where(eq(user.id, id));
	}
}, 30000);
