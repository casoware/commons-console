// A disposable database for a test file or for one test.
import { randomUUID } from "node:crypto";
import pg from "pg";
import { env } from "#/env";
import { trackFixturePool } from "../../scripts/stripe-fixture-pool";

async function manage(statement: string) {
	const admin = new pg.Client({ connectionString: env.DATABASE_URL });
	await admin.connect();
	try {
		await admin.query(statement);
	} finally {
		await admin.end();
	}
}

// Nothing connects until `create` has run. Every connection to the database must
// come from `pool`, because `drop` waits for these and no others.
export function scratchDatabase(prefix: string, options?: pg.PoolConfig) {
	const name = `${prefix}_${randomUUID().replaceAll("-", "")}`;
	const url = new URL(env.DATABASE_URL);
	url.pathname = `/${name}`;
	const pool = new pg.Pool({ ...options, connectionString: url.href });
	const end = trackFixturePool(pool);
	let closed: Promise<void> | undefined;
	// `pool.end()` resolves before its connections have closed. This waits for
	// each of them, and has to precede the use of the database as a template.
	const close = () => {
		closed ??= end();
		return closed;
	};
	return {
		name,
		pool,
		create: (template?: string) =>
			manage(
				`create database "${name}"${template ? ` template "${template}"` : ""}`,
			),
		close,
		// Never add `with (force)`. It terminates connections that are still closing,
		// and the error of an idle one belongs to no test but fails the run. Without
		// it, a connection that a test left open makes the teardown fail.
		async drop() {
			await close();
			await manage(`drop database if exists "${name}"`);
		},
	};
}
