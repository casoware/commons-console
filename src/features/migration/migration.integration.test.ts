import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { strToU8, zipSync } from "fflate";
import pg from "pg";
import { expect, it } from "vitest";
import * as schema from "#/db/schema";
import { env } from "#/env";
import { grids, sourceStore } from "./files.server";
import { type Edit, edit } from "./input";
import { loadMigration, updateMigration } from "./preview.server";

it("scopes immutable sources, rejects unresolved totals and never changes the roster during preview or replay", async () => {
	const name = `preview_${randomUUID().replaceAll("-", "")}`;
	const admin = new pg.Pool({ connectionString: env.DATABASE_URL });
	const url = new URL(env.DATABASE_URL);
	url.pathname = `/${name}`;
	const pool = new pg.Pool({ connectionString: url.toString() });
	const db = drizzle(pool, { schema });
	const root = await mkdtemp(join(tmpdir(), "preview-"));
	const files = sourceStore(root);
	try {
		await admin.query(`create database "${name}"`);
		await migrate(db, { migrationsFolder: "drizzle" });
		const a = { userId: randomUUID(), sessionId: randomUUID() };
		await db.insert(schema.user).values({
			id: a.userId,
			name: "Test",
			email: `${a.userId}@example.test`,
			emailVerified: true,
			twoFactorEnabled: true,
		});
		await db.insert(schema.session).values({
			id: a.sessionId,
			userId: a.userId,
			token: randomUUID(),
			expiresAt: new Date(Date.now() + 300000),
			factorVerified: true,
		});
		await db
			.insert(schema.association)
			.values({ administratorId: a.userId, acceptedAt: new Date() });
		const text =
			"Supplement\nOwner ID,Owner,Street address,Lot ID,Amount\nP1,First   Person,1 North Street,A,10.24\nP2,Second Person,1 North STREET,A,1.00\nP2,Second Person,1 North STREET,A,1.00\nP3,Third Person,1 North Street,B,(1.10)\n";
		const stage = (kind = "csv", body = text) =>
			files.stage(
				db,
				a,
				new Request(env.APP_BASE_URL, {
					method: "POST",
					headers: {
						"X-Label": "Register",
						"X-Kind": kind,
						"X-File-Name": "sample",
					},
					body,
				}),
			);
		await expect(stage()).rejects.toThrow();
		await db.insert(schema.accessGrants).values(
			["migration.manage", "properties.view"].map((action) => ({
				userId: a.userId,
				role: "administrator",
				action,
			})),
		);
		const source = await stage();
		expect(await stage()).toBe(source);
		expect(await (await files.download(db, a, source)).text()).toBe(text);
		const supporting = await stage("reference", "%PDF sample");
		expect(
			(await loadMigration(db, a, { source: supporting }, files)).sheets,
		).toEqual([]);
		const info = await loadMigration(db, a, { source }, files);
		expect(info.sheets[0].suggested.roster.header).toBe(1);
		expect(info.sheets[0].suggested.roster.mapping.person).toBe(0);
		const map: Edit = {
			kind: "map",
			id: source,
			layout: {
				sheet: 0,
				header: 1,
				end: 6,
				mapping: {
					person: 0,
					name: 1,
					street: 2,
					lot: 3,
					amount: 4,
					starts: { parts: [], join: " ", otherwise: "2023-01-01" },
				},
			},
		};
		const save = (change: Edit) =>
			updateMigration(db, a, edit.parse(change), files);
		const id = await save(map);
		const read = async () => {
			const result = (
				await loadMigration(db, a, { source, preview: id }, files)
			).review;
			if (!result) throw new Error();
			return result;
		};
		const original = await read();
		expect(original.rows[0].name).toBe("First Person");
		expect(original.rows[0].coOwner).toBe(true);
		expect(original.rows[1].issues).toContain("Repeated person on lot");
		expect(original.rows[3].issues).toContain("Address matches another lot");
		await expect(
			save({
				kind: "confirm",
				id,
				revision: 1,
				controls: original.controls,
				snapshot: original.snapshot,
			}),
		).rejects.toThrow();
		await save({
			kind: "decide",
			id,
			revision: 1,
			row: 5,
			decision: { kind: "skip", reason: "Repeated record" },
		});
		await save({
			kind: "decide",
			id,
			revision: 2,
			row: 6,
			decision: {
				kind: "include",
				reason: "Street verified",
				name: "Third Person",
				person: "P3",
				street: "2 North Street",
				lot: "B",
				match: null,
			},
		});
		const resolved = await read();
		expect(resolved.unresolved).toBe(0);
		expect(resolved.controls).toEqual({
			records: 4,
			people: 3,
			lots: 2,
			unowned: 0,
			skipped: 1,
			amount: "1014",
		});
		const confirm = {
			kind: "confirm" as const,
			id,
			revision: 3,
			controls: resolved.controls,
			snapshot: resolved.snapshot,
		};
		await expect(
			save({ ...confirm, controls: { ...confirm.controls, lots: 3 } }),
		).rejects.toThrow();
		await save(confirm);
		expect(await save(map)).toBe(id);
		expect((await read()).snapshot).toBe(resolved.snapshot);
		expect(await db.select().from(schema.rosterPreviews)).toHaveLength(1);
		expect(await db.select().from(schema.user)).toHaveLength(1);
		expect(await db.select().from(schema.properties)).toHaveLength(0);
		expect(await db.select().from(schema.journalEntries)).toHaveLength(0);
		await db
			.update(schema.accessGrants)
			.set({ revokedAt: new Date() })
			.where(eq(schema.accessGrants.action, "migration.manage"));
		await expect(files.download(db, a, source)).rejects.toThrow();
		await expect(read()).rejects.toThrow();
		const workbook = (cell: string) =>
			Buffer.from(
				zipSync({
					"xl/workbook.xml": strToU8(
						'<workbook xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="List" sheetId="1" r:id="rId1"/></sheets></workbook>',
					),
					"xl/_rels/workbook.xml.rels": strToU8(
						'<Relationships><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/></Relationships>',
					),
					"xl/worksheets/sheet1.xml": strToU8(
						`<worksheet><sheetData><row r="1"><c r="${cell}" t="inlineStr"><is><t>Lot</t></is></c></row></sheetData></worksheet>`,
					),
				}),
			);
		expect((await grids("xlsx", workbook("A1")))[0].data[0][0]).toBe("Lot");
		await expect(grids("xlsx", workbook("XFD999999"))).rejects.toThrow();
		await expect(
			grids(
				"xlsx",
				Buffer.from(zipSync({ large: new Uint8Array(17 * 1024 * 1024) })),
			),
		).rejects.toThrow();
	} finally {
		await pool.end();
		await admin.query(`drop database if exists "${name}"`);
		await admin.end();
		await rm(root, { recursive: true, force: true });
	}
}, 20000);
