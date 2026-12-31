import { randomUUID } from "node:crypto";
import { mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import * as schema from "#/db/schema";
import { env } from "#/env";
import { createPrivateFiles } from "#/lib/private-files.server";
import { createDocuments, type DocumentActor } from "./documents.server";

const name = `documents_${randomUUID().replaceAll("-", "")}`;
const admin = new pg.Pool({ connectionString: env.DATABASE_URL });
const url = new URL(env.DATABASE_URL);
url.pathname = `/${name}`;
const pool = new pg.Pool({ connectionString: url.toString() });
const database = drizzle(pool, { schema });
const actor = () => ({ userId: randomUUID(), sessionId: randomUUID() });
const owner = actor();
const other = actor();
let directory: string;
let library: ReturnType<typeof createDocuments>;

function upload(data: string | Uint8Array<ArrayBuffer>, documentId?: string) {
	return new Request("https://example.test/api/documents", {
		method: "POST",
		body: data,
		headers: {
			"Content-Type": "text/html",
			"X-File-Name": "minutes.html",
			...(documentId ? { "X-Document-Id": documentId } : {}),
		},
	});
}
function download(id: string) {
	return new Request(`https://example.test/api/documents?version=${id}`);
}
async function save(who: DocumentActor, data: string, documentId?: string) {
	const response = await library.handle(who, upload(data, documentId));
	expect(response.status).toBe(201);
	return (await response.json()) as {
		documentId: string;
		versionId: string;
		version: number;
	};
}

describe("private document access", () => {
	beforeAll(async () => {
		directory = await mkdtemp(join(tmpdir(), "document-test-"));
		await admin.query(`CREATE DATABASE "${name}"`);
		await migrate(database, { migrationsFolder: "drizzle" });
		library = createDocuments(
			database,
			createPrivateFiles(["documents"], directory),
		);
		for (const { userId, sessionId } of [owner, other]) {
			await database.insert(schema.user).values({
				id: userId,
				name: "Test",
				email: `${userId}@example.test`,
				emailVerified: true,
				twoFactorEnabled: true,
			});
			await database.insert(schema.session).values({
				id: sessionId,
				userId,
				token: randomUUID(),
				expiresAt: new Date(Date.now() + 300000),
				factorVerified: true,
			});
		}
	});
	afterAll(async () => {
		await pool.end();
		await admin.query(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`);
		await admin.end();
		await rm(directory, { recursive: true, force: true });
	});
	it("checks every version and hides filenames and keys when rights change", async () => {
		const { documentId, versionId } = await save(owner, "original");
		expect((await library.list(other, { page: 0, documentId })).rows).toEqual(
			[],
		);
		const blocked = await library.handle(other, download(versionId));
		expect(blocked.status).toBe(404);
		expect(blocked.headers.has("Content-Disposition")).toBe(false);
		expect(await blocked.text()).toBe("");
		expect(
			(await library.handle(other, upload("overwrite", documentId))).status,
		).toBe(404);
		const updates = await Promise.all([
			save(owner, "next", documentId),
			save(owner, "latest", documentId),
		]);
		expect(updates.map((item) => item.version).sort()).toEqual([2, 3]);
		const { rows } = await library.list(owner, { page: 0, documentId });
		expect(rows.map((row) => row.version)).toEqual([3, 2, 1]);
		expect(rows[0]).not.toHaveProperty("storageKey");
		const first = await library.handle(owner, download(versionId));
		expect(await first.text()).toBe("original");
		expect(first.headers.get("Content-Type")).toBe("application/octet-stream");
		expect(first.headers.get("Content-Disposition")).toContain("attachment");
		expect(first.headers.get("Cache-Control")).toBe("private, no-store");
		await database
			.insert(schema.documentAccess)
			.values({ userId: other.userId, documentId });
		expect((await library.handle(other, download(versionId))).status).toBe(200);
		expect(
			(await library.handle(other, upload("read-only", documentId))).status,
		).toBe(404);
		await database
			.delete(schema.documentAccess)
			.where(eq(schema.documentAccess.userId, other.userId));
		expect((await library.handle(other, download(versionId))).status).toBe(404);
		const [record] = await database
			.select()
			.from(schema.documentVersions)
			.where(eq(schema.documentVersions.id, versionId));
		await writeFile(join(directory, record.storageKey), "tampered");
		expect((await library.handle(owner, download(versionId))).status).toBe(503);
	});
	it("closes the publication race if a writer loses permission during a write", async () => {
		const { documentId } = await save(owner, "stable");
		const before = await readdir(directory);
		const storage = createPrivateFiles(["documents"], directory);
		const interrupted = createDocuments(database, {
			...storage,
			async putObject(...args) {
				await storage.putObject(...args);
				await database
					.update(schema.documentAccess)
					.set({ canAppend: false })
					.where(eq(schema.documentAccess.documentId, documentId));
			},
		});
		expect(
			(await interrupted.handle(owner, upload("blocked", documentId))).status,
		).toBe(404);
		expect(await readdir(directory)).toEqual(before);
		expect(
			(await library.list(owner, { page: 0, documentId })).rows,
		).toHaveLength(1);
	});
	it("rejects oversize input and unverified sessions before publishing", async () => {
		const tooLarge = upload(new Uint8Array(16 * 1024 * 1024 + 1));
		tooLarge.headers.delete("Content-Length");
		expect((await library.handle(owner, tooLarge)).status).toBe(413);
		await database
			.update(schema.session)
			.set({ factorVerified: false })
			.where(eq(schema.session.id, other.sessionId));
		expect((await library.handle(other, upload("blocked"))).status).toBe(404);
	});
});
