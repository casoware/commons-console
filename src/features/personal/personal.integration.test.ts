import { randomUUID } from "node:crypto";
import { and, eq, isNull, sql } from "drizzle-orm";
import { expect, it } from "vitest";
import * as s from "#/db/schema";
import { association, associations } from "#/features/migration/testing";
import type { NotificationInput } from "#/integrations/notifications/notifications.server";
import { createNotification } from "#/integrations/notifications/notifications.server";
import type { Actor } from "../access/access-sql.server";
import { createRegister } from "../access/register.server";
import { remindReviews } from "../access/review.server";
import { signatureOf } from "../mail/team.server";
import {
	builtIn,
	type Channel,
	type NoticeKey,
	noticeKeys,
} from "../notifications/catalog";
import { wants } from "../notifications/choices.server";
import {
	type Change,
	change,
	many,
	type Setting,
	type Subject,
	settingKeys,
} from "./model";
import {
	inboxStart,
	mailboxPeople,
	type Notify,
	readDefaults,
	readSettings,
	readSigning,
	saveDefaults,
	saveMany,
	saveSettings,
	startSession,
} from "./personal.server";

const associated = associations();
type Kit = Parameters<Parameters<typeof associated>[0]>[0];
const off = { app: false, email: false };

// A board mailbox, an administrator, its manager and the people around it.
async function office({ db, operator }: Kit) {
	const person = async (name: string, actions: string[] = []) => {
		const who: Actor = await operator(actions);
		await db.update(s.user).set({ name }).where(eq(s.user.id, who.userId));
		return who;
	};
	const mailbox = async (title: string) => {
		const [row] = await db
			.insert(s.mailboxes)
			.values({
				title,
				kind: "Board",
				address: `${title.toLowerCase()}@example.test`,
				signature: `{name}, {office}\n${title} of {association}`,
			})
			.returning();
		return row;
	};
	const allow = (who: Actor, actions: string[], mailboxId: string) =>
		db.insert(s.accessGrants).values(
			actions.map((action) => ({
				userId: who.userId,
				role: "board" as const,
				action: `mailbox.${action}`,
				mailboxId,
			})),
		);
	const appoint = async (
		who: Actor,
		title: string,
		mailboxId: string,
		actions = ["view", "reply"],
	) => {
		const [row] = await db
			.insert(s.offices)
			.values({ title, kind: "officer" })
			.returning();
		await db.insert(s.officeTerms).values({
			userId: who.userId,
			officeId: row.id,
			startsAt: new Date(0),
		});
		await db.insert(s.accessGrants).values(
			actions.map((action) => ({
				officeId: row.id,
				role: "officer" as const,
				action: `mailbox.${action}`,
				mailboxId,
			})),
		);
		return row.id;
	};
	const board = await mailbox("Board");
	const pool = await mailbox("Pool");
	const admin = await person("Ada Admin", ["access.manage"]);
	const manager = await person("Mo Manager");
	await allow(manager, ["manage"], board.id);
	const ann = await person("Ann Lee");
	const secretary = await appoint(ann, "Secretary", board.id);
	const stranger = await person("Stan Other");
	await allow(stranger, ["view", "reply"], pool.id);
	const told: { input: NotificationInput; channels: string[] }[] = [];
	const notify: Notify = async (tx, input, channels) => {
		told.push({ input, channels });
		await createNotification(tx, input);
	};
	const save = (who: Actor, subject: Subject, values: Change) =>
		saveSettings(db, who, subject, change.parse(values), notify);
	const all = (who: Actor, input: unknown) =>
		saveMany(db, who, many.parse(input), notify);
	const read = async (who: Actor, userId?: string) => {
		const found = await readSettings(db, who, { userId });
		if (!found) throw new Error("No settings");
		return found;
	};
	const hears = async (
		who: Actor,
		notice: NoticeKey,
		channel: Channel,
		mailboxId?: string,
	) =>
		(
			await db
				.select({ ok: wants(sql`"user"."id"`, notice, channel, mailboxId) })
				.from(s.user)
				.where(eq(s.user.id, who.userId))
		)[0].ok;
	const audits = (userId: string) =>
		db
			.select()
			.from(s.auditEvents)
			.where(
				and(
					eq(s.auditEvents.subjectId, userId),
					eq(s.auditEvents.action, "account.settings"),
				),
			)
			.orderBy(s.auditEvents.createdAt);
	return {
		db,
		person,
		allow,
		appoint,
		board,
		pool,
		admin,
		manager,
		ann,
		secretary,
		stranger,
		told,
		save,
		all,
		read,
		hears,
		audits,
	};
}

it("lets an administrator set every personal setting, and the person change it back", () =>
	associated(async (kit) => {
		const o = await office(kit);
		const { admin, ann, board } = o;
		// A setting without a sample does not compile, and one that an
		// administrator cannot save or the person does not see fails below.
		const samples: {
			[K in Setting]: { set: Change[K]; back: Change[K]; see: unknown };
		} = {
			name: { set: "Ann B. Lee", back: "Ann Lee", see: "Ann B. Lee" },
			signature: { set: "**Ann**", back: "", see: "**Ann**" },
			notices: {
				set: [
					{ notice: "mail.new", ...off },
					{
						notice: "mail.assigned",
						app: true,
						email: false,
						mailboxId: board.id,
					},
				],
				back: [
					{ notice: "mail.new", app: true, email: true },
					{ mailboxId: board.id, same: true },
				],
				see: expect.arrayContaining([
					{ notice: "mail.new", ...off, concerns: true },
				]),
			},
			actingAs: { set: o.secretary, back: "personal", see: o.secretary },
			inbox: {
				set: { mailboxId: board.id, folder: "mine" as never },
				back: { mailboxId: null, folder: "open" },
				see: { mailboxId: board.id, folder: "mine" },
			},
		};
		for (const key of settingKeys) {
			const { set, back, see } = samples[key];
			expect(
				await o.save(admin, { userId: ann.userId }, { [key]: set }),
				key,
			).toBe(true);
			expect((await o.read(ann))[key], key).toEqual(see);
			// The administrator and the person see the same.
			expect((await o.read(admin, ann.userId))[key], key).toEqual(see);
			// Saving the same again is no change.
			expect(
				await o.save(admin, { userId: ann.userId }, { [key]: set }),
				key,
			).toBe(false);
			expect(await o.save(ann, {}, { [key]: back }), key).toBe(true);
		}
		expect(await o.read(ann)).toMatchObject({
			name: "Ann Lee",
			signature: "",
			actingAs: "personal",
			inbox: { mailboxId: null, folder: "open" },
		});
		expect(await o.hears(ann, "mail.new", "email", board.id)).toBe(true);
		expect(await o.hears(ann, "mail.assigned", "email", board.id)).toBe(true);
	}));

it("records who changed what, tells the person once and keeps the words out", () =>
	associated(async (kit) => {
		const o = await office(kit);
		const { admin, ann, board } = o;
		const words = "Confidential words of a signature";
		await o.save(
			admin,
			{ userId: ann.userId },
			{
				name: "Ann Secretname",
				signature: words,
				notices: [{ notice: "mail.new", ...off, mailboxId: board.id }],
			},
		);
		await o.save(admin, { userId: ann.userId }, { signature: "Again" });
		const rows = await o.audits(ann.userId);
		expect(rows).toHaveLength(2);
		expect(rows[0]).toMatchObject({ actorType: "user", actorId: admin.userId });
		expect(rows[0].metadata).toMatchObject({
			as: "superuser",
			changes: [
				{ setting: "name" },
				{ setting: "signature" },
				{ setting: "notices", notice: "mail.new", mailboxId: board.id, ...off },
			],
		});
		expect(JSON.stringify(rows)).not.toMatch(/Confidential|Secretname|Again/);
		// One notice for both, in the application only.
		expect(o.told).toHaveLength(1);
		expect(o.told[0]).toMatchObject({
			input: { recipientId: ann.userId, type: "account.managed" },
			channels: [],
		});
		expect(o.told[0].input.body).toContain("Ada Admin changed your settings");
		expect(JSON.stringify(o.told)).not.toMatch(/Confidential|Secretname/);
		const { history } = await o.read(ann);
		expect(history).toHaveLength(2);
		expect(history[1]).toMatchObject({
			by: "Ada Admin",
			self: false,
			as: "superuser",
			changes: expect.arrayContaining([
				{ setting: "notices", notice: "mail.new", mailbox: "Board", ...off },
			]),
		});
		// What the person does is recorded too, and tells nobody.
		await o.save(ann, {}, { signature: "Mine" });
		expect((await o.read(ann)).history[0]).toMatchObject({
			self: true,
			as: "self",
		});
		expect(o.told).toHaveLength(1);
		// Somebody else who changes something is a new notice. By email only for
		// those who asked for it.
		await o.save(
			ann,
			{},
			{ notices: [{ notice: "account.managed", app: true, email: true }] },
		);
		await o.save(
			o.manager,
			{ userId: ann.userId, mailboxId: board.id },
			{ signature: "Third" },
		);
		expect(o.told.map((t) => t.channels)).toEqual([[], ["email"]]);
		expect((await o.read(ann)).history[0]).toMatchObject({
			by: "Mo Manager",
			as: "mailbox",
		});
	}));

it("refuses everybody else, in every new query and change", () =>
	associated(async (kit) => {
		const o = await office(kit);
		const { db, admin, manager, ann, board, pool, stranger } = o;
		const signature = { signature: "x" };
		const mute = (mailboxId?: string): Change => ({
			notices: [{ notice: "mail.new", ...off, mailboxId }],
		});
		const before = await kit.census();
		const refused: [string, () => Promise<unknown>][] = [
			// Nobody without the right, and no administrator for themselves here.
			["person", () => o.save(stranger, { userId: ann.userId }, signature)],
			["manager", () => o.save(manager, { userId: ann.userId }, signature)],
			["own", () => o.save(admin, { userId: admin.userId }, signature)],
			// An administrator has no right on a mailbox by being one.
			[
				"administrator as manager",
				() =>
					o.save(admin, { userId: ann.userId, mailboxId: board.id }, signature),
			],
			// A manager only for the people and the notices of that mailbox.
			[
				"no right there",
				() =>
					o.save(
						manager,
						{ userId: stranger.userId, mailboxId: board.id },
						signature,
					),
			],
			[
				"other mailbox",
				() =>
					o.save(
						manager,
						{ userId: stranger.userId, mailboxId: pool.id },
						signature,
					),
			],
			...(
				[
					{ name: "New" },
					{ actingAs: "every" },
					{ inbox: { mailboxId: null, folder: "open" } },
					mute(),
					mute(pool.id),
					{ notices: [{ mailboxId: pool.id, same: true }] },
					{ ...signature, name: "New" },
				] satisfies Change[]
			).map((values): [string, () => Promise<unknown>] => [
				JSON.stringify(values),
				() =>
					o.save(manager, { userId: ann.userId, mailboxId: board.id }, values),
			]),
			...[
				{ kind: "defaults" },
				{
					kind: "notice",
					notices: ["meeting.reminder"],
					channel: "app",
					on: false,
				},
			].map((change): [string, () => Promise<unknown>] => [
				JSON.stringify(change),
				() =>
					o.all(manager, {
						userIds: [ann.userId],
						mailboxId: board.id,
						change,
					}),
			]),
			[
				"one of several",
				() =>
					o.all(manager, {
						userIds: [ann.userId, stranger.userId],
						mailboxId: board.id,
						change: { kind: "signature", ...signature },
					}),
			],
			[
				"several without the right",
				() =>
					o.all(stranger, {
						userIds: [ann.userId],
						change: { kind: "signature", ...signature },
					}),
			],
			[
				"themselves among several",
				() =>
					o.all(admin, {
						userIds: [ann.userId, admin.userId],
						change: { kind: "defaults" },
					}),
			],
			[
				"defaults",
				() => saveDefaults(db, manager, [{ notice: "mail.new", ...off }]),
			],
			// What the person could not choose either.
			[
				"office not held",
				() =>
					o.save(admin, { userId: stranger.userId }, { actingAs: o.secretary }),
			],
			[
				"mailbox not held",
				() =>
					o.save(
						admin,
						{ userId: ann.userId },
						{ inbox: { mailboxId: pool.id, folder: "open" } },
					),
			],
			[
				"notices not held",
				() => o.save(admin, { userId: ann.userId }, mute(pool.id)),
			],
		];
		for (const [what, work] of refused)
			await expect(work(), what).rejects.toThrow();
		expect(await kit.census()).toEqual(before);

		const ids = [ann.userId];
		for (const who of [manager, stranger]) {
			expect(await readSettings(db, who, { userId: ann.userId })).toBeNull();
			expect(await readSigning(db, who, ids)).toEqual([]);
			expect(await readDefaults(db, who)).toBeNull();
		}
		expect(await readSettings(db, admin, { userId: admin.userId })).toBeNull();
		for (const who of [admin, ann, stranger])
			expect(await mailboxPeople(db, who, board.id)).toEqual([]);
		expect(
			(await mailboxPeople(db, manager, board.id)).map((p) => p.name),
		).toEqual(["Ann Lee"]);

		// Without the second factor, after the right ended, and for a closed
		// account nothing is left.
		const unfinished = await o.person("Una New", ["access.manage"]);
		await db
			.update(s.session)
			.set({ factorVerified: false })
			.where(eq(s.session.id, unfinished.sessionId));
		await expect(
			o.save(unfinished, { userId: ann.userId }, signature),
		).rejects.toThrow();
		await expect(o.save(unfinished, {}, signature)).rejects.toThrow();
		await db
			.update(s.user)
			.set({
				closedAt: new Date(),
				closedAddress: "stan@example.test",
				closedReason: "Left",
			})
			.where(eq(s.user.id, stranger.userId));
		await expect(
			o.save(admin, { userId: stranger.userId }, signature),
		).rejects.toThrow();
		await db
			.update(s.accessGrants)
			.set({ revokedAt: new Date() })
			.where(eq(s.accessGrants.userId, admin.userId));
		await expect(
			o.save(admin, { userId: ann.userId }, signature),
		).rejects.toThrow();
		expect(await readSettings(db, admin, { userId: ann.userId })).toBeNull();
	}));

it("reaches no credential, ballot, consent or proxy", () =>
	associated(async (kit) => {
		const o = await office(kit);
		const { db, admin, ann } = o;
		await db.insert(s.account).values({
			id: randomUUID(),
			accountId: ann.userId,
			providerId: "credential",
			userId: ann.userId,
			password: "fixture-hash",
		});
		await db.insert(s.twoFactor).values({
			id: randomUUID(),
			userId: ann.userId,
			secret: "fixture-key",
			backupCodes: "fixture-codes",
		});
		const account = async () =>
			(await db.select().from(s.user).where(eq(s.user.id, ann.userId)))[0];
		const kept = async () => ({
			accounts: await db.select().from(s.account),
			factors: await db.select().from(s.twoFactor),
			sessions: await db.select().from(s.session),
		});
		const [known, secrets, rows] = [
			await account(),
			await kept(),
			await kit.census(),
		];
		await o.save(
			admin,
			{ userId: ann.userId },
			{
				name: "New Name",
				signature: "x",
				notices: noticeKeys.map((notice) => ({ notice, ...off })),
				actingAs: "every",
				inbox: { mailboxId: o.board.id, folder: "open" },
			},
		);
		await o.all(admin, {
			userIds: [ann.userId, o.stranger.userId],
			change: { kind: "defaults" },
		});
		expect(JSON.stringify(await o.read(admin, ann.userId))).not.toMatch(
			/fixture-/,
		);
		expect(await kept()).toEqual(secrets);
		const after = await account();
		expect(after).toEqual({
			...known,
			name: "New Name",
			updatedAt: after.updatedAt,
		});
		// The only tables that any of this writes to.
		const now = await kit.census();
		expect(
			Object.keys(now)
				.filter((name) => now[name] !== rows[name])
				.sort(),
		).toEqual([
			"audit_event",
			"mail_person",
			"notice_choice",
			"notification",
			"personal_setting",
		]);
	}));

it("starts only new accounts with the defaults, and others when somebody applies them", () =>
	associated(async (kit) => {
		const o = await office(kit);
		const { db, admin, ann, stranger, board, pool } = o;
		const quiet = noticeKeys
			.filter((key) => key.startsWith("mail."))
			.map((notice) => ({ notice, ...off }));
		await saveDefaults(db, admin, quiet);
		expect((await readDefaults(db, admin))?.slice(0, 3)).toEqual(quiet);
		// Nobody who was here hears less, without a choice or with one.
		await o.save(
			ann,
			{},
			{
				notices: [
					{ notice: "mail.new", app: true, email: false, mailboxId: board.id },
				],
			},
		);
		expect(await o.hears(ann, "mail.new", "app", board.id)).toBe(true);
		expect(await o.hears(stranger, "mail.new", "email", pool.id)).toBe(true);

		const invite = async (email: string) => {
			await createRegister(db, async () => {}).apply(admin, {
				kind: "invite",
				name: "Nia New",
				email,
				actions: ["accounting.view"],
			});
			const [row] = await db
				.select({ userId: s.user.id })
				.from(s.user)
				.where(eq(s.user.email, email));
			return { ...row, sessionId: "" };
		};
		const nia = await invite("nia@example.test");
		expect(await o.hears(nia, "mail.new", "app", board.id)).toBe(false);
		expect(await o.hears(nia, "access.review", "email")).toBe(true);
		// A later default leaves the person alone as well.
		await saveDefaults(db, admin, [
			{ notice: "mail.new", app: true, email: true },
		]);
		expect(await o.hears(nia, "mail.new", "app")).toBe(false);
		await saveDefaults(db, admin, quiet);

		const apply = { kind: "defaults" };
		expect(await o.all(admin, { userIds: [ann.userId], change: apply })).toBe(
			1,
		);
		expect(await o.hears(ann, "mail.new", "app", board.id)).toBe(false);
		expect(await o.hears(stranger, "mail.new", "email", pool.id)).toBe(true);
		// Already so for two of the three.
		expect(
			await o.all(admin, {
				userIds: [ann.userId, nia.userId, stranger.userId],
				change: apply,
			}),
		).toBe(1);
		expect(await o.audits(nia.userId)).toHaveLength(0);
		expect(await o.audits(stranger.userId)).toHaveLength(1);
	}));

it("turns a notice for several people, in general and where they chose for a mailbox", () =>
	associated(async (kit) => {
		const o = await office(kit);
		const { admin, manager, ann, stranger, board, pool } = o;
		await o.save(
			ann,
			{},
			{
				notices: [
					{ notice: "mail.new", app: true, email: true, mailboxId: board.id },
				],
			},
		);
		const turn = (on: boolean, channel: Channel) => ({
			kind: "notice",
			notices: ["mail.new"],
			channel,
			on,
		});
		const userIds = [ann.userId, stranger.userId];
		expect(await o.all(admin, { userIds, change: turn(false, "app") })).toBe(2);
		expect(await o.hears(ann, "mail.new", "app", board.id)).toBe(false);
		expect(await o.hears(stranger, "mail.new", "email", pool.id)).toBe(false);
		// A manager turns it on for the one mailbox.
		expect(
			await o.all(manager, {
				userIds: [ann.userId],
				mailboxId: board.id,
				change: turn(true, "email"),
			}),
		).toBe(1);
		expect(await o.hears(ann, "mail.new", "email", board.id)).toBe(true);
		expect(await o.hears(ann, "mail.new", "app")).toBe(false);
		await o.allow(manager, ["view", "reply"], board.id);
		// The manager counts as themselves among the people of the mailbox.
		await o.all(manager, {
			userIds: [manager.userId],
			mailboxId: board.id,
			change: { kind: "signature", signature: "Mo" },
		});
		expect((await o.audits(manager.userId))[0].metadata).toMatchObject({
			as: "self",
		});
		expect(o.told.map((t) => t.input.recipientId)).not.toContain(
			manager.userId,
		);
	}));

it("turns only the email of several people, and only the notice in the application", () =>
	associated(async (kit) => {
		const o = await office(kit);
		const { admin, ann, stranger, board } = o;
		const userIds = [ann.userId, stranger.userId];
		const turn = (on: boolean, channel: string, notices = ["mail.new"]) =>
			o.all(admin, {
				userIds,
				change: { kind: "notice", notices, channel, on },
			});
		const now = async () => [
			await o.hears(ann, "mail.new", "app"),
			await o.hears(ann, "mail.new", "email"),
		];
		await o.save(
			ann,
			{},
			{
				notices: [
					{ notice: "mail.new", app: true, email: true, mailboxId: board.id },
				],
			},
		);
		await turn(false, "email");
		expect(await now()).toEqual([true, false]);
		expect(await o.hears(ann, "mail.new", "app", board.id)).toBe(true);
		expect(await o.hears(ann, "mail.new", "email", board.id)).toBe(false);
		await turn(false, "both");
		expect(await now()).toEqual([false, false]);
		await turn(true, "app");
		expect(await now()).toEqual([true, false]);
		await turn(true, "both");
		expect(await now()).toEqual([true, true]);
		// The email copies the notice, so it does not stay on without it.
		await turn(false, "app");
		expect(await now()).toEqual([false, false]);
		// A notice that only goes out by email has nothing to turn off besides.
		expect(await turn(false, "app", ["forms.review"])).toBe(0);
		expect(await turn(false, "both", ["forms.review"])).toBe(2);
	}));

it("has a signature only for somebody who answers a shared mailbox", () =>
	associated(async (kit) => {
		const o = await office(kit);
		const { db, admin, manager, ann, stranger, board, pool } = o;
		const signature = { signature: "x" };
		const none = "Only somebody who answers";
		const home = await o.person("Hana Home");
		// Reads the mailbox, or manages it, and answers nothing from it.
		const reader = await o.person("Rita Reader");
		await o.allow(reader, ["view"], board.id);
		for (const who of [home, reader, manager]) {
			await expect(o.save(who, {}, signature)).rejects.toThrow(none);
			await expect(
				o.save(admin, { userId: who.userId }, signature),
			).rejects.toThrow(none);
			expect((await o.read(who)).meets).toEqual({ answers: false });
			expect((await o.read(admin, who.userId)).meets.answers).toBe(false);
		}
		await expect(
			o.save(
				manager,
				{ userId: reader.userId, mailboxId: board.id },
				signature,
			),
		).rejects.toThrow(none);
		// One who has none stops the change for all of them.
		const fill = (userIds: string[]) =>
			o.all(admin, { userIds, change: { kind: "signature", ...signature } });
		const before = await kit.census();
		await expect(fill([ann.userId, home.userId])).rejects.toThrow(none);
		expect(await kit.census()).toEqual(before);
		expect(
			(await readSigning(db, admin, [ann.userId, home.userId])).map(
				(p) => p.id,
			),
		).toEqual([ann.userId]);
		// Through an office, and in their own name.
		expect(await fill([ann.userId, stranger.userId])).toBe(2);
		expect((await o.read(ann)).meets.answers).toBe(true);
		expect(
			(await mailboxPeople(db, manager, board.id)).map((p) => [
				p.name,
				p.signs,
			]),
		).toEqual([
			["Ann Lee", true],
			["Rita Reader", false],
		]);
		// Nobody answers a retired mailbox.
		await db
			.update(s.mailboxes)
			.set({ retiredAt: new Date() })
			.where(eq(s.mailboxes.id, pool.id));
		await expect(o.save(stranger, {}, { signature: "y" })).rejects.toThrow(
			none,
		);
	}));

it("shows before it is saved what a message will end with", () =>
	associated(async (kit) => {
		const o = await office(kit);
		const { db, admin, manager, ann, stranger, board, pool } = o;
		const template = "{name}\n{office}\n{association}";
		expect(
			await o.all(admin, {
				userIds: [ann.userId, stranger.userId],
				change: { kind: "signature", signature: template },
			}),
		).toBe(2);
		const { signatureBlock } = await import("../mail/signature");
		const people = await readSigning(db, admin, [ann.userId, stranger.userId]);
		const shown = (id: string) => {
			const end = people.find((p) => p.id === id);
			return end && signatureBlock(template, end.template, end.words);
		};
		const ending = async (who: Actor, mailboxId: string) =>
			(await signatureOf(db, who, mailboxId)).text;
		// Ann signs as the secretary, the other person for nobody.
		expect(shown(ann.userId)).toBe(
			await ending({ ...ann, officeId: o.secretary }, board.id),
		);
		expect(shown(ann.userId)).toContain("Secretary");
		expect(shown(stranger.userId)).toBe(await ending(stranger, pool.id));
		const [inMailbox] = await mailboxPeople(db, manager, board.id);
		expect(
			signatureBlock(inMailbox.signature, inMailbox.template, inMailbox.words),
		).toBe(shown(ann.userId));
		const [own] = (await o.read(ann)).mailboxes;
		expect(signatureBlock(template, own.template, own.words)).toBe(
			shown(ann.userId),
		);
	}));

it("starts a session and the inbox as chosen, and only with what is still held", () =>
	associated(async (kit) => {
		const o = await office(kit);
		const { db, admin, ann, board } = o;
		const treasurer = await o.appoint(ann, "Treasurer", board.id);
		const signIn = async () => {
			const id = randomUUID();
			await db.insert(s.session).values({
				id,
				userId: ann.userId,
				token: randomUUID(),
				expiresAt: new Date(Date.now() + 300000),
			});
			await startSession(db, id, ann.userId);
			return (
				await db
					.select({ officeId: s.sessionOffice.officeId })
					.from(s.sessionOffice)
					.where(eq(s.sessionOffice.sessionId, id))
			).map((row) => row.officeId);
		};
		expect(await signIn()).toEqual([]);
		await o.save(
			admin,
			{ userId: ann.userId },
			{
				actingAs: o.secretary,
				inbox: { mailboxId: board.id, folder: "mine" as never },
			},
		);
		expect(await signIn()).toEqual([o.secretary]);
		expect(await inboxStart(db, ann)).toEqual({
			mailboxId: board.id,
			folder: "mine",
		});
		const end = (officeId: string) =>
			db
				.update(s.officeTerms)
				.set({ endsAt: new Date() })
				.where(
					and(
						eq(s.officeTerms.officeId, officeId),
						isNull(s.officeTerms.endsAt),
					),
				);
		await end(o.secretary);
		expect(await signIn()).toEqual([]);
		expect((await o.read(ann)).actingAs).toBe("personal");
		await o.save(ann, {}, { actingAs: "every" });
		expect(await signIn()).toEqual([null]);
		await end(treasurer);
		expect(await signIn()).toEqual([]);
		expect(await inboxStart(db, ann)).toEqual({
			mailboxId: null,
			folder: "mine",
		});
	}));

it("asks the choice of each person before it reminds of a decision", () =>
	associated(async (kit) => {
		const o = await office(kit);
		const { db, admin } = o;
		await db.update(s.officeTerms).set({ expectedEnd: new Date(1000) });
		const sent: string[][] = [];
		const run = () =>
			remindReviews(
				db,
				async (_, input, channels) => {
					if (input.recipientId === admin.userId) sent.push(channels);
				},
				"https://example.test",
			);
		await o.save(
			admin,
			{},
			{ notices: [{ notice: "access.review", app: true, email: false }] },
		);
		await run();
		expect(sent).toEqual([[]]);
		const quiet = await o.person("Quinn Quiet", ["access.manage"]);
		await o.save(quiet, {}, { notices: [{ notice: "access.review", ...off }] });
		expect(await o.hears(quiet, "access.review", "app")).toBe(false);
	}));

it(
	"keeps what people had turned off when it upgrades",
	() =>
		association(async (kit) => {
			const { db, operator } = kit;
			const [muted, loud] = [await operator([]), await operator([])];
			await db
				.insert(s.mailPeople)
				.values([
					{ userId: muted.userId, notifyNew: false, notifyFollowed: false },
					{ userId: loud.userId },
				]);
			await kit.upgrade();
			const rows = await db.select().from(s.noticeChoices);
			expect(
				rows.map(({ userId, notice, mailboxId, app, email }) => [
					userId,
					notice,
					mailboxId,
					app,
					email,
				]),
			).toEqual(
				expect.arrayContaining([
					[muted.userId, "mail.new", null, false, false],
					[muted.userId, "mail.followed", null, false, false],
				]),
			);
			expect(rows).toHaveLength(2);
			expect(builtIn("mail.new")).toEqual({ app: true, email: true });
		}, "_managed_settings"),
	30000,
);
