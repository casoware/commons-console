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
import { recordDue } from "./expiry.server";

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

async function grant(
	action: string,
	role: string,
	userId?: string,
	propertyId?: string,
) {
	const [result] = await database
		.insert(schema.accessGrants)
		.values({ action, role, userId, propertyId })
		.returning({ id: schema.accessGrants.id });
	return result.id;
}
const revoke = (id: string, revokedAt: Date | null = new Date()) =>
	database
		.update(schema.accessGrants)
		.set({ revokedAt })
		.where(eq(schema.accessGrants.id, id));
let editor: string;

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
		editor = await grant("documents.correct", "board", owner.userId);
	});
	afterAll(async () => {
		try {
			await pool.end();
			await admin.query(`DROP DATABASE IF EXISTS "${name}"`);
		} finally {
			await admin.end();
			await rm(directory, { recursive: true, force: true });
		}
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
		const publisher = await grant("documents.publish", "board", other.userId);
		expect((await library.handle(other, download(versionId))).status).toBe(200);
		expect(
			(await library.handle(other, upload("read-only", documentId))).status,
		).toBe(404);
		await revoke(publisher);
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
				await revoke(editor);
			},
		});
		expect(
			(await interrupted.handle(owner, upload("blocked", documentId))).status,
		).toBe(404);
		expect(
			(await interrupted.handle(owner, upload("blocked as new"))).status,
		).toBe(403);
		expect(await readdir(directory)).toEqual(before);
		await revoke(editor, null);
		expect(
			(await library.list(owner, { page: 0, documentId })).rows,
		).toHaveLength(1);
	});
	it("requires approval and publication for each version and audience", async () => {
		await grant("documents.publish", "board", owner.userId);
		await grant("documents.export", "board", other.userId);
		const request = upload("sample");
		request.headers.set("X-File-Name", "annual%20minutes.txt");
		request.headers.set(
			"X-File-Details",
			encodeURIComponent(
				JSON.stringify({
					category: "minutes",
					folder: "Meetings",
					effectiveOn: "2000-01-01",
					expiresOn: "2099-01-01",
					remindOn: "2001-01-01",
				}),
			),
		);
		const response = await library.handle(owner, request);
		expect(response.status).toBe(201);
		const { documentId, versionId } = (await response.json()) as {
			documentId: string;
			versionId: string;
		};
		const search = { page: 0, query: "minutes" };
		const approve = (audience: string, email = "") =>
			library.release(owner, { action: "approve", versionId, audience, email });
		const publish = (releaseId: string) =>
			library.release(owner, { action: "publish", releaseId, versionId });
		const withdraw = (releaseId: string) =>
			library.release(owner, { action: "withdraw", releaseId, versionId });
		expect((await library.list(other, search, true)).total).toBe(0);
		const board = await approve("board");
		await grant("documents.view", "board", other.userId);
		expect((await library.handle(other, download(versionId))).status).toBe(404);
		await publish(board);
		expect((await library.list(other, search, true)).total).toBe(1);
		expect((await library.handle(other, download(versionId))).status).toBe(200);
		expect((await library.handle(null, download(versionId))).status).toBe(401);
		await save(owner, "private revision", documentId);
		const exposed = await library.list(other, { page: 0, documentId });
		expect(exposed.total).toBe(1);
		expect(exposed.rows[0].versionId).toBe(versionId);
		expect(exposed.rows[0].history[0].approver).toBeNull();
		await withdraw(board);
		expect((await library.list(other, search, true)).total).toBe(0);
		expect((await library.handle(other, download(versionId))).status).toBe(404);
		const publicRelease = await approve("public");
		await publish(publicRelease);
		expect((await library.list(null, search)).total).toBe(0);
		await grant("site.view", "visitor");
		expect((await library.list(null, search)).total).toBe(1);
		expect((await library.handle(null, download(versionId))).status).toBe(200);
		await withdraw(publicRelease);
		expect((await library.list(null, search)).total).toBe(0);
		const recipient = await approve(
			"individual",
			`${other.userId}@example.test`,
		);
		await publish(recipient);
		expect((await library.handle(other, download(versionId))).status).toBe(200);
		await withdraw(recipient);
		const member = await approve("member");
		await publish(member);
		const createdBy = owner.userId;
		const [propertyId, personId, relationshipId] = [
			randomUUID(),
			randomUUID(),
			randomUUID(),
		];
		await database.insert(schema.properties).values({
			id: propertyId,
			streetAddress: "Sample",
			lotId: "Test",
			status: "active",
			createdBy,
		});
		await database
			.insert(schema.people)
			.values({ id: personId, name: "Sample", kind: "individual", createdBy });
		await database.insert(schema.propertyRelationships).values({
			id: relationshipId,
			propertyId,
			personId,
			startsOn: "2000-01-01",
			role: "owner",
			residence: "resident",
			createdBy,
		});
		const grantId = await grant("home.view", "owner", other.userId, propertyId);
		await database.insert(schema.invitations).values({
			relationshipId,
			grantId,
			createdBy,
			email: `${other.userId}@example.test`,
			userId: other.userId,
			claimedAt: new Date(),
			approvedAt: new Date(),
			approvedBy: createdBy,
			expiresOn: "2099-01-01",
		});
		expect((await library.handle(other, download(versionId))).status).toBe(404);
		await grant("documents.view", "owner", other.userId, propertyId);
		expect((await library.handle(other, download(versionId))).status).toBe(200);
		await revoke(grantId);
		expect((await library.list(other, search)).total).toBe(0);
		expect((await recordDue(database)).recorded).toBe(1);
		expect((await recordDue(database)).recorded).toBe(0);
		expect((await library.list(other, { page: 0, due: true })).total).toBe(0);
		expect((await library.list(owner, { page: 0, due: true })).total).toBe(1);
		expect(
			(await library.list(owner, { page: 0, documentId })).rows.find(
				(row) => row.versionId === versionId,
			)?.history,
		).toHaveLength(4);
	});
	it("rejects oversize input and unverified sessions before publishing", async () => {
		const tooLarge = upload(new Uint8Array(16 * 1024 * 1024 + 1));
		tooLarge.headers.delete("Content-Length");
		expect((await library.handle(owner, tooLarge)).status).toBe(413);
		await database
			.update(schema.session)
			.set({ factorVerified: false })
			.where(eq(schema.session.id, other.sessionId));
		expect((await library.handle(other, upload("blocked"))).status).toBe(403);
	});
});
