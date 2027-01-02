// The one step that carries an existing database over to the baseline. Before the
// first release 85 migrations became the single drizzle/0000_baseline.sql, which
// makes exactly the schema that they made. A database that has all of them is at
// the baseline already: it only has to say so, and its tables are not touched.
//
// Delete this file, its test and its call in server/runtime.ts the next time that
// the migrations are cleaned up. By then no database remembers the old ones.
import { readMigrationFiles } from "drizzle-orm/migrator";
import type pg from "pg";

// The end of the old history: how many migrations it had, and the SHA-256 of the
// last file, 0084_earlier_balances.sql, as Drizzle recorded it.
export const earlierCount = 85;
export const earlierHead =
	"90b5c499fc15665def239a707474a23ce4973f585d231dbd65163d7e261ef4c5";

/** Call this under the startup lock, before the migrations run. */
export async function adoptBaseline(client: pg.ClientBase) {
	const {
		rows: [{ found }],
	} = await client.query(
		"select to_regclass('drizzle.__drizzle_migrations') is not null as found",
	);
	if (!found) return;
	const { rows } = await client.query<{ hash: string }>(
		"select hash from drizzle.__drizzle_migrations order by id",
	);
	const [baseline] = readMigrationFiles({ migrationsFolder: "drizzle" });
	// A new database, or one that began with the baseline.
	if (!rows.length || rows[0].hash === baseline.hash) return;
	const last = rows[rows.length - 1].hash;
	if (rows.length !== earlierCount || last !== earlierHead) {
		const message = `Upgrade refused. The database lists ${rows.length} applied migrations and the last one is ${last}. This version starts only on an empty database, on one that began with its baseline (${baseline.hash}), or on one with all ${earlierCount} earlier migrations up to ${earlierHead}. Nothing was changed. If the database comes from an earlier version, start the last version before the baseline once, and then this one.`;
		console.error(message);
		throw new Error(message);
	}
	// One statement, so the list is never empty for anybody, not even after a crash.
	await client.query(
		`with earlier as (delete from drizzle.__drizzle_migrations)
 insert into drizzle.__drizzle_migrations (hash, created_at) values ($1, $2)`,
		[baseline.hash, baseline.folderMillis],
	);
	console.info(
		`Recorded the baseline in place of ${earlierCount} earlier migrations`,
	);
}
