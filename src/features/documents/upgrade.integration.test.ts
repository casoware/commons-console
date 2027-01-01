import { randomUUID } from "node:crypto";
import { cp, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import pg from "pg";
import { afterAll, beforeAll, expect, it } from "vitest";
import * as s from "#/db/schema";
import { env } from "#/env";
import type { Actor } from "../access/access-sql.server";
import { attach } from "./evidence.fixture";
import {
	listKeepers,
	openEvidence,
	reassign,
	visibleVersion,
} from "./publications.server";

const name = `document_upgrade_${randomUUID().replaceAll("-", "")}`;
const admin = new pg.Pool({ connectionString: env.DATABASE_URL });
const url = new URL(env.DATABASE_URL);
url.pathname = `/${name}`;
// Compiling the plans would take longer than running them on so few rows.
const pool = new pg.Pool({
	connectionString: url.href,
	options: "-c jit=off",
});
const db = drizzle(pool, { schema: s });
let folder: string;
beforeAll(async () => {
	await admin.query(`CREATE DATABASE "${name}"`);
	folder = await mkdtemp(join(tmpdir(), "document-upgrade-"));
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

it("opens no earlier file for anyone new, and lets an administrator hand it over", async () => {
	await cp("drizzle", folder, { recursive: true });
	const path = join(folder, "meta/_journal.json");
	const journal = JSON.parse(await readFile(path, "utf8"));
	const target = journal.entries.findIndex((e: { tag: string }) =>
		e.tag.endsWith("_document_custody"),
	);
	expect(target).toBeGreaterThan(0);
	journal.entries = journal.entries.slice(0, target);
	await writeFile(path, JSON.stringify(journal));
	await migrate(drizzle(pool), { migrationsFolder: folder });

	const people = [
		"secretary",
		"treasurer",
		"both",
		"deputy",
		"former",
		"chair",
		"designer",
		"director",
		"resident",
		"administrator",
		"successor",
		"registrar",
		"custodian",
		"bookkeeper",
	];
	const sessions = new Map<string, string>();
	for (const id of people) {
		const sessionId = randomUUID();
		sessions.set(id, sessionId);
		await pool.query(
			`insert into "user"(id,name,email,email_verified,two_factor_enabled) values ($1,$1,$1||'@example.test',true,true)`,
			[id],
		);
		await pool.query(
			`insert into session(id,user_id,token,expires_at,factor_verified,created_at,updated_at) values ($1,$2,$1,now()+interval '1 hour',true,now(),now())`,
			[sessionId, id],
		);
	}
	const offices: Record<string, string> = {};
	for (const [title, kind, ...actions] of [
		["Secretary", "officer", "view", "correct", "publish"],
		["Treasurer", "officer", "view", "publish"],
		["Registrar", "officer", "correct"],
		["Archive", "officer", "correct"],
		["Garden", "committee", "view"],
		["Design", "committee", "view"],
	]) {
		const { rows } = await pool.query(
			"insert into office(title,kind) values ($1,$2) returning id",
			[title, kind],
		);
		offices[title] = rows[0].id;
		for (const action of actions)
			await pool.query(
				"insert into access_grant(role,action,office_id,starts_at) values ($1,$2,$3,now()-interval '1 year')",
				[kind, `documents.${action}`, rows[0].id],
			);
	}
	for (const [userId, role, action] of [
		["director", "board", "documents.view"],
		["director", "board", "documents.publish"],
		["administrator", "administrator", "access.manage"],
		["custodian", "administrator", "account.recover"],
		["administrator", "administrator", "account.recover"],
		["director", "board", "accounting.view"],
		["bookkeeper", "board", "accounting.view"],
	])
		await pool.query(
			"insert into access_grant(role,action,user_id,starts_at) values ($1,$2,$3,now()-interval '1 year')",
			[role, action, userId],
		);
	const term = async (office: string, user: string, from: number, to: number) =>
		(
			await pool.query(
				"insert into office_term(office_id,user_id,starts_at,ends_at) values ($1,$2,now()+$3*interval '1 day',now()+$4*interval '1 day') returning id",
				[offices[office], user, from, to],
			)
		).rows[0].id;
	await term("Secretary", "former", -100, -50);
	const running = await term("Secretary", "secretary", -50, 50);
	await term("Treasurer", "treasurer", -100, 50);
	await term("Secretary", "both", -100, 50);
	await term("Treasurer", "both", -100, 50);
	await term("Registrar", "registrar", -100, 50);
	await term("Archive", "successor", -100, -50);
	await term("Garden", "chair", -100, 50);
	await term("Design", "designer", -100, 50);
	await pool.query(
		`insert into delegation(user_id,term_id,grant_id,starts_at,ends_at)
 select 'deputy',$1,id,now()-interval '20 days',now()+interval '20 days' from access_grant where office_id=$2 and action='documents.publish'`,
		[running, offices.Secretary],
	);

	const files = new Map<string, string>();
	const save = async (file: string, by: string, days: number) => {
		const [id, version] = [randomUUID(), randomUUID()];
		files.set(file, version);
		await pool.query(
			"insert into document(id,created_by,created_at,current_version) values ($1,$2,now()-$3*interval '1 day',1)",
			[id, by, days],
		);
		await pool.query(
			"insert into document_access(document_id,user_id,can_append) values ($1,$2,true)",
			[id, by],
		);
		await pool.query(
			`insert into document_version(id,document_id,version,created_by,storage_key,name,content_type,byte_count,sha256)
 values ($1,$2,1,$3,$4,$5,'text/plain',1,'x')`,
			[version, id, by, randomUUID(), file],
		);
	};
	const releaseTo = (file: string, audience: string, by: string) =>
		pool.query(
			"insert into document_release(version_id,audience,approved_by,published_at,published_by) values ($1,$2,$3,now(),$3)",
			[files.get(file), audience, by],
		);
	await save("current", "secretary", 10);
	await save("predecessor", "former", 60);
	await save("after-term", "former", 5);
	await save("finance", "treasurer", 10);
	await save("two-offices", "both", 10);
	await save("delegated", "deputy", 10);
	await save("committee-own", "chair", 10);
	await save("board-own", "director", 10);
	await save("personal", "resident", 10);
	await save("committees", "secretary", 10);
	await releaseTo("committees", "committee", "secretary");
	await save("officers", "secretary", 10);
	await releaseTo("officers", "officer", "secretary");

	await save("register", "registrar", 10);
	await save("archive", "successor", 60);
	await save("identity", "custodian", 10);
	await releaseTo("identity", "committee", "custodian");
	await attach(pool, "recovery", files.get("identity") ?? "", "custodian", {
		targetId: "resident",
	});
	await save("receipt", "director", 10);
	await attach(pool, "journal", files.get("receipt") ?? "", "director");
	await save("letter", "resident", 10);
	await attach(pool, "property", files.get("letter") ?? "", "resident");
	// A released document stays in the library, whatever refers to it.
	await save("bylaws", "director", 10);
	await releaseTo("bylaws", "committee", "director");
	await attach(pool, "invoice", files.get("bylaws") ?? "", "director");

	// The earlier rule: an access row, or a release to the kind of office held.
	const reach = async (names: Promise<Map<string, Set<string>>>) =>
		Object.fromEntries(
			[...(await names)].map(([file, users]) => [file, [...users].sort()]),
		);
	const earlier = async () => {
		const { rows } = await pool.query(`
 select v.name, u.id from document_version v cross join "user" u where
 exists(select 1 from document_access a where a.document_id=v.document_id and a.user_id=u.id)
 or exists(select 1 from document_release l join office o on o.kind=l.audience join office_term t on t.office_id=o.id
 join access_grant g on g.office_id=o.id and g.action='documents.view'
 where l.version_id=v.id and l.published_at is not null and l.withdrawn_at is null
 and t.user_id=u.id and t.starts_at<=now() and t.ends_at>now() and t.revoked_at is null)`);
		const all = new Map([...files.keys()].map((f) => [f, new Set<string>()]));
		for (const row of rows) all.get(row.name)?.add(row.id);
		return all;
	};
	const before = await reach(earlier());

	await migrate(drizzle(pool), { migrationsFolder: "drizzle" });
	const as = async (userId: string, office?: string): Promise<Actor> => {
		const sessionId = sessions.get(userId) ?? "";
		await db
			.delete(s.sessionOffice)
			.where(eq(s.sessionOffice.sessionId, sessionId));
		if (!office) return { userId, sessionId };
		const officeId = offices[office];
		await db.insert(s.sessionOffice).values({ sessionId, officeId });
		return { userId, sessionId, officeId };
	};
	const seen = async (actor: Actor | null) =>
		(
			await db
				.select({ name: s.documentVersions.name })
				.from(s.documentVersions)
				.where(visibleVersion(actor))
		).map((row) => row.name);
	// Every account, as itself and in every office it could try to act in.
	const now = async () => {
		const all = new Map([...files.keys()].map((f) => [f, new Set<string>()]));
		for (const id of people)
			for (const office of [undefined, ...Object.keys(offices)])
				for (const file of await seen(await as(id, office)))
					all.get(file)?.add(id);
		return all;
	};
	const after = await reach(now());
	for (const file of files.keys())
		expect(
			after[file].filter((id) => !before[file].includes(id)),
			file,
		).toEqual([]);
	expect(await seen(null)).toEqual([]);
	expect(after).toEqual({
		current: ["secretary"],
		// Its author has left the office, and somebody else holds it.
		predecessor: [],
		"after-term": ["former"],
		finance: ["treasurer"],
		"two-offices": ["both"],
		delegated: ["deputy"],
		"committee-own": ["chair"],
		"board-own": ["director"],
		personal: ["resident"],
		committees: ["chair", "designer", "secretary"],
		officers: ["both", "secretary", "treasurer"],
		register: ["registrar"],
		// The office is vacant. Its next holder gets the file.
		archive: [],
		// The release no longer opens recovery evidence.
		identity: ["custodian"],
		receipt: ["director"],
		// Its author has no right to see the property record.
		letter: [],
		bylaws: ["chair", "designer", "director"],
	});
	const state = await pool.query(
		"select v.name, d.held, d.evidence, o.title from document d join document_version v on v.document_id=d.id left join office o on o.id=d.office_id",
	);
	const marked = (test: (row: (typeof state.rows)[number]) => unknown) =>
		state.rows
			.filter(test)
			.map((row) => row.name)
			.sort();
	expect(marked((row) => !row.held)).toEqual(["archive", "register"]);
	expect(marked((row) => row.evidence)).toEqual([
		"identity",
		"letter",
		"receipt",
	]);
	expect(marked((row) => row.title === "Secretary")).toEqual([
		"committees",
		"current",
		"delegated",
		"officers",
		"predecessor",
	]);
	const releases = await db.select().from(s.documentReleases);
	expect(releases.every((r) => r.audienceOfficeId === null)).toBe(true);

	await pool.query(
		"insert into office_term(office_id,user_id,ends_at) values ($1,'successor',now()+interval '1 day')",
		[offices.Archive],
	);
	expect(await seen(await as("successor", "Archive"))).toEqual(["archive"]);

	// Nothing is orphaned. An administrator reaches every held document, by name
	// only, and evidence by kind.
	const administrator = await as("administrator");
	const waiting = await listKeepers(db, administrator, {
		page: 0,
		office: "held",
	});
	expect(waiting.rows.map((row) => row.name).sort()).toEqual(
		marked((row) => row.held && !row.evidence),
	);
	expect(waiting.evidence).toEqual([
		{ kind: "journal", count: 1 },
		{ kind: "property", count: 1 },
		{ kind: "recovery", count: 1 },
	]);
	expect(JSON.stringify(waiting)).not.toMatch(/identity|letter|receipt/);
	const predecessor = waiting.rows.filter((row) => row.name === "predecessor");
	expect(predecessor[0]).toMatchObject({
		author: "former",
		office: "Secretary",
	});
	await reassign(db, administrator, {
		documentIds: predecessor.map((row) => row.documentId),
		officeId: offices.Secretary,
	});
	expect(await seen(await as("secretary", "Secretary"))).toContain(
		"predecessor",
	);
	await expect(
		openEvidence(db, await as("bookkeeper"), { kind: "journal" }),
	).rejects.toThrow("Only an administrator");
	expect(await seen(await as("bookkeeper"))).toEqual([]);
	expect(
		await openEvidence(db, await as("administrator"), { kind: "journal" }),
	).toBe(1);
	expect(await seen(await as("bookkeeper"))).toEqual(["receipt"]);
	expect(await seen(await as("administrator"))).toEqual([]);
	await openEvidence(db, await as("administrator"), { kind: "recovery" });
	expect(await seen(await as("administrator"))).toEqual(["identity"]);
	expect(await seen(await as("secretary", "Secretary"))).not.toContain(
		"identity",
	);
}, 30000);
