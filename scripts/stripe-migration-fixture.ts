// Creates a database with the committed migrations and checks the Stripe tables
// in it. Nothing contacts Stripe.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import pg from "pg";
import { trackFixturePool } from "./stripe-fixture-pool";

const adminUrl =
	process.env.STRIPE_FIXTURE_DATABASE_URL ?? process.env.DATABASE_URL;
assert.ok(adminUrl);
const admin = new pg.Pool({ connectionString: adminUrl });
const name = `stripe_schema_${randomUUID().replaceAll("-", "")}`;
const url = new URL(adminUrl);
url.pathname = `/${name}`;
const pool = new pg.Pool({ connectionString: url.href });
const closePool = trackFixturePool(pool);
try {
	await admin.query(`CREATE DATABASE "${name}"`);
	const applied = async () =>
		(
			await pool.query(
				"select hash,created_at from drizzle.__drizzle_migrations order by id",
			)
		).rows;
	await migrate(drizzle(pool), { migrationsFolder: "drizzle" });
	const first = await applied();
	await migrate(drizzle(pool), { migrationsFolder: "drizzle" });
	assert.deepEqual(await applied(), first);
	for (const table of [
		"stripe_binding",
		"stripe_projection",
		"stripe_operation",
		"stripe_inbox",
	])
		assert.equal(
			(
				await pool.query("select from pg_tables where tablename=$1", [table])
			).rowCount,
			1,
		);
	// One Stripe customer belongs to one scope.
	const bind = (scope: string, resource: string) =>
		pool.query(
			"insert into stripe_binding(id,scope_kind,scope_id,local_resource_id,connection_id,resource_kind,remote_id,created_at) values ($1,'user',$2,$3,'default','customer','cus_unique',now())",
			[randomUUID(), scope, resource],
		);
	await bind("one", "customer");
	await assert.rejects(bind("foreign", "other"), { code: "23505" });
	console.info(
		"Stripe tables and the one-owner constraint are in a new database, and a repeated migration changes nothing.",
	);
} finally {
	await closePool();
	await admin.query(`DROP DATABASE IF EXISTS "${name}"`);
	await admin.end();
}
