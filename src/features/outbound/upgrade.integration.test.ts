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
let installed: string;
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
	// One folder ends before the restriction existed and one right after it.
	installed = join(folder, "installed");
	await cp("drizzle", installed, { recursive: true });
	await writeFile(
		join(installed, "meta/_journal.json"),
		JSON.stringify({
			...journal,
			entries: journal.entries.slice(0, target + 1),
		}),
	);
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
const billed = (to: string, state: string, hours = 0) =>
	loose(`INSERT INTO billing_delivery (id,actor_id,invoice_id,method,destination,state,created_at)
 VALUES (gen_random_uuid(),'admin',gen_random_uuid(),'email','${to}','${state}',now()-interval '${hours} hours')`);
/** Accepted invoices for a number of owners, each an equal time apart. */
const invoices = (owners: number, hours: number, address = "") =>
	Array.from({ length: owners }, (_, i) =>
		billed(
			address || `owner${i}@example.test`,
			"accepted",
			(hours * i) / (owners - 1),
		),
	).join("");
const receipt = (to: string) =>
	loose(`INSERT INTO form_submission (id,nonce,revision_id,answers,receipt_email) VALUES (${person(6)},gen_random_uuid(),gen_random_uuid(),'[]','${to}');
 INSERT INTO form_notice (submission_id,version,state) VALUES (${person(6)},1,'accepted')`);
const autopay = (who: number) =>
	loose(`INSERT INTO payment_mandate (id,user_id,payer_id,property_id,relationship_id,invoice_id,merchant,revision,method,terms)
 VALUES (${person(7)},'owner',${person(who)},gen_random_uuid(),gen_random_uuid(),gen_random_uuid(),'x',1,'card','{}');
 INSERT INTO mandate_notice (mandate_id,due_on,amount,state) VALUES (${person(7)},now(),1,'accepted')`);

async function upgraded(from: string | null, history: string) {
	const name = `outbound_upgrade_${uid().replaceAll("-", "")}`;
	await admin.query(`CREATE DATABASE "${name}" TEMPLATE "${template}"`);
	const pool = connect(name);
	try {
		if (from) await migrate(drizzle(pool), { migrationsFolder: from });
		if (history) await pool.query(history);
		await migrate(drizzle(pool), { migrationsFolder: "drizzle" });
		const { rows } = await pool.query("SELECT * FROM mail_restriction");
		expect(rows).toHaveLength(1);
		return rows[0];
	} finally {
		await pool.end();
		await admin.query(`DROP DATABASE IF EXISTS "${name}"`);
	}
}

const verified = `UPDATE "user" SET email_verified=true WHERE id='owner'`;
it.each([
	["nothing was sent", "", true],
	[
		"only administrators got mail",
		message("admin@example.test", "'ADMIN@example.test'", "sent") +
			notice(2, "sent", "Accepted by mail server") +
			invoices(6, 72, "admin@example.test") +
			receipt("Admin@Example.test") +
			autopay(2),
		true,
	],
	["somebody else confirmed an address", verified, true],
	["one owner got invoices for days", invoices(8, 72, "a@example.test"), true],
	["four owners got mail over days", invoices(4, 72), true],
	["six owners got mail within a day", invoices(6, 23), true],
	[
		"mail to most owners failed, was returned or nobody knows",
		invoices(4, 72) +
			message("x@example.test", "", "failed") +
			notice(1, "failed", "Returned by the recipient''s mail server") +
			billed("y@example.test", "uncertain"),
		true,
	],
	["five owners got mail over days", invoices(5, 72), false],
	[
		"every kind of mail reached another owner over days",
		billed("a@example.test", "accepted", 48) +
			message("admin@example.test", "'b@example.test'", "sent") +
			notice(1, "sent", "Accepted") +
			receipt("c@example.test") +
			`UPDATE person SET email='d@example.test' WHERE id=${person(2)};` +
			autopay(2),
		false,
	],
])("decides after an upgrade where %s", async (_, history, limited) => {
	expect(await upgraded(null, history)).toMatchObject({
		limited,
		addresses: [],
		domains: [],
		office_holders: false,
		confirmed_at: null,
	});
});

const open = "UPDATE mail_restriction SET limited=false;";
const saved = (limited: boolean) =>
	`UPDATE mail_restriction SET limited=${limited},addresses='{kept@example.test}',revision=1,changed_by='admin',changed_at=now()-interval '3 days';`;
it.each([
	["open without enough mail is limited", open + verified, true, false],
	["open with enough mail stays open", open + invoices(5, 72), false, false],
	["limited stays limited whatever was sent", invoices(9, 99), true, false],
	["opened by an administrator stays open", saved(false), false, true],
	[
		"limited by an administrator stays limited",
		saved(true) + invoices(9, 99),
		true,
		true,
	],
])(
	"re-evaluates the restriction once: %s",
	async (_, history, limited, decided) => {
		const row = await upgraded(installed, history);
		expect(row.limited).toBe(limited);
		expect(row.confirmed_by).toBe(decided ? "admin" : null);
		expect(row.confirmed_at).toEqual(decided ? row.changed_at : null);
		expect(row.addresses).toEqual(decided ? ["kept@example.test"] : []);
		expect(row.revision).toBe(decided ? 1 : 0);
	},
);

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
