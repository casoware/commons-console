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
import { internalId, referenceTo } from "#/features/references/testing";
import { createPrivateFiles } from "#/lib/private-files.server";
import { createIntake } from "../forms/intake.server";
import {
	type Alert,
	deliverAlert,
	deliverNotice,
	type Queue,
} from "../forms/notice.server";
import { createReview } from "../forms/review.server";
import { notifiable } from "../forms/routing.server";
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
const tell: Alert = async (tx, submissionId, userIds) => {
	await tx
		.insert(schema.formAlerts)
		.values(userIds.map((userId) => ({ submissionId, userId })));
};
let clock = Date.now();
const visitor = "one browser";
let service: ReturnType<typeof createIntake>;
describe("reviewed publication and bounded form intake", () => {
	beforeAll(async () => {
		root = await mkdtemp(join(tmpdir(), "intake-"));
		service = createIntake(
			db,
			createPrivateFiles(["forms"], root),
			async () => {},
			tell,
			// Everybody takes five seconds to fill in a form.
			() => (clock += 5000),
		);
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
		try {
			await pool.end();
			await admin.query(`DROP DATABASE IF EXISTS "${name}"`);
		} finally {
			await admin.end();
			await rm(root, { recursive: true, force: true });
		}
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
		const open = await service.open(null, id, visitor);
		if (!open) throw new Error("Missing public form");
		// The page learns nothing that would answer a check for the visitor.
		expect(Object.keys(JSON.parse(open.payload)).sort()).toEqual([
			"created",
			"nonce",
			"revisionId",
		]);
		const data = new FormData();
		data.set("payload", open.payload);
		data.set("signature", open.signature);
		data.set("receiptEmail", "receipt@example.test");
		data.set(acknowledgment.id, "Yes");
		data.set(signed.id, "Test");
		const send = (who: string | null = visitor) =>
			service.submit(null, post(data), who);
		expect((await send()).ok).toBe(true);
		await db.delete(schema.submissions);
		// The ticket is of no use to another visitor or to one without a cookie.
		for (const other of ["another browser", null])
			expect((await send(other)).ok).toBe(false);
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
	it("isolates assigned reviewers, private attachments and external follow-up", async () => {
		await db.insert(schema.accessGrants).values([
			{ userId: board.userId, action: "forms.assign", role: "board" },
			...["forms.review", "forms.decide", "forms.export"].map((action) => ({
				userId: member.userId,
				action,
				role: "board",
			})),
		]);
		const queue: Queue = async (tx, submissionId, version) => {
			await tx.insert(schema.formNotices).values({ submissionId, version });
		};
		const review = createReview(db, queue, createPrivateFiles(["forms"], root));
		const [saved] = await db.select().from(schema.submissions);
		const id = saved.id;
		expect(await review.list(member)).toHaveLength(0);
		await review.apply(board, {
			action: "assign",
			route: `person:${member.userId}`,
			dueOn: "2099-01-01",
			id,
			version: 1,
		});
		await expect(review.detail(board, id)).rejects.toThrow();
		const item = await review.detail(member, id);
		expect(item.revision).toBe(1);
		expect(item.attachments).toHaveLength(1);
		const url = `https://example.test/api/submissions?ref=${await referenceTo(db, id)}`;
		const file = new Request(
			`${url}&attachment=${await referenceTo(db, item.attachments[0].id)}`,
		);
		await expect(review.file(board, file)).rejects.toThrow();
		expect(await (await review.file(member, file)).text()).toContain("%PDF-");
		expect(
			(await (await review.file(member, new Request(url))).text()).slice(0, 5),
		).toBe("%PDF-");
		expect(
			(await review.file(member, new Request(`${url}&format=json`))).status,
		).toBe(200);
		await review.apply(member, {
			action: "request",
			message: "Please confirm.",
			id,
			version: 2,
		});
		const [notice] = await db
			.select()
			.from(schema.formNotices)
			.where(eq(schema.formNotices.version, 3));
		let text = "";
		await deliverNotice(db, notice.id, async (_, body) => {
			text = body;
			return true;
		});
		expect(text).not.toContain("Please confirm.");
		expect(text).toMatch(/REQ-\w{5}/);
		expect(text).not.toMatch(internalId);
		const token = text.match(/#([a-f0-9]{64})/)?.[1];
		const external = await review.external({ token });
		expect(external.request).toBe("Please confirm.");
		expect(external).not.toHaveProperty("answers");
		expect(external).not.toHaveProperty("attachments");
		await review.external({ token, message: "Confirmed." });
		await expect(
			review.external({ token, message: "Repeated." }),
		).rejects.toThrow();
		await review.apply(member, {
			action: "approve",
			message: "Reviewed",
			id,
			version: 4,
		});
		expect((await review.detail(member, id)).status).toBe("approved");
		await db
			.update(schema.accessGrants)
			.set({ revokedAt: new Date() })
			.where(eq(schema.accessGrants.action, "forms.review"));
		await expect(review.file(member, file)).rejects.toThrow();
		await expect(
			review.file(member, new Request(`${url}&format=json`)),
		).rejects.toThrow();
	});
	it("tells only the named reviewers who can still review the form", async () => {
		const grant = (
			userId: string,
			action: string,
			scope: { mailboxId?: string } = {},
		) => ({ userId, action, role: "board", ...scope });
		const [officer, outsider] = [actor(), actor()];
		await db.insert(schema.user).values(
			[officer, outsider].map(({ userId }, i) => ({
				id: userId,
				name: ["Kofi Osei", "Lee Park"][i],
				email: `${userId}@example.test`,
				emailVerified: true,
				twoFactorEnabled: true,
			})),
		);
		const [inbox] = await db
			.insert(schema.mailboxes)
			.values({ title: "Board", address: "board@example.test", kind: "board" })
			.returning();
		const [office] = await db
			.insert(schema.offices)
			.values({ title: "Secretary", kind: "officer" })
			.returning();
		const mailboxId = inbox.id;
		// The officer reviews and reads the inbox for the office. The outsider may
		// review but not read the inbox, and the editor reads it without reviewing.
		await db.insert(schema.officeTerms).values({
			officeId: office.id,
			userId: officer.userId,
			startsAt: new Date(0),
			endsAt: new Date("2099-01-01"),
		});
		await db.insert(schema.accessGrants).values([
			{ role: "officer", action: "forms.review", officeId: office.id },
			{
				role: "officer",
				action: "mailbox.view",
				officeId: office.id,
				mailboxId,
			},
			grant(outsider.userId, "forms.review"),
			grant(board.userId, "mailbox.view", { mailboxId }),
			grant(board.userId, "mailbox.manage", { mailboxId }),
		]);
		const route = `mailbox:${mailboxId}`;
		const names = async (to: string) =>
			(await notifiable(db, board, to)).map((row) => row.id);
		expect(await names(route)).toEqual([officer.userId]);
		expect(await names(`person:${outsider.userId}`)).toEqual([outsider.userId]);
		expect(await names("")).toEqual([]);
		await expect(notifiable(db, officer, route)).rejects.toThrow();

		const form = {
			...base,
			section: "form",
			title: "Gate request",
			route,
			fields: [field("text", "Why")],
		};
		for (const notify of [[outsider.userId], [officer.userId, board.userId]])
			await expect(draft({ ...form, notify })).rejects.toThrow();
		await expect(
			draft({ ...base, notify: [officer.userId] }),
		).rejects.toThrow();
		const id = await draft({ ...form, notify: [officer.userId] });
		await release(id, true);
		const submitted = async () => {
			const open = await service.open(null, id, visitor);
			if (!open) throw new Error("Missing form");
			const data = new FormData();
			data.set("payload", open.payload);
			data.set("signature", open.signature);
			data.set("receiptEmail", "receipt@example.test");
			data.set(form.fields[0].id, "A private reason");
			const result = await service.submit(null, post(data), visitor);
			if (!result.ok) throw new Error(result.message);
			const [alert] = await db
				.select()
				.from(schema.formAlerts)
				.where(eq(schema.formAlerts.submissionId, result.receipt.id));
			return alert.id;
		};
		const sent: unknown[][] = [];
		const send = async (...all: unknown[]) => {
			sent.push(all);
			return true;
		};
		const first = await submitted();
		expect(await deliverAlert(db, first, send)).toEqual({ accepted: true });
		expect(sent).toEqual([
			[
				`${officer.userId}@example.test`,
				expect.stringContaining("A submission of “Gate request” arrived."),
				{ ref: first, database: db },
				expect.objectContaining({ kind: "form.review" }),
			],
		]);
		expect(String(sent[0][1])).not.toContain("private reason");
		// A second delivery of the job sends nothing.
		expect(await deliverAlert(db, first, send)).toEqual({ skipped: true });
		// The term ends before the message goes out.
		const second = await submitted();
		await db.update(schema.officeTerms).set({ revokedAt: new Date() });
		expect(await deliverAlert(db, second, send)).toEqual({ skipped: true });
		expect(sent).toHaveLength(1);
	});
});
