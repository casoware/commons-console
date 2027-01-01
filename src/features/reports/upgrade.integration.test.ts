import { randomUUID as uid } from "node:crypto";
import { cp, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import pg from "pg";
import { afterAll, beforeAll, expect, it } from "vitest";
import { env } from "#/env";

const name = `reconcile_upgrade_${uid().replaceAll("-", "")}`;
const admin = new pg.Pool({ connectionString: env.DATABASE_URL });
const url = new URL(env.DATABASE_URL);
url.pathname = `/${name}`;
const pool = new pg.Pool({ connectionString: url.href });
let folder: string;
beforeAll(async () => {
	await admin.query(`CREATE DATABASE "${name}"`);
	folder = await mkdtemp(join(tmpdir(), "reconcile-upgrade-"));
});
afterAll(async () => {
	try {
		await rm(folder, { recursive: true, force: true });
		await pool.end();
		await admin.query(`DROP DATABASE IF EXISTS "${name}"`);
	} finally {
		await admin.end();
	}
});

it("keeps the matches of completed reconciliations through the upgrade", async () => {
	await cp("drizzle", folder, { recursive: true });
	const path = join(folder, "meta/_journal.json");
	const journal = JSON.parse(await readFile(path, "utf8"));
	const target = journal.entries.findIndex((entry: { tag: string }) =>
		entry.tag.endsWith("_bank_lines"),
	);
	expect(target).toBeGreaterThan(0);
	journal.entries = journal.entries.slice(0, target);
	await writeFile(path, JSON.stringify(journal));
	await migrate(drizzle(pool), { migrationsFolder: folder });

	// The rows a reconciliation needs, without the full history behind them.
	const active = [uid(), uid(), uid()],
		reopened = [uid(), uid()];
	const client = await pool.connect();
	try {
		await client.query("set session_replication_role=replica");
		await client.query(
			`insert into "user"(id,name,email) values ('treasurer','Treasurer','treasurer@example.test')`,
		);
		const bankId = uid();
		for (const [index, [transactionId, ...lineIds]] of [
			active,
			reopened,
		].entries()) {
			const importId = uid();
			await client.query(
				"insert into bank_transaction(id,bank_id,occurred_on,cents,description,pending) values ($1,$2,'2024-01-05',100,'Deposit',false)",
				[transactionId, bankId],
			);
			for (const id of lineIds)
				await client.query(
					"insert into journal_line(id,entry_id,position,account_id,account_code,account_name,fund_id,fund_code,fund_name,side,cents) values ($1,$2,1,$2,'1','Cash',$2,'1','Operating','debit',100)",
					[id, uid()],
				);
			await client.query(
				"insert into bank_reconciliation(id,actor_id,digest,bank_id,import_id,starts_on,ends_on,statement,snapshot,reopened_at) values ($1,'treasurer','x',$2,$3,'2024-01-01','2024-01-31',$4,'{}',$5)",
				[
					uid(),
					bankId,
					importId,
					{ matches: [{ transactionId, lineIds }] },
					index ? new Date() : null,
				],
			);
		}
	} finally {
		await client.query("set session_replication_role=origin");
		client.release();
	}
	await migrate(drizzle(pool), { migrationsFolder: "drizzle" });
	const { rows } = await pool.query(
		"select transaction_id,line_id,position,recorded,released_at from bank_match order by position",
	);
	expect(rows).toEqual(
		active.slice(1).map((lineId, index) => ({
			transaction_id: active[0],
			line_id: lineId,
			position: index + 1,
			recorded: null,
			released_at: null,
		})),
	);
});
