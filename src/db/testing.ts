// A disposable database for a test file or for one test.
import { randomUUID } from "node:crypto";
import { cp, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import pg from "pg";
import { afterAll, beforeAll } from "vitest";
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

// The schema of today, or as it was before the migration with this ending.
async function build(pool: pg.Pool, before?: string) {
	if (!before) return migrate(drizzle(pool), { migrationsFolder: "drizzle" });
	const folder = await mkdtemp(join(tmpdir(), "migrations-"));
	try {
		await cp("drizzle", folder, { recursive: true });
		const path = join(folder, "meta/_journal.json");
		const journal = JSON.parse(await readFile(path, "utf8"));
		const target = journal.entries.findIndex((entry: { tag: string }) =>
			entry.tag.endsWith(before),
		);
		if (target < 1) throw new Error(`No migration ${before}`);
		journal.entries = journal.entries.slice(0, target);
		await writeFile(path, JSON.stringify(journal));
		await migrate(drizzle(pool), { migrationsFolder: folder });
	} finally {
		await rm(folder, { recursive: true, force: true });
	}
}
// Running every migration takes longer than most tests, and on a busy host
// longer than the five seconds that a test or a hook has. These two do it in a
// hook of their own, which has the time. Call them at the top of a file: the
// hooks belong to the file that calls.

/** For tests that each need a database: pass the name to `create` of theirs. */
export function schemaTemplate(before?: string) {
	const template = scratchDatabase("template");
	beforeAll(async () => {
		await template.create();
		try {
			await build(template.pool, before);
		} finally {
			await template.close();
		}
		// Dropping a database waits until the server has written everything to disk,
		// here the tables of all migrations. Without this the first test of the file
		// would wait for it when it drops its copy.
		const spare = scratchDatabase("template_spare");
		await spare.create();
		await spare.drop();
	}, 30000);
	afterAll(template.drop);
	return template.name;
}
/** One database for the whole file, ready for its hooks. The file drops it. */
export function migratedDatabase(prefix: string, options?: pg.PoolConfig) {
	const scratch = scratchDatabase(prefix, options);
	beforeAll(async () => {
		await scratch.create();
		await build(scratch.pool);
	}, 30000);
	return scratch;
}
