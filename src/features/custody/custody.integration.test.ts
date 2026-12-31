import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { unzipSync } from "fflate";
import pg from "pg";
import { expect, it } from "vitest";
import * as schema from "#/db/schema";
import { env } from "#/env";
import { createPrivateFiles } from "#/lib/private-files.server";
import { hash } from "../migration/files.server";
import { changeCustody, custody, download } from "./custody.server";
import type { Change } from "./model";

it("checks version and mailbox access on every delivery and holds packages until an adopted term expires", async () => {
	const name = `preview_${randomUUID().replaceAll("-", "")}`;
	const admin = new pg.Pool({ connectionString: env.DATABASE_URL });
	const url = new URL(env.DATABASE_URL);
	url.pathname = `/${name}`;
	const pool = new pg.Pool({ connectionString: url.toString() });
	const db = drizzle(pool, { schema });
	const root = await mkdtemp(join(tmpdir(), "preview-"));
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
		const [box, other] = await db
			.insert(schema.mailboxes)
			.values(
				["one", "two"].map((title) => ({
					title,
					address: `${title}@example.test`,
					kind: "general",
				})),
			)
			.returning();
		await db.insert(schema.accessGrants).values(
			[
				"custody.manage",
				"custody.export",
				"documents.export",
				"mailbox.export",
				"mailbox.view",
			].map((action) => ({
				role: "administrator",
				action,
				userId: a.userId,
				mailboxId: action.startsWith("mailbox.") ? box.id : null,
			})),
		);
		for (const mailbox of [box, other]) {
			const [thread] = await db
				.insert(schema.mailThreads)
				.values({ mailboxId: mailbox.id, subject: "Sample" })
				.returning();
			await db.insert(schema.mailMessages).values({
				mailboxId: mailbox.id,
				threadId: thread.id,
				status: "received",
				subject: mailbox.title,
				sender: "test",
				headerId: "a",
				body: mailbox.title,
			});
		}
		const files = createPrivateFiles(["documents"], root);
		const doc = randomUUID();
		await db
			.insert(schema.documents)
			.values({ id: doc, createdBy: a.userId, currentVersion: 2 });
		const selected = randomUUID();
		for (const version of [1, 2]) {
			const id = version === 2 ? selected : randomUUID();
			const content = Buffer.from(`version-${version}`);
			const storageKey = files.createKey("documents");
			await files.putObject(storageKey, content);
			await db.insert(schema.documentVersions).values({
				id,
				documentId: doc,
				version,
				createdBy: a.userId,
				storageKey,
				name: "record.txt",
				contentType: "text/plain",
				byteCount: content.length,
				sha256: hash(content),
			});
		}
		await db.insert(schema.documentReleases).values({
			versionId: selected,
			audience: "individual",
			recipientId: a.userId,
			approvedBy: a.userId,
			publishedAt: new Date(),
			publishedBy: a.userId,
		});
		const action = (input: Change) => changeCustody(db, a, input, root);
		const prepare = {
			kind: "prepare",
			from: "2001-01-01",
			through: "2099-12-31",
		} as const;
		await expect(action({ ...prepare, scope: "finance" })).rejects.toThrow();
		await expect(
			action({ ...prepare, scope: "mail", mailboxId: other.id }),
		).rejects.toThrow();
		const mailId = await action({
			...prepare,
			scope: "mail",
			mailboxId: box.id,
		});
		const zip = async (id: string) =>
			unzipSync(
				new Uint8Array(await (await download(db, a, id, root)).arrayBuffer()),
			);
		const mail = await zip(mailId);
		expect(
			JSON.parse(Buffer.from(mail["messages.json"]).toString()).map(
				(m: { mailboxId: string }) => m.mailboxId,
			),
		).toEqual([box.id]);
		const id = await action({ ...prepare, scope: "documents" });
		const pack = await zip(id);
		expect(Object.keys(pack).sort()).toEqual([
			`files/${selected}`,
			"manifest.json",
			"versions.json",
		]);
		expect(Buffer.from(pack[`files/${selected}`]).toString()).toBe("version-2");
		const manifest = JSON.parse(Buffer.from(pack["manifest.json"]).toString());
		for (const row of manifest.members)
			expect(hash(Buffer.from(pack[row.path]))).toBe(row.sha256);
		const info = await custody(db, a);
		expect(info.list.filter((p) => p.downloadable)).toHaveLength(2);
		await db
			.update(schema.documentReleases)
			.set({ withdrawnAt: new Date(), withdrawnBy: a.userId });
		await expect(zip(id)).rejects.toThrow();
		await db
			.update(schema.accessGrants)
			.set({ revokedAt: new Date() })
			.where(eq(schema.accessGrants.action, "mailbox.view"));
		await expect(zip(mailId)).rejects.toThrow();
		const digest = info.list.find((r) => r.id === id)?.digest ?? "";
		const dispose = { kind: "dispose", id, digest, reason: "Review" } as const;
		await db.update(schema.custodyPackages).set({ createdAt: new Date(0) });
		await expect(action(dispose)).rejects.toThrow("retention");
		const hold = await action({
			kind: "hold",
			scope: "documents",
			reason: "Preserve",
		});
		await action({
			kind: "adopt",
			scope: "documents",
			reason: "Adopted",
			days: 1,
		});
		await expect(action(dispose)).rejects.toThrow("hold");
		await action({ kind: "release", id: hold, reason: "Completed" });
		await action(dispose);
		const [saved] = await db
			.select()
			.from(schema.custodyPackages)
			.where(eq(schema.custodyPackages.id, id));
		expect(saved.storageKey).toBeNull();
		expect(saved.disposedBy).toBe(a.userId);
		const [office] = await db
			.insert(schema.offices)
			.values({ kind: "officer", title: "Records" })
			.returning();
		const officeId = office.id;
		const past = { ...a, officeId },
			successor = { officeId, userId: randomUUID(), sessionId: randomUUID() };
		await db.insert(schema.user).values({
			id: successor.userId,
			name: "New holder",
			email: `${successor.userId}@example.test`,
			emailVerified: true,
			twoFactorEnabled: true,
		});
		const endsAt = new Date(Date.now() + 60000);
		await db.insert(schema.session).values({
			id: successor.sessionId,
			userId: successor.userId,
			token: randomUUID(),
			expiresAt: endsAt,
			factorVerified: true,
		});
		await db
			.insert(schema.sessionOffice)
			.values(
				[past, successor].map(({ sessionId }) => ({ sessionId, officeId })),
			);
		await db.insert(schema.accessGrants).values(
			["custody.export", "mailbox.export", "mailbox.view"].map((action) => ({
				officeId,
				role: "officer",
				action,
				mailboxId: action.startsWith("mailbox.") ? box.id : null,
			})),
		);
		await db
			.insert(schema.officeTerms)
			.values({ officeId, userId: past.userId, endsAt });
		const record = await changeCustody(
			db,
			past,
			{ ...prepare, scope: "mail", mailboxId: box.id },
			root,
		);
		await db.update(schema.officeTerms).set({ revokedAt: new Date() });
		await db
			.insert(schema.officeTerms)
			.values({ officeId, userId: successor.userId, endsAt });
		await expect(download(db, past, record, root)).rejects.toThrow();
		const retained = await download(db, successor, record, root);
		const historical = JSON.parse(
			Buffer.from(
				unzipSync(new Uint8Array(await retained.arrayBuffer()))[
					"manifest.json"
				],
			).toString(),
		);
		expect(historical.actorId).toBe(past.userId);
		expect(historical.officeId).toBe(officeId);

		expect(await db.select().from(schema.documentVersions)).toHaveLength(2);
	} finally {
		await pool.end();
		try {
			await admin.query(`drop database if exists "${name}"`);
		} finally {
			await admin.end();
			await rm(root, { recursive: true, force: true });
		}
	}
}, 30000);
