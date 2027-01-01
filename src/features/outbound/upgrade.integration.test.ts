import { randomUUID as uid } from "node:crypto";
import { cp, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import pg from "pg";
import { afterAll, beforeAll, expect, it } from "vitest";
import { env } from "#/env";

const admin = new pg.Pool({ connectionString: env.DATABASE_URL });
const template = `outbound_upgrade_${uid().replaceAll("-", "")}`;
let folder: string;
const connect = (name: string) => {
	const url = new URL(env.DATABASE_URL);
	url.pathname = `/${name}`;
	return new pg.Pool({ connectionString: url.href });
};

beforeAll(async () => {
	folder = await mkdtemp(join(tmpdir(), "outbound-upgrade-"));
	await cp("drizzle", folder, { recursive: true });
	const path = join(folder, "meta/_journal.json");
	const journal = JSON.parse(await readFile(path, "utf8"));
	const target = journal.entries.findIndex((e: { tag: string }) =>
		e.tag.endsWith("_mail_restriction"),
	);
	expect(target).toBeGreaterThan(0);
	journal.entries = journal.entries.slice(0, target);
	await writeFile(path, JSON.stringify(journal));
	await admin.query(`CREATE DATABASE "${template}"`);
	const pool = connect(template);
	await migrate(drizzle(pool), { migrationsFolder: folder });
	// An installation with one administrator and one owner who never had mail.
	await pool.query(`
 INSERT INTO "user" (id,name,email,email_verified) VALUES
 ('admin','Administrator','Admin@example.test',true),('owner','Owner','owner@example.test',false);
 INSERT INTO association (administrator_id) VALUES ('admin');
 INSERT INTO person (id,name,email,kind,created_by) VALUES
 ('00000000-0000-4000-8000-000000000001','Owner','owner@example.test','individual','admin'),
 ('00000000-0000-4000-8000-000000000002','Administrator','admin@example.test','individual','admin');
 INSERT INTO mailbox (id,kind,title,address,actor_id) VALUES ('00000000-0000-4000-8000-000000000003','shared','Office','office@example.test','admin');
 INSERT INTO mail_thread (id,mailbox_id,subject,updated_at) VALUES ('00000000-0000-4000-8000-000000000004','00000000-0000-4000-8000-000000000003','Subject',now());
 `);
	await pool.end();
}, 60000);
afterAll(async () => {
	await rm(folder, { recursive: true, force: true });
	await admin.query(`DROP DATABASE IF EXISTS "${template}"`);
	await admin.end();
});

const person = (last: number) => `'00000000-0000-4000-8000-00000000000${last}'`;
const message = (to: string, bcc: string, outcome: string) => `
 WITH m AS (INSERT INTO mail_message (mailbox_id,thread_id,sender,recipients,bcc,subject,body,status,header_id,received_at)
 VALUES (${person(3)},${person(4)},'office@example.test',ARRAY['${to}'],ARRAY[${bcc}]::text[],'Subject','','${outcome}','<1@example.test>',now()) RETURNING id)
 INSERT INTO mail_attempt (message_id,actor_id,outcome) SELECT id,'admin','${outcome}' FROM m;`;
const notice = (who: number, status: string, reason: string) => `
 INSERT INTO announcement (id,title,body,kind,audience,pinned,urgent,starts_at,expires_at,created_by)
 VALUES (${person(5)},'Notice','','news','homes',false,false,now(),now()+interval '1 day','admin');
 INSERT INTO notice_delivery (notice_id,person_id,revision,status,reason) VALUES (${person(5)},${person(who)},1,'${status}','${reason}');`;

// These records hang off invoices, forms and mandates that do not matter here.
const loose = (values: string) => `
 SET session_replication_role=replica; ${values}; SET session_replication_role=origin;`;
const billed = (to: string, state: string) =>
	loose(`INSERT INTO billing_delivery (id,actor_id,invoice_id,method,destination,state)
 VALUES (gen_random_uuid(),'admin',gen_random_uuid(),'email','${to}','${state}')`);
const receipt = (to: string) =>
	loose(`INSERT INTO form_submission (id,nonce,revision_id,answers,receipt_email) VALUES (${person(6)},gen_random_uuid(),gen_random_uuid(),'[]','${to}');
 INSERT INTO form_notice (submission_id,version,state) VALUES (${person(6)},1,'accepted')`);
const autopay = (who: number) =>
	loose(`INSERT INTO payment_mandate (id,user_id,payer_id,property_id,relationship_id,invoice_id,merchant,revision,method,terms)
 VALUES (${person(7)},'owner',${person(who)},gen_random_uuid(),gen_random_uuid(),gen_random_uuid(),'x',1,'card','{}');
 INSERT INTO mandate_notice (mandate_id,due_on,amount,state) VALUES (${person(7)},now(),1,'accepted')`);

it.each([
	["nothing was sent", "", true],
	[
		"only administrators got mail",
		message("admin@example.test", "'ADMIN@example.test'", "sent") +
			notice(2, "sent", "Accepted by mail server") +
			billed("admin@example.test", "accepted") +
			receipt("Admin@Example.test") +
			autopay(2),
		true,
	],
	[
		"a message to somebody else failed, or nobody knows",
		message("owner@example.test", "", "failed") +
			notice(1, "uncertain", "Verify with mailbox before taking action") +
			billed("owner@example.test", "uncertain"),
		true,
	],
	[
		"somebody else was a blind recipient",
		message("admin@example.test", "'owner@example.test'", "sent"),
		false,
	],
	["an invoice was accepted", billed("owner@example.test", "accepted"), false],
	["a form receipt was accepted", receipt("owner@example.test"), false],
	["a payment notice was accepted", autopay(1), false],
	["a notice reached an owner", notice(1, "sent", "Accepted"), false],
	[
		"a notice was returned",
		notice(1, "failed", "Returned by the recipient''s mail server"),
		false,
	],
	[
		"somebody else confirmed an address",
		`UPDATE "user" SET email_verified=true WHERE id='owner'`,
		false,
	],
])("decides after an upgrade where %s", async (_, history, limited) => {
	const name = `outbound_upgrade_${uid().replaceAll("-", "")}`;
	await admin.query(`CREATE DATABASE "${name}" TEMPLATE "${template}"`);
	const pool = connect(name);
	try {
		if (history) await pool.query(history);
		await migrate(drizzle(pool), { migrationsFolder: "drizzle" });
		const { rows } = await pool.query("SELECT * FROM mail_restriction");
		expect(rows).toHaveLength(1);
		expect(rows[0]).toMatchObject({
			limited,
			addresses: [],
			domains: [],
			office_holders: false,
		});
	} finally {
		await pool.end();
		await admin.query(`DROP DATABASE IF EXISTS "${name}"`);
	}
});

it("starts limited on a new installation", async () => {
	const name = `outbound_new_${uid().replaceAll("-", "")}`;
	await admin.query(`CREATE DATABASE "${name}"`);
	const pool = connect(name);
	try {
		await migrate(drizzle(pool), { migrationsFolder: "drizzle" });
		const { rows } = await pool.query("SELECT limited FROM mail_restriction");
		expect(rows).toEqual([{ limited: true }]);
	} finally {
		await pool.end();
		await admin.query(`DROP DATABASE IF EXISTS "${name}"`);
	}
}, 30000);
