import { randomUUID } from "node:crypto";
import { mkdtemp, readdir, rm } from "node:fs/promises";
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
import { createIntake } from "../forms/intake.server";
import type { Field } from "./input";
import { published, update, workspace } from "./site.server";

const name = `site_${randomUUID().replaceAll("-", "")}`;
const admin = new pg.Pool({ connectionString: env.DATABASE_URL });
const url = new URL(env.DATABASE_URL);
url.pathname = `/${name}`;
const pool = new pg.Pool({ connectionString: url.toString() });
const db = drizzle(pool, { schema });
const actor = () => ({ userId: randomUUID(), sessionId: randomUUID() });
const board = actor(),
	member = actor();
const base = {
	section: "news",
	title: "First",
	body: "Public **notice**",
	startsAt: "",
	endsAt: "",
	email: "",
	audience: "public",
	fields: [],
};
function draft(
	content: typeof base | Record<string, unknown>,
	previous?: string,
) {
	return update(db, board, content.section === "form", {
		action: "save",
		previous,
		content,
	});
}
async function release(id: string, form = false) {
	await update(db, board, form, { action: "review", id });
	await update(db, board, form, { action: "publish", id });
}
const field = (type: Field["type"], label: string): Field => ({
	id: randomUUID(),
	type,
	label,
	required: true,
	when: null,
	choices: [],
});
let root: string;
let service: ReturnType<typeof createIntake>;
describe("reviewed publication and bounded form intake", () => {
	beforeAll(async () => {
		root = await mkdtemp(join(tmpdir(), "intake-"));
		service = createIntake(db, createPrivateFiles(["forms"], root));
		await admin.query(`CREATE DATABASE "${name}"`);
		await migrate(db, { migrationsFolder: "drizzle" });
		for (const { userId, sessionId } of [board, member]) {
			await db.insert(schema.user).values({
				id: userId,
				name: "Test",
				email: `${userId}@example.test`,
				emailVerified: true,
				twoFactorEnabled: true,
			});
			await db.insert(schema.session).values({
				id: sessionId,
				userId,
				token: randomUUID(),
				expiresAt: new Date(Date.now() + 300000),
				factorVerified: true,
			});
		}
		await db.insert(schema.accessGrants).values(
			["site.publish", "forms.manage", "forms.submit"].map((action) => ({
				userId: board.userId,
				role: "board",
				action,
			})),
		);
	});
	afterAll(async () => {
		await pool.end();
		await admin.query(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`);
		await admin.end();
		await rm(root, { recursive: true, force: true });
	});
	it("hides drafts, expired banners and superseded releases from visitors", async () => {
		const original = await draft(base);
		expect(await workspace(db, member, false)).toEqual([]);
		await expect(
			update(db, board, false, { action: "publish", id: original }),
		).rejects.toThrow();
		await release(original);
		expect((await published(db)).entries).toEqual([]);
		await db
			.insert(schema.accessGrants)
			.values({ role: "visitor", action: "site.view" });
		const next = await draft({ ...base, title: "Replacement" }, original);
		expect((await published(db)).entries.map((row) => row.title)).toEqual([
			"First",
		]);
		await release(next);
		expect((await published(db)).entries.map((row) => row.title)).toEqual([
			"Replacement",
		]);
		await update(db, board, false, { action: "withdraw", id: next });
		expect((await published(db)).entries).toEqual([]);
		const banner = await draft({
			...base,
			section: "urgent",
			endsAt: "2099-01-01T00:00:00.000Z",
		});
		await release(banner);
		await db
			.update(schema.publications)
			.set({ endsAt: new Date(0) })
			.where(eq(schema.publications.id, banner));
		expect((await published(db)).entries).toEqual([]);
	});
	it("rechecks role grants and approved properties before prefill and submit", async () => {
		const home = field("property", "Select home");
		const id = await draft({
			...base,
			section: "form",
			title: "Private title",
			audience: "board",
			fields: [home],
		});
		await release(id, true);
		expect((await published(db)).entries).toEqual([]);
		expect(await service.open(null, id)).toBeNull();
		expect(await service.open(member, id)).toBeNull();
		const open = await service.open(board, id);
		if (!open) throw new Error("Missing board form");
		expect(open.homes).toHaveLength(0);
		const data = new FormData();
		data.set("payload", open.payload);
		data.set("signature", open.signature);
		data.set(home.id, randomUUID());
		expect((await service.submit(board, post(data))).ok).toBe(false);
		await db
			.update(schema.accessGrants)
			.set({ revokedAt: new Date() })
			.where(eq(schema.accessGrants.action, "forms.submit"));
		expect(await service.open(board, id)).toBeNull();
	});
	function post(body: FormData) {
		return new Request("https://example.test/api/forms", {
			method: "POST",
			body,
		});
	}
	it("checks conditions, signatures, uploads and repeat delivery of one receipt", async () => {
		const flag = field("checkbox", "Attach");
		flag.required = false;
		const upload = field("file", "Proof");
		upload.when = { field: flag.id, equals: "Yes" };
		const acknowledgment = field("acknowledge", "I acknowledge the terms");
		const signed = field("signature", "Full name");
		const id = await draft({
			...base,
			section: "form",
			fields: [flag, upload, acknowledgment, signed],
		});
		await release(id, true);
		const open = await service.open(null, id);
		if (!open) throw new Error("Missing public form");
		const data = new FormData();
		data.set("payload", open.payload);
		data.set("signature", open.signature);
		data.set("check", "invalid");
		data.set(acknowledgment.id, "Yes");
		data.set(signed.id, "Test");
		const send = () => service.submit(null, post(data));
		expect((await send()).ok).toBe(false);
		const { a, b } = JSON.parse(open.payload);
		data.set("check", String(a + b));
		data.set(flag.id, "Yes");
		expect((await send()).ok).toBe(false);
		data.set(
			upload.id,
			new File(["not a PDF"], "proof.pdf", { type: "application/pdf" }),
		);
		expect((await send()).ok).toBe(false);
		data.set(
			upload.id,
			new File(["%PDF-1.7\n%%EOF"], "proof.pdf", { type: "application/pdf" }),
		);
		data.delete(flag.id);
		expect((await send()).ok).toBe(false);
		data.set(flag.id, "Yes");
		const [first, second] = await Promise.all([send(), send()]);
		expect(first.ok).toBe(true);
		expect(second).toEqual(first);
		expect(await readdir(root)).toHaveLength(1);
		expect(await db.select().from(schema.submissions)).toHaveLength(1);
		const next = await draft(
			{ ...base, section: "form", fields: [signed] },
			id,
		);
		await release(next, true);
		expect((await send()).ok).toBe(false);
		const [saved] = await db.select().from(schema.submissions);
		expect(saved.revisionId).toBe(id);
		expect(
			saved.answers.find((a) => a.field === acknowledgment.id)?.value,
		).toBe("Yes");
	});
});
