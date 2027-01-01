import { randomUUID } from "node:crypto";
import { and, eq, isNull, sql } from "drizzle-orm";
import { expect, it } from "vitest";
import * as s from "#/db/schema";
import { associations } from "#/features/migration/testing";
import { createAssociation } from "../association/association.server";
import { changeHeld } from "../outbound/held.server";
import {
	confirmLimits,
	saveLimits,
	saveShared,
} from "../outbound/limits.server";
import {
	readDefaults,
	readSettings,
	saveDefaults,
	saveSettings,
} from "../personal/personal.server";
import { ruleNames, rules } from "../protection/model";
import { readProtection, saveProtection } from "../protection/settings.server";
import { type Actor, can } from "./access-sql.server";
import {
	type AccountChange,
	changeAccount,
	listAccounts,
} from "./accounts.server";
import { administratorRights, type Level } from "./levels";
import { type Action, actions, type Change } from "./permissions";
import { applyPreset, changePreset } from "./presets.server";
import { createRegister } from "./register.server";

const associated = associations();
const earlier = associations("_administrator_level");
type Kit = Parameters<Parameters<typeof associated>[0]>[0];
const quiet = async () => {};

// A superuser, an Administrator whom the superuser made one, and a homeowner.
async function levels({ db, operator }: Kit) {
	const register = createRegister(db, quiet);
	const person = async (name: string, rights: string[] = []) => {
		const who: Actor = await operator(rights);
		await db.update(s.user).set({ name }).where(eq(s.user.id, who.userId));
		// A moment ago, as for a change that asks to confirm first.
		await db
			.update(s.session)
			.set({ verifiedAt: new Date() })
			.where(eq(s.session.id, who.sessionId));
		return who;
	};
	const chief = await person("Ada Chief", ["access.manage"]);
	const helper = await person("Hal Helper");
	const level = (who: Actor, userId: string, administrator = true) =>
		register.apply(who, { kind: "level", userId, administrator });
	await level(chief, helper.userId);
	const home = await person("Hana Home");
	const held = async (who: Actor) =>
		(
			await db
				.select({ action: s.accessGrants.action })
				.from(s.accessGrants)
				.where(
					and(
						eq(s.accessGrants.userId, who.userId),
						isNull(s.accessGrants.revokedAt),
					),
				)
		)
			.map((row) => row.action)
			.sort();
	const account = (who: Actor, input: AccountChange) =>
		changeAccount(db, who, input, quiet, quiet);
	return { db, register, person, chief, helper, home, level, held, account };
}
// Everything an account can be asked to do for somebody, by what it needs.
const changes = (userId: string): AccountChange[] => [
	{ action: "close", userId, reason: "Left the association" },
	{ action: "reopen", userId, reason: "Came back again" },
	{
		action: "address",
		userId,
		email: `${randomUUID()}@example.test`,
		reason: "Asked by phone",
	},
	{ action: "cancel address", userId },
	{ action: "sign out", userId },
	{ action: "invite", userId },
	{ action: "link", userId },
	{ action: "reset", userId },
];

it("makes a person an Administrator and ends it again, on the record", () =>
	associated(async (kit) => {
		const o = await levels(kit);
		const { db, register, chief, helper, home } = o;
		const grants = await db
			.select()
			.from(s.accessGrants)
			.where(eq(s.accessGrants.userId, helper.userId));
		expect(grants.map((g) => g.action).sort()).toEqual(
			[...administratorRights].sort(),
		);
		for (const grant of grants)
			expect(grant).toMatchObject({
				role: "administrator",
				endsAt: null,
				expectedEnd: null,
				officeId: null,
				mailboxId: null,
				propertyId: null,
			});
		// Nothing that reads mail or money, and no other right at all.
		const [row] = await db
			.select(
				Object.fromEntries(
					actions.map((action) => [action, can(helper, action)]),
				),
			)
			.from(sql`(values(1)) as one`);
		expect(Object.keys(row).filter((action) => row[action])).toEqual([
			...administratorRights,
		]);

		const level = async (who: Actor) =>
			(await register.context(who))?.administration;
		expect([
			await level(chief),
			await level(helper),
			await level(home),
		]).toEqual(["superuser", "administrator", null]);
		await expect(o.level(chief, helper.userId)).rejects.toThrow("already");
		await expect(o.level(chief, chief.userId)).rejects.toThrow("superuser");
		await expect(o.level(chief, home.userId, false)).rejects.toThrow("is not");
		// Only as a whole. The form for single rights does not hand out a part.
		expect(
			await register.apply(chief, {
				kind: "grant",
				role: "administrator",
				userId: home.userId,
				actions: ["accounts.view"],
			}),
		).toBe(false);

		await o.level(chief, helper.userId, false);
		expect(await o.held(helper)).toEqual([]);
		expect(await level(helper)).toBeNull();
		expect(await listAccounts(db, helper)).toBeNull();
		const history = (await readSettings(db, chief, { userId: helper.userId }))
			?.history;
		expect(history?.map(({ text, by }) => [text, by])).toEqual([
			["No longer an Administrator", "Ada Chief"],
			["Made an Administrator", "Ada Chief"],
		]);
	}));

it("gives an Administrator no way to change a right, a limit or a policy", () =>
	associated(async (kit) => {
		const o = await levels(kit);
		const { db, register, chief, helper, home } = o;
		const later = new Date(Date.now() + 86400_000).toISOString();
		const [office] = await db
			.insert(s.offices)
			.values({ title: "Treasurer", kind: "officer" })
			.returning();
		const [box] = await db
			.insert(s.mailboxes)
			.values({ title: "Board", kind: "Board", address: "board@example.test" })
			.returning();
		const [term] = await db
			.insert(s.officeTerms)
			.values({
				officeId: office.id,
				userId: home.userId,
				startsAt: new Date(0),
				expectedEnd: new Date(Date.now() + 1000),
			})
			.returning();
		const [grant] = await db
			.insert(s.accessGrants)
			.values({ officeId: office.id, role: "officer", action: "vendors.view" })
			.returning();
		const [preset] = await db
			.insert(s.officePresets)
			.values({ name: "Books", kind: "officer", actions: ["accounting.view"] })
			.returning();
		const [own] = await db
			.select()
			.from(s.accessGrants)
			.where(eq(s.accessGrants.userId, helper.userId));

		const inputs: { [K in Change["kind"]]: Extract<Change, { kind: K }>[] } = {
			mailbox: [
				{
					kind: "mailbox",
					title: "New",
					category: "Board",
					address: "new@example.test",
					aliases: [],
				} as never,
			],
			retire: [{ kind: "retire", mailboxId: box.id }],
			restore: [{ kind: "restore", mailboxId: box.id }],
			office: [{ kind: "office", title: "Secretary", type: "officer" }],
			term: [home, helper].map(({ userId }) => ({
				kind: "term",
				officeId: office.id,
				userId,
				expectedEnd: later,
			})),
			extend: [{ kind: "extend", termId: term.id, expectedEnd: later }],
			delegate: [
				{
					kind: "delegate",
					termId: term.id,
					grantId: grant.id,
					userId: helper.userId,
					endsAt: later,
				},
			],
			grant: [home, helper].flatMap(({ userId }) => [
				...(
					[
						["access.manage"],
						["accounts.view"],
						["accounting.view"],
					] as Action[][]
				).map((chosen) => ({
					kind: "grant" as const,
					role: "administrator" as const,
					userId,
					actions: chosen,
				})),
				{
					kind: "grant" as const,
					role: "board" as const,
					userId,
					mailboxId: box.id,
					actions: ["mailbox.view" as const],
					expectedEnd: later,
				},
			]),
			review: (["keep", "end"] as const).map((decision) => ({
				kind: "review",
				ids: [grant.id],
				decision,
			})),
			invite: [
				{
					kind: "invite",
					name: "Nia New",
					email: "nia@example.test",
					actions: ["accounting.view"],
				},
			],
			level: [
				{ kind: "level", userId: home.userId, administrator: true },
				{ kind: "level", userId: helper.userId, administrator: false },
				{ kind: "level", userId: chief.userId, administrator: false },
			],
			remind: [{ kind: "remind", userId: home.userId }],
			revoke: [
				{ kind: "revoke", subject: "grant", id: grant.id },
				{ kind: "revoke", subject: "grant", id: own.id },
				{ kind: "revoke", subject: "term", id: term.id },
			],
		};
		const [restriction] = await db.select().from(s.mailRestriction);
		const settings = createAssociation(db);
		const refused: [string, () => Promise<unknown>][] = [
			...Object.values(inputs)
				.flat()
				.map((input): [string, () => Promise<unknown>] => [
					JSON.stringify(input),
					() => register.apply(helper, input),
				]),
			["standard rights", () => register.applyStandard(helper, 1)],
			...(
				[
					{
						kind: "add",
						preset: { name: "P", kind: "officer", actions: ["site.edit"] },
					},
					{ kind: "remove", id: preset.id, revision: 1 },
				] as never[]
			).map((change): [string, () => Promise<unknown>] => [
				"preset",
				() => changePreset(db, helper, change),
			]),
			[
				"apply preset",
				() =>
					applyPreset(db, helper, {
						presetId: preset.id,
						officeId: office.id,
						mailboxIds: [],
						replace: false,
						digest: "x".repeat(64),
					}),
			],
			[
				"limits",
				() =>
					saveLimits(db, helper, {
						revision: restriction.revision,
						limited: false,
						addresses: ["hal@example.test"],
						domains: [],
						officeHolders: true,
						confirmation: "send to everyone",
					}),
			],
			["confirm limits", () => confirmLimits(db, helper, restriction.revision)],
			[
				"shared list",
				() =>
					saveShared(db, helper, { before: [], addresses: ["a@example.test"] }),
			],
			[
				"held mail",
				() =>
					changeHeld(db, helper, { action: "release", ids: [randomUUID()] }),
			],
			[
				"request limits",
				() =>
					saveProtection(db, helper, {
						revision: 0,
						limits: Object.fromEntries(
							ruleNames.map((rule) => [rule, rules[rule].max]),
						),
					} as never),
			],
			[
				"defaults",
				() =>
					saveDefaults(db, helper, [
						{ notice: "mail.new", app: false, email: false },
					]),
			],
			["nomination", () => settings.accept(helper)],
			["association", () => settings.save(helper, {} as never)],
		];
		const before = await kit.census();
		const rows = () =>
			Promise.all([
				db.select().from(s.accessGrants).orderBy(s.accessGrants.id),
				db.select().from(s.officeTerms),
				db.select().from(s.mailRestriction),
				db.select().from(s.mailboxes),
				db.select().from(s.officePresets).orderBy(s.officePresets.id),
				db.select().from(s.association),
				db.select().from(s.protectionSettings),
			]);
		const known = await rows();
		for (const [what, work] of refused) {
			// Refused with an error or an answer that says so.
			const answer = await work().catch(() => ({ ok: false }));
			expect(
				answer === true || (answer as { ok?: boolean })?.ok,
				what,
			).not.toBe(true);
		}
		expect(await kit.census()).toEqual(before);
		expect(await rows()).toEqual(known);
		expect(await register.read(helper)).toBeNull();
		expect(await readDefaults(db, helper)).toBeNull();
		expect(
			await readProtection(db, helper, new Request("http://localhost")),
		).toBeNull();
		expect(await o.held(helper)).toEqual([...administratorRights].sort());
	}));

it("keeps an Administrator away from a superuser, and from how another one signs in", () =>
	associated(async (kit) => {
		const o = await levels(kit);
		const { db, chief, helper, home } = o;
		const other = await o.person("Olga Other");
		await o.level(chief, other.userId);
		// Superuser from next month on, and somebody who was only nominated.
		const next = await o.person("Nils Next");
		await db.insert(s.accessGrants).values({
			userId: next.userId,
			role: "administrator",
			action: "access.manage",
			startsAt: new Date(Date.now() + 86400_000),
		});
		const nominee = await o.person("Nora Nominee");
		await db
			.update(s.association)
			.set({ administratorId: nominee.userId, acceptedAt: null });
		const before = await kit.census();
		for (const [target, text] of [
			[chief, "a superuser"],
			[next, "a superuser"],
			[nominee, "a superuser"],
			[other, "another Administrator"],
		] as const)
			for (const input of changes(target.userId))
				await expect(
					o.account(helper, input),
					`${text} ${input.action}`,
				).rejects.toThrow(text);
		// Their own account is not theirs to help with either.
		for (const input of changes(helper.userId))
			await expect(o.account(helper, input)).rejects.toThrow();
		for (const target of [chief, next, nominee, helper]) {
			const who = { userId: target.userId };
			expect(await readSettings(db, helper, who)).toBeNull();
			await expect(
				saveSettings(db, helper, who, { name: "Renamed" } as never),
			).rejects.toThrow();
		}
		expect(await kit.census()).toEqual(before);
		// The name or a notice of another Administrator is no way to sign in.
		expect(
			await saveSettings(db, helper, { userId: other.userId }, {
				name: "Olga O.",
			} as never),
		).toBe(true);

		const list = await listAccounts(db, helper);
		const row = (who: Actor) =>
			list?.accounts.find((account) => account.id === who.userId);
		const level = (who: Actor): Level | null | undefined => row(who)?.level;
		expect([chief, next, nominee, other, helper, home].map(level)).toEqual([
			"superuser",
			"superuser",
			"superuser",
			"administrator",
			"administrator",
			null,
		]);
		const may = (who: Actor) =>
			Object.entries(row(who)?.can ?? {})
				.filter(([, ok]) => ok)
				.map(([name]) => name)
				.sort();
		expect(may(chief)).toEqual([]);
		expect(may(other)).toEqual(["settings"]);
		expect(may(home)).toEqual(
			["address", "close", "invite", "reset", "sessions", "settings"].sort(),
		);
		expect(list).toMatchObject({ superuser: false });
		expect(row(chief)?.holds).toContain("Superuser");
		expect(row(helper)?.holds).toContain("Administrator");
	}));

it("lets an Administrator change an address only where that gives nobody an office", () =>
	associated(async (kit) => {
		const o = await levels(kit);
		const { db, chief, helper, home } = o;
		const seated = await o.person("Sid Seated", ["accounting.view"]);
		const move = (who: Actor, userId: string, email: string) =>
			o.account(who, {
				action: "address",
				userId,
				email,
				reason: "Asked by phone",
			});
		await db.insert(s.mailboxes).values({
			title: "Board",
			kind: "Board",
			address: "board@example.test",
			aliases: ["Team@example.test"],
		});
		// Everybody who reads the mailbox would have the link, the helper as well.
		for (const shared of ["board@example.test", "team@example.test"]) {
			await expect(move(helper, home.userId, shared)).rejects.toThrow(
				"shared mailbox",
			);
			await move(chief, home.userId, shared);
		}
		await move(helper, home.userId, "hana.new@example.test");
		await move(helper, seated.userId, "sid.new@example.test");
		// Without an authenticator, whoever opens the link could set one up.
		await db
			.update(s.user)
			.set({ twoFactorEnabled: false })
			.where(eq(s.user.id, seated.userId));
		await expect(
			move(helper, seated.userId, "sid.other@example.test"),
		).rejects.toThrow("no authenticator");
		await move(chief, seated.userId, "sid.other@example.test");
		const asked = await db
			.select()
			.from(s.auditEvents)
			.where(
				and(
					eq(s.auditEvents.action, "account.address.request"),
					eq(s.auditEvents.subjectId, home.userId),
				),
			);
		expect(asked.map((e) => (e.metadata as { as: string }).as).sort()).toEqual([
			"administrator",
			"superuser",
			"superuser",
		]);
	}));

it("never leaves the association without a superuser", () =>
	associated(async (kit) => {
		const o = await levels(kit);
		const { db, register, chief } = o;
		const right = async (who: Actor) =>
			(
				await db
					.select({ id: s.accessGrants.id })
					.from(s.accessGrants)
					.where(
						and(
							eq(s.accessGrants.userId, who.userId),
							eq(s.accessGrants.action, "access.manage"),
							isNull(s.accessGrants.revokedAt),
						),
					)
			)[0].id;
		const ends = async (who: Actor) => {
			const id = await right(who);
			// Waits for a decision, as a right from an earlier version can.
			await db
				.update(s.accessGrants)
				.set({
					startsAt: new Date(1000),
					expectedEnd: new Date(Date.now() - 1000),
				})
				.where(eq(s.accessGrants.id, id));
			return [
				() => register.apply(chief, { kind: "revoke", subject: "grant", id }),
				() =>
					register.apply(chief, { kind: "review", ids: [id], decision: "end" }),
			];
		};
		for (const end of await ends(chief))
			await expect(end()).rejects.toThrow("last superuser");
		// Somebody who could not sign in with it does not count.
		const second = await o.person("Sue Second", ["access.manage"]);
		await db
			.update(s.user)
			.set({ twoFactorEnabled: false })
			.where(eq(s.user.id, second.userId));
		for (const end of await ends(chief))
			await expect(end()).rejects.toThrow("last superuser");
		await db
			.update(s.user)
			.set({ twoFactorEnabled: true })
			.where(eq(s.user.id, second.userId));
		for (const end of await ends(chief))
			await expect(end()).rejects.toThrow("Another superuser");
		expect((await listAccounts(db, chief))?.superusers).toBe(2);
		const [revoke] = await ends(second);
		await revoke();
		expect((await listAccounts(db, chief))?.superusers).toBe(1);
		// Two who end each other at the same moment leave one.
		const third = await o.person("Tom Third", ["access.manage"]);
		const [mine, theirs] = [await right(chief), await right(third)];
		const both = await Promise.allSettled([
			register.apply(chief, { kind: "revoke", subject: "grant", id: theirs }),
			register.apply(third, { kind: "revoke", subject: "grant", id: mine }),
		]);
		expect(
			both.filter((r) => r.status === "fulfilled" && r.value === true),
		).toHaveLength(1);
		expect(
			[...(await o.held(chief)), ...(await o.held(third))].filter(
				(action) => action === "access.manage",
			),
		).toHaveLength(1);
	}));

it("closes and reopens, signs out and records each as the help of an Administrator", () =>
	associated(async (kit) => {
		const o = await levels(kit);
		const { db, helper, home } = o;
		const { userId } = home;
		await o.account(helper, { action: "sign out", userId });
		await o.account(helper, { action: "close", userId, reason: "Left town" });
		await o.account(helper, { action: "reopen", userId, reason: "Came back" });
		const events = await db
			.select()
			.from(s.auditEvents)
			.where(eq(s.auditEvents.subjectId, userId))
			.orderBy(s.auditEvents.createdAt);
		expect(events.map((e) => e.action)).toEqual([
			"account.sessions.revoke",
			"account.close",
			"account.reopen",
		]);
		for (const event of events)
			expect(event).toMatchObject({
				actorId: helper.userId,
				metadata: { as: "administrator" },
			});
		const history = (await readSettings(db, helper, { userId }))?.history;
		expect(history?.map(({ by, as }) => [by, as])).toEqual(
			events.map(() => ["Hal Helper", "administrator"]),
		);
		// Somebody with an office keeps it. Only a superuser ends one.
		const seated = await o.person("Sid Seated", ["accounting.view"]);
		await expect(
			o.account(helper, {
				action: "close",
				userId: seated.userId,
				reason: "Left town",
			}),
		).rejects.toThrow("End or reassign");
	}));

it(
	"leaves everybody with exactly the rights they had when it upgrades",
	() =>
		earlier(async (kit) => {
			const { db, operator } = kit;
			await operator(["access.manage"]);
			await operator(["access.manage", "documents.publish"]);
			await operator(["account.recover"]);
			const rows = () =>
				db.select().from(s.accessGrants).orderBy(s.accessGrants.id);
			const before = await rows();
			// Who starts their sessions for themselves on purpose, and who never
			// chose, which the history of the account tells apart.
			const [chose, never, manages] = [
				await operator([]),
				await operator([]),
				await operator(["access.manage"]),
			];
			await db
				.insert(s.personalSettings)
				.values([chose, never, manages].map(({ userId }) => ({ userId })));
			await db.insert(s.auditEvents).values(
				[chose, manages].map(({ userId }) => ({
					id: randomUUID(),
					actorType: "user",
					actorId: userId,
					action: "account.settings",
					subjectType: "user",
					subjectId: userId,
					metadata: { as: "self", changes: [{ setting: "actingAs" }] },
				})),
			);
			expect(before.length).toBeGreaterThan(4);
			await kit.upgrade();
			expect(
				(await rows()).filter(({ userId }) => userId !== manages.userId),
			).toEqual(before);
			const starts = await db.select().from(s.personalSettings);
			expect(
				[chose, never, manages].map(
					({ userId }) => starts.find((row) => row.userId === userId)?.actingAs,
				),
			).toEqual(["homeowner", "personal", "administrator"]);
			// The database itself keeps the level to a person and to the association.
			const person = await operator([]);
			const [office] = await db
				.insert(s.offices)
				.values({ title: "President", kind: "officer" })
				.returning();
			for (const values of [
				{ officeId: office.id, role: "officer" },
				{ userId: person.userId, role: "board" },
				{ userId: person.userId, role: "administrator", mailboxId: "x" },
			])
				await expect(
					db
						.insert(s.accessGrants)
						.values({ ...values, action: "accounts.reset" })
						.execute(),
				).rejects.toThrow();
		}),
	30000,
);
