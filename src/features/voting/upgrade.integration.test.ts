import { randomUUID } from "node:crypto";
import { cp, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import pg from "pg";
import { afterAll, beforeAll, expect, it } from "vitest";
import { env } from "#/env";
import { rules } from "./model";

const name = `voting_upgrade_${randomUUID().replaceAll("-", "")}`;
const admin = new pg.Pool({ connectionString: env.DATABASE_URL });
const url = new URL(env.DATABASE_URL);
url.pathname = `/${name}`;
const pool = new pg.Pool({ connectionString: url.href });
let folder: string;
beforeAll(async () => {
	await admin.query(`CREATE DATABASE "${name}"`);
	folder = await mkdtemp(join(tmpdir(), "voting-upgrade-"));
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
it("keeps the meaning of saved thresholds, proxies and schedules", async () => {
	await cp("drizzle", folder, { recursive: true });
	const path = join(folder, "meta/_journal.json");
	const journal = JSON.parse(await readFile(path, "utf8"));
	const target = journal.entries.findIndex(
		(e: { tag: string }) => e.tag === "0044_vote_safety",
	);
	expect(target).toBeGreaterThan(0);
	journal.entries = journal.entries.slice(0, target);
	await writeFile(path, JSON.stringify(journal));
	const db = drizzle(pool);
	await migrate(db, { migrationsFolder: folder });
	const [meeting, contest, lot, seat, authority, delegate, proxy] = Array.from(
		{ length: 7 },
		() => randomUUID(),
	);
	const saved = {
		electorate: "membership",
		cutoff: "2030-01-01",
		opens: "2030-01-02T00:00:00.000Z",
		closes: "2030-01-03T00:00:00.000Z",
		quorum: 1,
		presence: "participation",
		abstentionCounts: true,
		threshold: 67,
		denominator: "decisive",
		tie: "runoff",
		proxy: "verified",
		joint: "either",
		representatives: false,
		channels: ["online"],
		authority: "Synthetic rule",
	};
	await pool.query(`insert into "user"(id,name,email,email_verified) values
 ('owner','Owner','owner@example.test',true),('holder','Holder','holder@example.test',true)`);
	await pool.query(
		`insert into meeting(id,title,kind,audience,location,agenda,starts_at,ends_at,revision,created_by)
 values ($1,'Annual','annual','board','Office','Agenda',now(),now()+interval '1 hour',4,'owner')`,
		[meeting],
	);
	await pool.query(
		`insert into property(id,lot_id,street_address,status,created_by) values ($1,'1','Street','active','owner')`,
		[lot],
	);
	await pool.query(
		`insert into vote_contest(id,meeting_id,meeting_revision,family_id,revision,binding,rules,question,created_by)
 values ($1,$2,4,$1,1,true,$3,'{}','owner')`,
		[contest, meeting, JSON.stringify(saved)],
	);
	await pool.query(
		`insert into voting_seat(id,contest_id,property_id,label,state,created_by) values ($1,$2,$3,'1','eligible','owner')`,
		[seat, contest, lot],
	);
	await pool.query(
		`insert into voting_authority(id,seat_id,name,user_id,role) values ($1,$2,'Owner','owner','owner'),($3,$2,'Other',null,'owner')`,
		[authority, seat, randomUUID()],
	);
	await pool.query(
		`insert into voting_delegate(id,contest_id,user_id) values ($1,$2,'holder')`,
		[delegate, contest],
	);
	await pool.query(
		`insert into vote_proxy(id,seat_id,delegate_id,created_by) values ($1,$2,$3,'owner')`,
		[proxy, seat, delegate],
	);
	await pool.query(
		`insert into vote_participation(seat_id,authority_id,channel,created_by) values ($1,$2,'online','owner')`,
		[seat, authority],
	);
	await migrate(db, { migrationsFolder: "drizzle" });
	const { rows } = await pool.query(
		`select c.rules, c.meeting_revision, m.terms_revision, p.grantor_id from vote_contest c
 join meeting m on m.id=c.meeting_id join voting_seat s on s.contest_id=c.id join vote_proxy p on p.seat_id=s.id`,
	);
	expect(rows).toEqual([
		{
			rules: {
				...saved,
				threshold: { numerator: 67, denominator: 100, comparison: "at least" },
			},
			meeting_revision: 4,
			terms_revision: 4,
			grantor_id: authority,
		},
	]);
	expect(rules.safeParse(rows[0].rules).success).toBe(true);
	await expect(
		pool.query(
			`insert into vote_participation(seat_id,authority_id,channel,created_by) values ($1,$2,'paper','owner')`,
			[seat, authority],
		),
	).rejects.toThrow("vote_exercise_once");
}, 30000);
