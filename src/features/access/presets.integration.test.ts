import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import * as s from "#/db/schema";
import { scratchDatabase } from "#/db/testing";
import { can } from "./access-sql.server";
import {
	actions,
	allowed,
	type PresetUse,
	presetUse,
	type Role,
} from "./permissions";
import { applyPreset, changePreset, previewPreset } from "./presets.server";
import { createRegister } from "./register.server";
import { actForOffice } from "./testing";

const scratch = scratchDatabase("presets");
const db = drizzle(scratch.pool, { schema: s });
const register = createRegister(db);
type Person = { userId: string; sessionId: string; officeId?: string };
async function person(): Promise<Person> {
	const actor = { userId: randomUUID(), sessionId: randomUUID() };
	await db.insert(s.user).values({
		id: actor.userId,
		name: "Sample",
		email: `${actor.userId}@example.test`,
		emailVerified: true,
		twoFactorEnabled: true,
	});
	await db.insert(s.session).values({
		id: actor.sessionId,
		userId: actor.userId,
		token: randomUUID(),
		expiresAt: new Date(Date.now() + 3600_000),
		factorVerified: true,
	});
	return actor;
}
let chief: Person;
const office = async (kind: "officer" | "committee" = "officer") =>
	(
		await db
			.insert(s.offices)
			.values({ title: randomUUID(), kind })
			.returning({ id: s.offices.id })
	)[0].id;
const preset = async (title: string) => {
	const [row] = await db
		.select()
		.from(s.officePresets)
		.where(eq(s.officePresets.name, title));
	return row;
};
const add = async (title: string, list: (typeof actions)[number][]) => {
	await changePreset(db, chief, {
		kind: "add",
		preset: { name: title, kind: "officer", actions: list },
	});
	return preset(title);
};
const use = (input: Partial<PresetUse>, actor = chief) => {
	const wanted = presetUse.parse(input);
	return {
		review: () => previewPreset(db, actor, wanted),
		apply: async (digest?: string) =>
			applyPreset(db, actor, {
				...wanted,
				digest: digest ?? (await previewPreset(db, actor, wanted)).digest,
			}),
	};
};
const live = async (officeId: string) =>
	(
		await db
			.select()
			.from(s.accessGrants)
			.where(eq(s.accessGrants.officeId, officeId))
	).filter((g) => !g.revokedAt);
const day = (n: number) =>
	new Date(Date.now() + n * 86400_000).toISOString().replace(/\.\d+/, "");

describe("office presets", () => {
	beforeAll(async () => {
		await scratch.create();
		await migrate(db, { migrationsFolder: "drizzle" });
		chief = await person();
		await db.insert(s.accessGrants).values({
			userId: chief.userId,
			role: "administrator",
			action: "access.manage",
		});
	});
	afterAll(async () => {
		await scratch.drop();
	});

	it("ships starting points that hold nothing and ask for nothing forbidden", async () => {
		const rows = await db.select().from(s.officePresets);
		expect(rows.map((r) => r.name).sort()).toEqual([
			"Board member",
			"Committee member",
			"Director at large",
			"Manager",
			"President",
			"Secretary",
			"Treasurer",
			"Vice president",
		]);
		for (const row of rows)
			for (const action of row.actions) {
				expect(actions).toContain(action);
				expect(allowed(row.kind as Role, action as never)).toBe(true);
			}
		// The broad one holds all that an office may hold, apart from the vote pair.
		const broad = rows.find((row) => row.name === "Board member");
		expect([...(broad?.actions ?? [])].sort()).toEqual(
			actions
				.filter(
					(action) =>
						allowed("officer", action) &&
						action !== "voting.count" &&
						action !== "voting.certify",
				)
				.sort(),
		);
		// No other starting point lets one office enter, approve and pay a bill.
		for (const { actions: has } of rows.filter((row) => row !== broad))
			expect(
				["accounting.approve", "payables.pay"].every((a) => has.includes(a)),
			).toBe(false);
		// A certificate needs one person to enter it and another to confirm it.
		// Who does either is decided for each vote, so neither is in the start set.
		for (const { actions: has } of rows) {
			expect(has).not.toContain("voting.count");
			expect(has).not.toContain("voting.certify");
		}
		expect(await db.select().from(s.accessGrants)).toHaveLength(1);
	});

	it("shows the change first, grants it once, dated and audited", async () => {
		const officeId = await office();
		const mailboxId = randomUUID();
		await db.insert(s.mailboxes).values({
			id: mailboxId,
			title: "Board",
			address: `${mailboxId}@example.test`,
			kind: "Board",
		});
		const { id: presetId } = await add("Books", [
			"accounting.view",
			"accounting.post",
			"vendors.view",
			"mailbox.view",
		]);
		const end = day(300);
		await register.apply(chief, {
			kind: "grant",
			role: "officer",
			officeId,
			actions: ["accounting.view"],
		});
		await register.apply(chief, {
			kind: "grant",
			role: "officer",
			officeId,
			actions: ["vendors.view", "documents.view"],
			endsAt: day(30),
		});
		const without = await use({ presetId, officeId, endsAt: end }).review();
		expect(without.unplaced).toEqual(["mailbox.view"]);
		const wanted = use({
			presetId,
			officeId,
			mailboxIds: [mailboxId],
			endsAt: end,
		});
		const review = await wanted.review();
		const row = (action: string) =>
			review.rows.find((r) => r.action === action);
		expect(review.unplaced).toEqual([]);
		expect(row("accounting.view")).toMatchObject({
			held: true,
			until: null,
			add: [],
		});
		expect(row("accounting.post")).toMatchObject({
			held: false,
			add: [{ endsAt: new Date(end) }],
		});
		// The longer term starts where the shorter one ends.
		expect(row("vendors.view")).toMatchObject({
			held: true,
			add: [{ startsAt: row("vendors.view")?.until, endsAt: new Date(end) }],
		});
		expect(review.others).toMatchObject([{ action: "documents.view" }]);
		// Looking grants nothing.
		expect(await live(officeId)).toHaveLength(3);

		await expect(wanted.apply("0".repeat(64))).rejects.toThrow(/Review again/);
		expect(await wanted.apply(review.digest)).toEqual({ added: 3, ended: 0 });
		const grants = await live(officeId);
		expect(grants).toHaveLength(6);
		for (const a of grants)
			for (const b of grants)
				if (
					a.id !== b.id &&
					a.action === b.action &&
					a.mailboxId === b.mailboxId
				)
					expect(
						(a.endsAt && a.endsAt <= b.startsAt) ||
							(b.endsAt && b.endsAt <= a.startsAt),
					).toBeTruthy();
		await expect(wanted.apply()).rejects.toThrow(/already holds/);
		const events = await db
			.select()
			.from(s.auditEvents)
			.where(eq(s.auditEvents.subjectId, officeId));
		expect(events).toMatchObject([
			{
				action: "access.preset",
				actorId: chief.userId,
				metadata: {
					preset: "Books",
					change: "added",
					rights: [
						"accounting.post",
						`mailbox.view ${mailboxId}`,
						"vendors.view",
					],
				},
			},
		]);

		// The office uses it within its term, and no other mailbox.
		const holder = await person();
		await register.apply(chief, {
			kind: "term",
			officeId,
			userId: holder.userId,
			expectedEnd: day(20),
		});
		await actForOffice(db, holder, officeId);
		holder.officeId = officeId;
		await db.insert(s.association).values({ administratorId: chief.userId });
		const ok = async (action: string, scope?: { mailboxId: string }) =>
			(
				await db.select({ ok: can(holder, action, scope) }).from(s.association)
			)[0].ok;
		expect(await ok("accounting.post")).toBe(true);
		expect(await ok("mailbox.view", { mailboxId })).toBe(true);
		expect(await ok("mailbox.view", { mailboxId: randomUUID() })).toBe(false);
	});

	it("ends what the preset leaves out only when asked", async () => {
		const officeId = await office();
		const { id: presetId } = await add("Reader", ["documents.view"]);
		const grant = (list: (typeof actions)[number][], startsAt?: string) =>
			register.apply(chief, {
				kind: "grant",
				role: "officer",
				officeId,
				actions: list,
				startsAt,
			});
		await grant(["site.publish", "documents.view"]);
		// Later, as of a day to come: the office keeps its rights until then.
		const start = day(10);
		const later = use({ presetId, officeId, startsAt: start, replace: true });
		expect((await later.review()).others).toMatchObject([
			{ action: "site.publish", endsAt: null },
		]);
		expect(await later.apply()).toEqual({ added: 0, ended: 1 });
		const at = async (action: string) =>
			(await live(officeId)).filter((g) => g.action === action);
		expect(await at("site.publish")).toMatchObject([
			{ endsAt: new Date(start) },
		]);
		expect(await at("documents.view")).toMatchObject([{ endsAt: null }]);
		// At once.
		expect(await use({ presetId, officeId, replace: true }).apply()).toEqual({
			added: 0,
			ended: 1,
		});
		expect(await at("site.publish")).toEqual([]);
	});

	it("refuses what the administrator could not grant by hand", async () => {
		const officeId = await office();
		const books = await preset("Treasurer");
		const wanted = { presetId: books.id, officeId };
		// Somebody without administration, and an administrator of yesterday.
		const other = await person();
		await expect(use(wanted, other).review()).rejects.toThrow();
		await expect(use(wanted, other).apply("0".repeat(64))).rejects.toThrow();
		await expect(
			changePreset(db, other, {
				kind: "remove",
				id: books.id,
				revision: books.revision,
			}),
		).rejects.toThrow();
		await expect(
			use({ ...wanted, officeId: await office("committee") }).review(),
		).rejects.toThrow(/for an officer/);
		// Rights that no office may hold, even when they stand in the table.
		for (const action of ["access.manage", "account.recover", "voting.board"]) {
			const [bad] = await db
				.insert(s.officePresets)
				.values({ name: action, kind: "officer", actions: [action] })
				.returning();
			await expect(
				use({ presetId: bad.id, officeId }).review(),
			).rejects.toThrow(/cannot hold/);
		}
		await expect(
			use({ ...wanted, mailboxIds: [randomUUID()] }).review(),
		).rejects.toThrow(/mailbox/);
		await expect(use({ ...wanted, endsAt: day(-1) }).review()).rejects.toThrow(
			/end after/,
		);
		expect(await live(officeId)).toEqual([]);
	});

	it("never puts entering and confirming a certificate in one preset", async () => {
		const preset = (...list: (typeof actions)[number][]) => ({
			name: "Tellers",
			kind: "officer" as const,
			actions: list,
		});
		const both = preset("voting.count", "voting.certify");
		await expect(
			changePreset(db, chief, { kind: "add", preset: both }),
		).rejects.toThrow(/another confirms it/);
		const id = await changePreset(db, chief, {
			kind: "add",
			preset: preset("voting.count"),
		});
		const edit = { kind: "edit" as const, id, revision: 1 };
		await expect(
			changePreset(db, chief, { ...edit, preset: both }),
		).rejects.toThrow(/another confirms it/);
		const [row] = await db
			.select()
			.from(s.officePresets)
			.where(eq(s.officePresets.id, id));
		expect(row).toMatchObject({ revision: 1, actions: ["voting.count"] });
	});

	it("keeps grants when a preset changes, and refuses an old review", async () => {
		const officeId = await office();
		const row = await add("Changing", ["vendors.view"]);
		const wanted = use({ presetId: row.id, officeId });
		const { digest } = await wanted.review();
		const edit = (revision: number, title = "Changing") =>
			changePreset(db, chief, {
				kind: "edit",
				id: row.id,
				revision,
				preset: {
					name: title,
					kind: "officer",
					actions: ["vendors.view", "payables.view"],
				},
			});
		await expect(edit(1, "treasurer")).rejects.toThrow(/has this name/);
		await edit(1);
		await expect(edit(1)).rejects.toThrow(/changed/);
		await expect(wanted.apply(digest)).rejects.toThrow(/Review again/);
		await wanted.apply();
		await changePreset(db, chief, { kind: "remove", id: row.id, revision: 2 });
		expect(await live(officeId)).toHaveLength(2);
	});

	it("grants several actions at once and refuses a repeated one", async () => {
		const officeId = await office();
		const grant = (list: (typeof actions)[number][], endsAt?: string) =>
			register.apply(chief, {
				kind: "grant",
				role: "officer",
				officeId,
				actions: list,
				endsAt,
			});
		expect(await grant(["forms.review", "forms.assign"], day(10))).toBe(true);
		await expect(grant(["forms.review"], day(5))).rejects.toThrow(
			"already granted: Review submissions",
		);
		// Two administrators at once: the second finds the first one's grant.
		const both = await Promise.allSettled([
			grant(["forms.decide"]),
			grant(["forms.decide"]),
		]);
		expect(both.map((r) => r.status).sort()).toEqual(["fulfilled", "rejected"]);
		// Mailbox actions need their own mailbox, so they never mix with others.
		expect(await grant(["forms.export", "mailbox.view"])).toBe(false);
		expect(await live(officeId)).toHaveLength(3);
	});
});
