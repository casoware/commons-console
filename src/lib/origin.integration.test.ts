import { randomUUID } from "node:crypto";
import { eq, inArray, sql } from "drizzle-orm";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { db } from "#/db";
import {
	accessGrants,
	accountAttempts,
	association,
	migrationSources,
	session,
	user,
} from "#/db/schema";
import { env } from "#/env";
import { openMail } from "#/features/account/mail.server";
import { migrationRequest } from "#/features/migration/request.server";
import { stillClock } from "#/features/protection/testing";
import { referenceTo } from "#/features/references/testing";
import { createJobsBoss } from "#/integrations/jobs/boss.server";
import { stopJobsClient } from "#/integrations/jobs/client.server";
import { auth, handleAuth, verifiedSession } from "./auth";
import { closeApplicationEmail } from "./email.server";
import { atAdditionalOrigin, fromOwnPage } from "./origin.server";
import { createPrivateFiles } from "./private-files.server";

const primary = new URL(env.APP_BASE_URL).origin;
const second = "https://console.example.test";
const foreign = "https://console.example.test.elsewhere.test";
const id = randomUUID(),
	email = `${id}@example.test`;
const { pace } = stillClock();
let checks: boolean | string[];

beforeAll(async () => {
	vi.stubEnv("APP_ADDITIONAL_ORIGINS", second);
	vi.stubEnv("SMTP_HOST", "127.0.0.1");
	vi.stubEnv("SMTP_PORT", "1");
	vi.stubEnv("SMTP_SECURITY", "opportunistic");
	vi.stubEnv("EMAIL_FROM_ADDRESS", "office@example.test");
	// Better Auth does not check origins under a test runner. Check as in
	// production.
	const context = await auth.$context;
	checks = context.skipOriginCheck;
	context.skipOriginCheck = false;
	const boss = createJobsBoss("migration");
	await boss.start();
	await boss.stop({ graceful: true });
	await db.insert(user).values({ id, email, name: "Fixture" });
});
afterAll(async () => {
	vi.unstubAllEnvs();
	(await auth.$context).skipOriginCheck = checks;
	closeApplicationEmail();
	await db.delete(accountAttempts);
	await db.delete(accessGrants).where(eq(accessGrants.userId, id));
	await db.delete(user).where(eq(user.id, id));
	await stopJobsClient();
});

/** What a browser at this address sends, through a proxy that keeps the host. */
function browser(origin: string) {
	const jar = new Map<string, string>();
	const headers = () =>
		new Headers({
			"content-type": "application/json",
			origin,
			host: new URL(origin).host,
			cookie: [...jar].map(([name, value]) => `${name}=${value}`).join("; "),
		});
	return {
		headers,
		jar,
		async post(path: string, body: object) {
			const response = await handleAuth(
				new Request(`${origin}/api/auth/${path}`, {
					method: "POST",
					headers: headers(),
					body: JSON.stringify(body),
				}),
				undefined,
				pace,
			);
			for (const cookie of response.headers.getSetCookie()) {
				// Bound to the host that set it, never to a shared domain.
				expect(cookie).not.toMatch(/domain=/i);
				const [name, value] = cookie.split(";")[0].split("=");
				if (value) jar.set(name, value);
				else jar.delete(name);
			}
			return response;
		},
	};
}
async function lastText() {
	const { rows } = await db.execute<{ sealed: string }>(
		sql`select data->>'sealed' sealed from pgboss.job where name='account.email' order by created_on`,
	);
	let text = "";
	for (const { sealed } of rows)
		await openMail(sealed, async (mail) => {
			if (mail.to === email) text = mail.text;
		});
	return text;
}
const askLink = (client: ReturnType<typeof browser>) =>
	client.post("sign-in/magic-link", { email, callbackURL: "/app" });

it.each([primary, second])(
	"signs in and changes something at %s",
	async (origin) => {
		const client = browser(origin);
		expect((await askLink(client)).status).toBe(200);
		const text = await lastText();
		// Links use the primary address, wherever they were asked for.
		expect(text).toContain(`${primary}/sign-in#`);
		expect(text).not.toContain(second);
		const link = new URL(text.match(/https?:\S+/)?.[0] ?? "");
		const token = new URLSearchParams(link.hash.slice(1)).get("link");
		expect((await client.post("magic-link/verify", { token })).status).toBe(
			200,
		);
		expect(await verifiedSession(client.headers())).toBeTruthy();
		expect(
			fromOwnPage(
				new Request(`${origin}/api/forms`, {
					method: "POST",
					headers: client.headers(),
				}),
			),
		).toBe(true);
		expect((await client.post("sign-out", {})).status).toBe(200);
		expect(await verifiedSession(client.headers())).toBeNull();
	},
);

it("refuses every other address", async () => {
	const own = browser(second);
	expect((await askLink(own)).status).toBe(200);
	const text = await lastText();
	const link = new URL(text.match(/https?:\S+/)?.[0] ?? "");
	const token = new URLSearchParams(link.hash.slice(1)).get("link");
	for (const origin of [
		foreign,
		"https://other.example.test",
		"http://console.example.test",
		"https://console.example.test:8443",
		"null",
	]) {
		const headers = own.headers();
		headers.set("origin", origin);
		const post = (path: string, body: object) =>
			handleAuth(
				new Request(`${second}/api/auth/${path}`, {
					method: "POST",
					headers,
					body: JSON.stringify(body),
				}),
				undefined,
				pace,
			);
		expect((await post("magic-link/verify", { token })).status).toBe(403);
		headers.set("cookie", "better-auth.session_token=anything");
		for (const [path, body] of [
			["sign-in/email", { email, password: randomUUID() }],
			["sign-out", {}],
		] as const)
			expect((await post(path, body)).status).toBe(403);
		expect(fromOwnPage(new Request(second, { method: "POST", headers }))).toBe(
			false,
		);
	}
	expect(fromOwnPage(new Request(second, { method: "POST" }))).toBe(false);
	// Nobody used the link up, and it works where it belongs.
	expect((await own.post("magic-link/verify", { token })).status).toBe(200);
});

it("offers Google and Facebook only where they return to", () => {
	const at = (host: string) => atAdditionalOrigin(new Headers({ host }));
	expect([at(new URL(primary).host), at("console.example.test")]).toEqual([
		false,
		true,
	]);
});

it("takes an import file and gives it back at the second address only", async () => {
	const client = browser(second);
	await askLink(client);
	const link = new URL((await lastText()).match(/https?:\S+/)?.[0] ?? "");
	const token = new URLSearchParams(link.hash.slice(1)).get("link");
	expect((await client.post("magic-link/verify", { token })).status).toBe(200);
	const created = await db
		.insert(association)
		.values({ administratorId: id, acceptedAt: new Date() })
		.onConflictDoNothing()
		.returning();
	await db.insert(accessGrants).values(
		["migration.manage", "properties.view"].map((action) => ({
			userId: id,
			role: "administrator",
			action,
		})),
	);
	await db.update(user).set({ twoFactorEnabled: true }).where(eq(user.id, id));
	await db
		.update(session)
		.set({ factorVerified: true })
		.where(eq(session.userId, id));
	const body = `Lot,Address\n1,${randomUUID()}\n`;
	const upload = (origin: string) => {
		const headers = client.headers();
		headers.set("origin", origin);
		headers.set("x-label", "Example");
		headers.set("x-kind", "csv");
		headers.set("x-file-name", "homes.csv");
		return migrationRequest({
			request: new Request(`${second}/api/migration-source`, {
				method: "POST",
				headers,
				body,
			}),
		});
	};
	const download = async (key: string, cookie = true) => {
		const headers = client.headers();
		// A browser sends no origin with an ordinary download.
		headers.delete("origin");
		if (!cookie) headers.delete("cookie");
		return migrationRequest({
			request: new Request(
				`${second}/api/migration-source?ref=${await referenceTo(db, key)}`,
				{
					headers,
				},
			),
		});
	};
	const mine = () =>
		db
			.select({ id: migrationSources.id, key: migrationSources.storageKey })
			.from(migrationSources)
			.where(eq(migrationSources.actorId, id));
	try {
		expect((await upload(foreign)).status).toBe(403);
		expect(await mine()).toEqual([]);
		const saved = await upload(second);
		expect(saved.status).toBe(200);
		const { id: key } = await saved.json();
		const file = await download(key);
		expect(file.status).toBe(200);
		expect(await file.text()).toBe(body);
		expect((await download(key, false)).status).toBe(404);
	} finally {
		const rows = await mine();
		const files = createPrivateFiles(["migration"]);
		for (const row of rows) await files.deleteObject(row.key);
		await db.delete(migrationSources).where(
			inArray(
				migrationSources.id,
				rows.map((row) => row.id),
			),
		);
		if (created.length)
			await db.delete(association).where(eq(association.administratorId, id));
	}
});
