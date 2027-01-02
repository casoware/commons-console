import { randomUUID } from "node:crypto";
import { cp, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { desc, eq, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import * as s from "#/db/schema";
import { env } from "#/env";
import { createPrivateFiles } from "#/lib/private-files.server";
import { lockBilling } from "../billing/context.server";
import * as notices from "../communications/notices.server";
import { templateFields, templates } from "../forms/templates";
import { update as meet } from "../meetings/meetings.server";
import { borrowAccountColumns, borrowColumns } from "../migration/testing";
import { createSiteImages, plainJpeg } from "./images.server";
import { readName } from "./name.server";
import { defaultLayout, defaultPages, pageList, type Section } from "./pages";
import {
	preview,
	readEditor,
	readPage,
	readShell,
	updatePages,
} from "./pages.server";
import { update } from "./site.server";

const name = `site_pages_${randomUUID().replaceAll("-", "")}`;
const server = new pg.Pool({ connectionString: env.DATABASE_URL });
const url = new URL(env.DATABASE_URL);
url.pathname = `/${name}`;
const pool = new pg.Pool({
	connectionString: url.href,
	options: "-c jit=off",
});
const db = drizzle(pool, { schema: s });
const editor = { userId: randomUUID(), sessionId: randomUUID() };
const owner = { userId: randomUUID(), sessionId: randomUUID() };
let folder: string;
let images: ReturnType<typeof createSiteImages>;

// A JPEG with the parts a browser writes, and optionally a camera block.
function jpeg(extra: number[] = []) {
	return Buffer.from([
		0xff,
		0xd8,
		...[0xff, 0xe0, 0, 16, 74, 70, 73, 70, 0, 1, 1, 0, 0, 1, 0, 1, 0, 0],
		...extra,
		...[0xff, 0xc0, 0, 11, 8, 0, 20, 0, 30, 1, 1, 0x11, 0],
		...[0xff, 0xda, 0, 8, 1, 1, 0, 0, 63, 0],
		...Array(80).fill(1),
		0xff,
		0xd9,
	]);
}
const get = (id: string) => new Request(`http://localhost/api?id=${id}`);
const post = async (content: Record<string, unknown>, form = false) => {
	const id = await update(db, editor, form, {
		action: "save",
		content: {
			audience: "public",
			startsAt: "",
			endsAt: "",
			email: "",
			fields: [],
			...content,
		},
	});
	await update(db, editor, form, { action: "review", id });
	await update(db, editor, form, { action: "publish", id });
	return id;
};
const save = async (
	page: (typeof pageList)[number],
	content: object,
	base: string | null,
) =>
	updatePages(db, editor, {
		action: "save",
		page,
		base,
		content: { ...defaultPages[page], ...content },
	});
const publish = (id: string) =>
	updatePages(db, editor, { action: "publish", id });

describe("public pages", () => {
	let giveBack = async () => {};
	beforeAll(async () => {
		folder = await mkdtemp(join(tmpdir(), "site-pages-"));
		images = createSiteImages(
			db,
			createPrivateFiles(
				["site-image", "logo"] as const,
				join(folder, "files"),
			),
		);
		await server.query(`CREATE DATABASE "${name}"`);
		// Stop before the migration that adds the pages.
		await cp("drizzle", join(folder, "drizzle"), { recursive: true });
		const path = join(folder, "drizzle/meta/_journal.json");
		const journal = JSON.parse(await readFile(path, "utf8"));
		const target = journal.entries.findIndex((entry: { tag: string }) =>
			entry.tag.endsWith("_community_site"),
		);
		expect(target).toBeGreaterThan(0);
		journal.entries = journal.entries.slice(0, target);
		await writeFile(path, JSON.stringify(journal));
		await migrate(drizzle(pool), { migrationsFolder: join(folder, "drizzle") });
		const back = [
			await borrowAccountColumns(pool),
			await borrowColumns(pool, s.session),
			await borrowColumns(pool, s.publications),
			await borrowColumns(pool, s.accessGrants),
			await borrowColumns(pool, s.officeTerms),
			await borrowColumns(pool, s.association),
		];
		giveBack = async () => {
			for (const give of back) await give();
		};
		for (const { userId, sessionId } of [editor, owner]) {
			await pool.query(
				`insert into "user"(id,name,email,email_verified,two_factor_enabled) values ($1,'Test',$1||'@example.test',true,true)`,
				[userId],
			);
			await pool.query(
				`insert into two_factor(id,user_id,secret,backup_codes,verified) values ($1,$1,'sealed','sealed',true)`,
				[userId],
			);
			await pool.query(
				`insert into session(id,user_id,token,expires_at,factor_verified,created_at,updated_at) values ($1,$2,$1,now()+interval '1 hour',true,now(),now())`,
				[sessionId, userId],
			);
		}
		await db.insert(s.accessGrants).values([
			{ role: "visitor", action: "site.view" },
			...[
				"site.publish",
				"forms.manage",
				"forms.review",
				"meetings.manage",
				"meetings.approve",
				"announcements.manage",
				"announcements.publish",
				"announcements.policy",
			].map((action) => ({
				userId: editor.userId,
				role: "board",
				action,
			})),
			{ userId: owner.userId, role: "board", action: "forms.manage" },
		]);
		await db.insert(s.association).values({
			administratorId: editor.userId,
			acceptedAt: new Date(),
			displayName: "Maple Hollow Homeowners Association",
			contactAddress: "PO Box 214",
			contactEmail: "private-until-chosen@example.test",
			timezone: "America/Los_Angeles",
			noticeChannels: ["Portal"],
		});
	});
	afterAll(async () => {
		try {
			await rm(folder, { recursive: true, force: true });
			await pool.end();
			await server.query(`DROP DATABASE IF EXISTS "${name}"`);
		} finally {
			await server.end();
		}
	});

	it("turns the earlier single page into the home page when it upgrades", async () => {
		await post({ section: "home", title: "Older home", body: "Replaced." });
		await post({
			section: "home",
			title: "Welcome to Maple Hollow",
			body: `It's "ours". ${"Long text. ".repeat(80)}`,
		});
		await post({
			section: "home",
			title: "Spring home",
			body: "From April on.",
			startsAt: "2099-04-01T00:00:00.000Z",
		});
		await post({ section: "news", title: "Kept news", body: "Still here." });
		await giveBack();
		await migrate(drizzle(pool), { migrationsFolder: "drizzle" });
		const rows = await db
			.select()
			.from(s.siteRevisions)
			.orderBy(s.siteRevisions.revision);
		expect(
			rows.map((row) => [row.page, row.content, !!row.publishedAt]),
		).toEqual([
			[
				"home",
				expect.objectContaining({ title: "Welcome to Maple Hollow" }),
				true,
			],
			[
				"home",
				expect.objectContaining({
					title: "Spring home",
					intro: "From April on.",
				}),
				false,
			],
		]);
		// What the upgrade wrote is content the editor can open and save again.
		const copy = structuredClone(rows[1].content);
		const id = await updatePages(db, editor, {
			action: "save",
			page: "home",
			base: rows[1].id,
			content: copy as never,
		});
		await updatePages(db, editor, { action: "discard", id });
		const site = await readPage(db, "home");
		expect(site?.page?.title).toBe("Welcome to Maple Hollow");
		expect(site?.page?.sections[0]).toMatchObject({
			kind: "text",
			text: expect.stringContaining('It\'s "ours". Long text.'),
		});
		expect(JSON.stringify(site)).toContain("Kept news");
	});

	it("never shows a visitor a draft, a private entry or a hidden page", async () => {
		const hour = (by: number) => new Date(Date.now() + by * 3600000);
		for (const [title, audience] of [
			["Public meeting", "public"],
			["SECRET executive session", "board"],
		]) {
			await meet(db, editor, {
				action: "schedule",
				kind: "board",
				title,
				audience,
				location: "Library",
				remoteUrl: "",
				remindAt: "",
				evidenceId: "",
				agenda: "Agenda",
				startsAt: hour(48).toISOString(),
				endsAt: hour(50).toISOString(),
			});
			const [row] = await db
				.select()
				.from(s.meetings)
				.where(eq(s.meetings.title, title));
			await meet(db, editor, { action: "approve", id: row.id, revision: 1 });
		}
		for (const [title, audience] of [
			["Public notice", "public"],
			["SECRET homeowners notice", "homes"],
		]) {
			await notices.update(db, editor, {
				action: "draft",
				kind: "news",
				title,
				audience,
				body: title,
				section: "",
				pinned: false,
				urgent: false,
				startsAt: hour(-1).toISOString(),
				expiresAt: hour(100).toISOString(),
				mailboxId: "",
				meetingId: "",
			});
			const [row] = await db
				.select()
				.from(s.notices)
				.where(eq(s.notices.title, title));
			await notices.update(db, editor, { action: "approve", id: row.id });
		}
		for (const [title, audience, released] of [
			["Public budget.pdf", "public", true],
			["SECRET contract.pdf", "board", true],
			["SECRET unreleased.pdf", "public", false],
		] as const) {
			const id = randomUUID(),
				versionId = randomUUID();
			await db
				.insert(s.documents)
				.values({ id, createdBy: editor.userId, currentVersion: 1 });
			await db.insert(s.documentVersions).values({
				id: versionId,
				documentId: id,
				version: 1,
				createdBy: editor.userId,
				storageKey: `documents-${randomUUID()}`,
				name: title,
				contentType: "application/pdf",
				byteCount: 1,
				sha256: "0".repeat(64),
				category: "budgets",
				folder: "",
			});
			if (released)
				await db.insert(s.documentReleases).values({
					versionId,
					audience,
					approvedBy: editor.userId,
					publishedAt: new Date(),
					publishedBy: editor.userId,
				});
		}
		for (const [title, audience] of [
			["Public question", "public"],
			["SECRET signed form", "signed"],
		]) {
			const template = templates.find((row) => row.key === "contact");
			if (!template) throw new Error("Missing template");
			await post(
				{
					section: "form",
					title,
					audience,
					body: "",
					fields: templateFields(template),
					template: "contact",
					route: `person:${editor.userId}`,
				},
				true,
			);
		}
		await update(db, editor, false, {
			action: "save",
			content: {
				section: "news",
				title: "SECRET draft post",
				body: "Draft",
				audience: "public",
				startsAt: "",
				endsAt: "",
				email: "",
				fields: [],
			},
		});
		// One page that lists everything it can.
		const half = false;
		const sections: Section[] = [
			{ kind: "news", heading: "", half, count: 20, full: true },
			{ kind: "events", heading: "", half, when: "upcoming", count: 20 },
			{ kind: "events", heading: "", half, when: "past", count: 20 },
			{
				kind: "documents",
				heading: "",
				half,
				text: "",
				categories: [],
				count: 20,
			},
			{ kind: "forms", heading: "", half, text: "", forms: [] },
			{
				kind: "contact",
				heading: "",
				half,
				text: "",
				address: true,
				email: false,
				people: true,
			},
		];
		await publish(await save("about", { title: "Everything", sections }, null));
		const live = (await readEditor(db, editor)).revisions.find(
			(row) => row.page === "about",
		);
		await save("about", { title: "SECRET draft page" }, live?.id ?? null);
		const all = JSON.stringify(
			await Promise.all([
				readShell(db),
				...pageList.map((page) => readPage(db, page)),
			]),
		);
		for (const shown of [
			"Everything",
			"Public meeting",
			"Public notice",
			"Public budget",
			"Public question",
			"PO Box 214",
		])
			expect(all).toContain(shown);
		expect(all).not.toContain("SECRET");
		expect(all).not.toContain("private-until-chosen");
		// The editor's preview asks for the lists as a visitor too.
		const shown = JSON.stringify(
			await preview(db, editor, {
				content: { ...defaultPages.about, sections },
				layout: defaultLayout,
			}),
		);
		expect(shown).toContain("Public budget");
		expect(shown).not.toContain("SECRET");
		// Times are written where the association is, whatever the server's clock.
		expect(all).toMatch(/ (AM|PM) P[SD]T"/);
	});

	it("serves a photo only while a live page shows it", async () => {
		const upload = (bytes: Buffer, actor = editor) =>
			images.add(
				actor,
				new Request("http://localhost/api?name=Pond.jpg", {
					method: "POST",
					body: new Uint8Array(bytes),
				}),
			);
		expect((await upload(jpeg(), owner)).status).toBe(403);
		// A camera block can hold the place a photo was taken.
		const camera = jpeg([0xff, 0xe1, 0, 8, 69, 120, 105, 102, 0, 0]);
		expect(plainJpeg(camera)).toBeNull();
		expect((await upload(camera)).status).toBe(422);
		const stored = await upload(jpeg());
		expect(stored.status).toBe(200);
		const { id } = (await stored.json()) as { id: string };
		const status = async (actor: typeof editor | null) =>
			(await images.read(actor, id, get(id))).status;
		expect([
			await status(null),
			await status(owner),
			await status(editor),
		]).toEqual([404, 404, 200]);
		const picture = { kind: "photo", id, alt: "The pond" };
		const draft = await save("contact", { picture }, null);
		expect(await status(null)).toBe(404);
		await publish(draft);
		expect(await status(null)).toBe(200);
		await publish(await save("contact", { picture: null }, draft));
		expect(await status(null)).toBe(404);
		await expect(
			save("news", { picture: { ...picture, id: randomUUID() } }, null),
		).rejects.toThrow("A photo is missing");
	});

	it("lets only the website authority edit, publish or go back", async () => {
		const first = await save("resale", { title: "First" }, null);
		for (const change of [
			{
				action: "save",
				page: "resale",
				base: first,
				content: defaultPages.home,
			},
			{ action: "arrange", base: null, content: defaultLayout },
			{ action: "publish", id: first },
			{ action: "discard", id: first },
			{ action: "restore", id: first },
		])
			await expect(updatePages(db, owner, change)).rejects.toThrow(
				"You can no longer edit the website.",
			);
		await expect(readEditor(db, owner)).rejects.toThrow();
		await expect(
			preview(db, owner, {
				content: defaultPages.home,
				layout: defaultLayout,
			}),
		).rejects.toThrow();
		await publish(first);
		// An editor who started from an older copy cannot overwrite a newer one.
		const second = await save("resale", { title: "Second" }, first);
		await expect(save("resale", { title: "Lost" }, first)).rejects.toThrow(
			"Somebody else changed this page",
		);
		await publish(second);
		const title = async () => (await readPage(db, "resale"))?.page?.title;
		expect(await title()).toBe("Second");
		await updatePages(db, editor, { action: "restore", id: first });
		expect(await title()).toBe("First");
		const audit = await db
			.select({ action: s.auditEvents.action })
			.from(s.auditEvents);
		expect(audit.map((row) => row.action)).toEqual(
			expect.arrayContaining([
				"site.page.save",
				"site.page.publish",
				"site.page.restore",
				"site.page.discard",
				"site.image.add",
			]),
		);
	});

	it("hides a page that is turned off, and every page of a closed site", async () => {
		const pages = defaultLayout.pages
			.map((row) => ({ ...row, on: row.page !== "about" }))
			.reverse();
		const draft = await updatePages(db, editor, {
			action: "arrange",
			base: null,
			content: { ...defaultLayout, pages },
		});
		expect((await readPage(db, "about"))?.page?.title).toBe("Everything");
		await publish(draft);
		const site = await readPage(db, "home");
		expect(site?.shell.menu.map((row) => row.page)).toEqual(
			pages.filter((row) => row.on).map((row) => row.page),
		);
		expect((await readPage(db, "about"))?.page).toBeNull();
		// Nothing on other pages leads to it either.
		expect(JSON.stringify(site)).not.toContain('"/about"');
		await db
			.delete(s.accessGrants)
			.where(eq(s.accessGrants.action, "site.view"));
		expect(await readShell(db)).toBeNull();
		expect(await readPage(db, "home")).toBeNull();
	});

	it("gives headers a community name that only a website editor can set", async () => {
		await db.insert(s.accessGrants).values({
			role: "visitor",
			action: "site.view",
		});
		const full = "Maple Hollow Homeowners Association";
		const legal = "Maple Hollow Homeowners Association, Inc.";
		const record = async () => (await db.select().from(s.association))[0];
		const names = async () => {
			const shell = await readShell(db);
			return [shell?.name, shell?.fullName, await readName(db)];
		};
		const arrange = async (name: string, actor = editor) => {
			const [current] = await db
				.select({ id: s.siteRevisions.id })
				.from(s.siteRevisions)
				.where(eq(s.siteRevisions.page, "layout"))
				.orderBy(
					sql`${s.siteRevisions.publishedAt} is null desc`,
					desc(s.siteRevisions.revision),
				)
				.limit(1);
			return updatePages(db, actor, {
				action: "arrange",
				base: current?.id ?? null,
				content: { ...defaultLayout, name },
			});
		};
		// A menu saved before the setting existed shows the full name.
		const { name: _, ...older } = defaultLayout;
		await db.insert(s.siteRevisions).values({
			page: "layout",
			revision: 100,
			content: older as typeof defaultLayout,
			createdBy: editor.userId,
			publishedAt: new Date(),
			publishedBy: editor.userId,
		});
		expect(await names()).toEqual([full, full, full]);
		await db.update(s.association).set({ legalName: legal });
		expect(await names()).toEqual([full, full, full]);
		await db.update(s.association).set({ displayName: null });
		expect(await names()).toEqual([legal, legal, legal]);
		await db.update(s.association).set({ displayName: full });
		const before = await record();

		await expect(arrange("Taken over", owner)).rejects.toThrow(
			"You can no longer edit the website.",
		);
		const draft = await arrange("  Maple Hollow  ");
		expect(await names()).toEqual([full, full, full]);
		await expect(
			updatePages(db, owner, { action: "publish", id: draft }),
		).rejects.toThrow("You can no longer edit the website.");
		await publish(draft);
		expect(await names()).toEqual(["Maple Hollow", full, "Maple Hollow"]);

		// Documents read the association record, which the name never touches.
		expect(await record()).toEqual(before);
		const billed = await db.transaction((tx) => lockBilling(tx, sql`true`));
		expect(billed.name).toBe(full);

		// Sign-in still names the community while the public site is closed.
		await db
			.delete(s.accessGrants)
			.where(eq(s.accessGrants.action, "site.view"));
		expect(await readShell(db)).toBeNull();
		expect(await readName(db)).toBe("Maple Hollow");
		await publish(await arrange(""));
		expect(await readName(db)).toBe(full);
		await db.update(s.association).set({ acceptedAt: null });
		expect(await readName(db)).toBe("");
	});
});
