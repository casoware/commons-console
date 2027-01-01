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
import { listKeepers, reassign, visibleVersion } from "./publications.server";

const name = `document_upgrade_${randomUUID().replaceAll("-", "")}`;
const admin = new pg.Pool({ connectionString: env.DATABASE_URL });
const url = new URL(env.DATABASE_URL);
url.pathname = `/${name}`;
const pool = new pg.Pool({ connectionString: url.href });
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

it("keeps every earlier document reachable and no more visible", async () => {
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

	await migrate(drizzle(pool), { migrationsFolder: "drizzle" });
	const kept = await pool.query(
		"select v.name, o.title from document d join document_version v on v.document_id=d.id left join office o on o.id=d.office_id",
	);
	expect(
		Object.fromEntries(kept.rows.map((row) => [row.name, row.title])),
	).toEqual({
		current: "Secretary",
		predecessor: "Secretary",
		"after-term": null,
		finance: "Treasurer",
		"two-offices": null,
		delegated: "Secretary",
		"committee-own": null,
		"board-own": null,
		personal: null,
		committees: "Secretary",
		officers: "Secretary",
	});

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
		)
			.map((row) => row.name)
			.sort();
	const common = [
		"after-term",
		"board-own",
		"committee-own",
		"personal",
		"two-offices",
	];
	const secretary = await as("secretary", "Secretary");
	expect(await seen(secretary)).toEqual(
		[
			...common,
			"committees",
			"current",
			"delegated",
			"officers",
			"predecessor",
		].sort(),
	);
	const treasurer = await as("treasurer", "Treasurer");
	expect(await seen(treasurer)).toEqual(
		[...common, "finance", "officers"].sort(),
	);
	expect(await seen(await as("director"))).toEqual(common);
	// Releases keep their reach: all committees, and nobody new.
	expect(await seen(await as("chair", "Garden"))).toEqual(["committees"]);
	expect(await seen(await as("designer", "Design"))).toEqual(["committees"]);
	// Accounts without a right to manage documents see no private file.
	for (const id of ["resident", "former", "secretary", "administrator"])
		expect(await seen(await as(id))).toEqual([]);
	expect(await seen(null)).toEqual([]);
	const releases = await db.select().from(s.documentReleases);
	expect(releases.map((r) => r.audienceOfficeId)).toEqual([null, null]);
	// Every document is either open to a current office or can be given to one.
	const reached = new Set([
		...(await seen(await as("secretary", "Secretary"))),
		...(await seen(treasurer)),
	]);
	expect(reached.size).toBe(files.size);

	// A seat that is empty at the upgrade keeps its files for the next holder.
	await db
		.update(s.officeTerms)
		.set({ revokedAt: new Date() })
		.where(eq(s.officeTerms.officeId, offices.Treasurer));
	const administrator = await as("administrator");
	const waiting = await listKeepers(db, administrator, {
		page: 0,
		office: "unattended",
	});
	expect(waiting.rows.map((row) => row.name)).toEqual(["finance"]);
	await reassign(db, administrator, {
		documentIds: waiting.rows.map((row) => row.documentId),
		officeId: offices.Secretary,
	});
	expect(await seen(await as("secretary", "Secretary"))).toContain("finance");
});
