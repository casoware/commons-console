import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import type pg from "pg";
import { expect, it, vi } from "vitest";
import {
	adoptBaseline,
	earlierCount,
	earlierHead,
} from "./adopt-baseline.server";
import { schemaTemplate, scratchDatabase } from "./testing";

const template = schemaTemplate();

type Recorded = { hash: string; created_at: string };
const record = (client: pg.Pool | pg.PoolClient, row: Recorded) =>
	client.query(
		"insert into drizzle.__drizzle_migrations(hash,created_at) values ($1,$2)",
		[row.hash, row.created_at],
	);
// The steps of a start, on one connection, like server/runtime.ts. The template
// has the migrations after the baseline already, so they are only recorded.
async function start(pool: pg.Pool, later: Recorded[] = []) {
	const client = await pool.connect();
	try {
		await adoptBaseline(client);
		for (const row of later) await record(client, row);
		await migrate(drizzle(client), { migrationsFolder: "drizzle" });
	} finally {
		client.release();
	}
}
const recorded = async (pool: pg.Pool) =>
	(
		await pool.query<Recorded>(
			"select hash,created_at from drizzle.__drizzle_migrations order by id",
		)
	).rows;
// The schema is the same as the earlier migrations made, so only the list differs.
async function list(pool: pg.Pool, hashes: string[]) {
	await pool.query("delete from drizzle.__drizzle_migrations");
	for (const [index, hash] of hashes.entries())
		await record(pool, { hash, created_at: String(index + 1) });
}
const history = (count: number, head: string) => [
	...Array.from({ length: count - 1 }, (_, index) => `earlier ${index}`),
	head,
];
// Every entry of the catalog with the transaction that wrote it last.
const catalog = async (pool: pg.Pool) =>
	(
		await pool.query(
			`select 'relation' as kind,oid::text,xmin::text from pg_class where relnamespace='public'::regnamespace
 union all select 'function',oid::text,xmin::text from pg_proc where pronamespace='public'::regnamespace
 union all select 'trigger',oid::text,xmin::text from pg_trigger
 union all select 'constraint',oid::text,xmin::text from pg_constraint where connamespace='public'::regnamespace order by 1,2`,
		)
	).rows;

it("records the baseline for a database with every earlier migration, and runs nothing", async () => {
	const scratch = scratchDatabase("adopt");
	const { pool } = scratch;
	const info = vi.spyOn(console, "info").mockImplementation(() => {});
	try {
		await scratch.create(template);
		const all = await recorded(pool);
		// The baseline would add this row again.
		await pool.query("delete from mail_restriction");
		await list(pool, history(earlierCount, earlierHead));
		const before = await catalog(pool);
		await start(pool, all.slice(1));
		expect(await recorded(pool)).toEqual(all);
		// The next start finds the baseline and leaves it.
		await start(pool);
		expect(await recorded(pool)).toEqual(all);
		expect(await catalog(pool)).toEqual(before);
		expect((await pool.query("select 1 from mail_restriction")).rowCount).toBe(
			0,
		);
	} finally {
		info.mockRestore();
		await scratch.drop();
	}
});

it("refuses any other history, names it and changes nothing", async () => {
	const scratch = scratchDatabase("adopt");
	const { pool } = scratch;
	const error = vi.spyOn(console, "error").mockImplementation(() => {});
	try {
		await scratch.create(template);
		for (const [count, head] of [
			[earlierCount - 1, "one before the last"],
			[earlierCount, "another last one"],
			[earlierCount + 1, earlierHead],
		] as const) {
			await list(pool, history(count, head));
			const before = await recorded(pool);
			await expect(start(pool)).rejects.toThrow(
				`lists ${count} applied migrations and the last one is ${head}`,
			);
			expect(await recorded(pool)).toEqual(before);
		}
		expect(error).toHaveBeenCalledTimes(3);
	} finally {
		error.mockRestore();
		await scratch.drop();
	}
});
