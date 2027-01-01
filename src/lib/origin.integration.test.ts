import { randomUUID } from "node:crypto";
import { eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, expect, it, vi } from "vitest";

const primary = "http://localhost:3000";
const second = "https://console.example.test";
const foreign = "https://console.example.test.elsewhere.test";
const id = randomUUID(),
	email = `${id}@example.test`;

// The addresses are read once, when the application starts.
async function load() {
	process.env.APP_BASE_URL = primary;
	process.env.APP_ADDITIONAL_ORIGINS = second;
	const [auth, { db }, schema, origin, mail] = await Promise.all([
		import("./auth"),
		import("#/db"),
		import("#/db/schema"),
		import("./origin.server"),
		import("#/features/account/mail.server"),
	]);
	return { ...auth, db, schema, ...origin, ...mail };
}
let app: Awaited<ReturnType<typeof load>>;

beforeAll(async () => {
	vi.stubEnv("SMTP_HOST", "127.0.0.1");
	vi.stubEnv("SMTP_PORT", "1");
	vi.stubEnv("SMTP_SECURITY", "opportunistic");
	vi.stubEnv("EMAIL_FROM_ADDRESS", "office@example.test");
	app = await load();
	// Better Auth does not check origins under a test runner. Check as in
	// production.
	(await app.auth.$context).skipOriginCheck = false;
	const { createJobsBoss } = await import("#/integrations/jobs/boss.server");
	const boss = createJobsBoss("migration");
	await boss.start();
	await boss.stop({ graceful: true });
	await app.db.insert(app.schema.user).values({ id, email, name: "Fixture" });
});
afterAll(async () => {
	vi.unstubAllEnvs();
	const { db, schema } = app;
	await db.delete(schema.accountAttempts);
	await db.delete(schema.user).where(eq(schema.user.id, id));
	const { stopJobsClient } = await import("#/integrations/jobs/client.server");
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
			const response = await app.handleAuth(
				new Request(`${origin}/api/auth/${path}`, {
					method: "POST",
					headers: headers(),
					body: JSON.stringify(body),
				}),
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
	const { rows } = await app.db.execute<{ sealed: string }>(
		sql`select data->>'sealed' sealed from pgboss.job where name='account.email' order by created_on`,
	);
	let text = "";
	for (const { sealed } of rows)
		await app.openMail(sealed, async (mail) => {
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
		expect(await app.verifiedSession(client.headers())).toBeTruthy();
		expect(
			app.fromOwnPage(
				new Request(`${origin}/api/forms`, {
					method: "POST",
					headers: client.headers(),
				}),
			),
		).toBe(true);
		expect((await client.post("sign-out", {})).status).toBe(200);
		expect(await app.verifiedSession(client.headers())).toBeNull();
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
			app.handleAuth(
				new Request(`${second}/api/auth/${path}`, {
					method: "POST",
					headers,
					body: JSON.stringify(body),
				}),
			);
		expect((await post("magic-link/verify", { token })).status).toBe(403);
		headers.set("cookie", "better-auth.session_token=anything");
		for (const [path, body] of [
			["sign-in/email", { email, password: randomUUID() }],
			["sign-out", {}],
		] as const)
			expect((await post(path, body)).status).toBe(403);
		expect(
			app.fromOwnPage(new Request(second, { method: "POST", headers })),
		).toBe(false);
	}
	expect(app.fromOwnPage(new Request(second, { method: "POST" }))).toBe(false);
	// Nobody used the link up, and it works where it belongs.
	expect((await own.post("magic-link/verify", { token })).status).toBe(200);
});

it("offers Google and Facebook only where they return to", () => {
	const at = (host: string) => app.atAdditionalOrigin(new Headers({ host }));
	expect([at("localhost:3000"), at("console.example.test")]).toEqual([
		false,
		true,
	]);
});
