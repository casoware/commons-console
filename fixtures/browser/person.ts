import { createHmac, randomUUID } from "node:crypto";
import type { BrowserContext } from "@playwright/test";
import pg from "pg";

// Records and signed-in people for a browser test, straight into its database.
export const openPool = () =>
	new pg.Pool({ connectionString: process.env.DATABASE_URL });

/** Adds one row. Objects and lists go in as JSON. */
export async function put(
	pool: Pick<pg.Pool, "query">,
	table: string,
	row: Record<string, unknown>,
): Promise<{ id: string }> {
	const keys = Object.keys(row);
	const { rows } = await pool.query(
		`insert into "${table}" (${keys.map((key) => `"${key}"`)}) values (${keys.map((_, i) => `$${i + 1}`)}) returning *`,
		Object.values(row).map((value) =>
			value && typeof value === "object" && !(value instanceof Date)
				? JSON.stringify(value)
				: value,
		),
	);
	return rows[0];
}

/** An account with these rights and nothing else, signed in with both factors. */
export async function signIn(
	pool: pg.Pool,
	context: BrowserContext,
	origin: string,
	name: string,
	actions: readonly string[],
) {
	const id = randomUUID();
	const token = randomUUID();
	await put(pool, "user", {
		id,
		name,
		email: `${id.slice(0, 8)}@example.test`,
		email_verified: true,
		two_factor_enabled: true,
	});
	for (const action of actions)
		await put(pool, "access_grant", {
			user_id: id,
			role: "administrator",
			action,
		});
	await put(pool, "session", {
		id: randomUUID(),
		user_id: id,
		token,
		expires_at: new Date(Date.now() + 3600000),
		factor_verified: true,
	});
	const signature = createHmac(
		"sha256",
		process.env.BETTER_AUTH_SECRET ?? "development-only-secret-change-me-now",
	)
		.update(token)
		.digest("base64");
	await context.addCookies([
		{
			name: "better-auth.session_token",
			value: encodeURIComponent(`${token}.${signature}`),
			url: origin,
			httpOnly: true,
		},
	]);
	return id;
}
