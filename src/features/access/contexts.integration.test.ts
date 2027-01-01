import { randomUUID } from "node:crypto";
import { eq, sql } from "drizzle-orm";
import { expect, it } from "vitest";
import * as s from "#/db/schema";
import { associations } from "../migration/testing";
import { readActor } from "./access.server";
import { type Actor, can } from "./access-sql.server";
import { type Context, contextName } from "./contexts";
import { startSession } from "./contexts.server";
import { administratorRights } from "./levels";
import { createRegister } from "./register.server";

const associated = associations();
const earlier = associations("_contexts_and_mail_searches");
type Kit = Parameters<Parameters<typeof associated>[0]>[0];

// Somebody with a home, a right of their own and two offices.
async function everything({ db, operator }: Kit) {
	const who = await operator(["access.manage"]);
	const offices = await db
		.insert(s.offices)
		.values([
			{ title: "Secretary", kind: "officer" },
			{ title: "Treasurer", kind: "officer" },
			{ title: "President", kind: "officer" },
		])
		.returning();
	const [secretary, treasurer, president] = offices.map((office) => office.id);
	await db.insert(s.officeTerms).values(
		[secretary, treasurer].map((officeId) => ({
			officeId,
			userId: who.userId,
			startsAt: new Date(0),
		})),
	);
	const [home] = await db
		.insert(s.properties)
		.values({
			id: randomUUID(),
			lotId: "001",
			section: "",
			status: "active",
			streetAddress: "1 Maple Court",
			createdBy: who.userId,
		})
		.returning();
	await db.insert(s.accessGrants).values([
		{ officeId: secretary, role: "officer", action: "documents.correct" },
		{ officeId: treasurer, role: "officer", action: "accounting.view" },
		{ officeId: president, role: "officer", action: "site.publish" },
		{
			userId: who.userId,
			role: "owner",
			action: "home.view",
			propertyId: home.id,
		},
	]);
	return { who, secretary, treasurer, president };
}

it("offers each person what they have and nothing else", () =>
	associated(async (kit) => {
		const { db, operator } = kit;
		const register = createRegister(db);
		const { who } = await everything(kit);
		const offered = async (actor: { userId: string; sessionId: string }) =>
			Object.keys((await register.context(actor)).rights).sort();
		expect(await offered(who)).toEqual(["administrator", "board", "homeowner"]);

		const nobody = await operator([]);
		expect(await offered(nobody)).toEqual([]);
		expect(await register.context(nobody)).toMatchObject({
			context: "homeowner",
			actions: [],
			administration: null,
		});
		expect(await register.selectContext(nobody, "board")).toBe(false);
		expect(await register.selectContext(nobody, "administrator")).toBe(false);
		expect(
			await db
				.select()
				.from(s.sessionOffice)
				.where(eq(s.sessionOffice.sessionId, nobody.sessionId)),
		).toEqual([]);

		// An ended term takes the context away at once.
		const officer = await operator([]);
		const [office] = await db
			.insert(s.offices)
			.values({ title: "Director", kind: "committee" })
			.returning();
		await db.insert(s.officeTerms).values({
			officeId: office.id,
			userId: officer.userId,
			startsAt: new Date(0),
		});
		expect(await offered(officer)).toEqual(["board"]);
		await db
			.update(s.officeTerms)
			.set({ endsAt: sql`now()-interval '1 second'` })
			.where(eq(s.officeTerms.userId, officer.userId));
		expect(await offered(officer)).toEqual([]);
		expect(await register.selectContext(officer, "board")).toBe(false);
	}));

it("works as a board member, a homeowner or an administrator", () =>
	associated(async (kit) => {
		const { db } = kit;
		const register = createRegister(db);
		const { who } = await everything(kit);
		const ok = async (actor: Actor, a: string) =>
			(await db.select({ ok: can(actor, a) }).from(sql`(values(1)) as one`))[0]
				.ok;
		expect(await register.context(who)).toMatchObject({
			context: "administrator",
			administration: "superuser",
			actions: ["access.manage"],
		});

		// All offices in force together, and never one the person does not hold.
		expect(await register.selectContext(who, "board")).toBe(true);
		expect(
			(
				await db
					.select()
					.from(s.sessionOffice)
					.where(eq(s.sessionOffice.sessionId, who.sessionId))
			)[0],
		).toMatchObject({ officeId: null });
		const board = await readActor(db, who);
		expect(await ok(board, "documents.correct")).toBe(true);
		expect(await ok(board, "accounting.view")).toBe(true);
		expect(await ok(board, "site.publish")).toBe(false);
		expect(await ok(board, "access.manage")).toBe(false);
		expect(await register.context(board)).toMatchObject({
			context: "board",
			actions: ["accounting.view", "documents.correct"],
		});

		expect(await register.selectContext(board, "homeowner")).toBe(true);
		expect(await readActor(db, who)).toEqual(who);
		expect(await register.context(who)).toMatchObject({
			context: "homeowner",
			actions: ["home.view"],
		});
		// What the screens show changed. The account holds the same rights.
		expect(await ok(who, "access.manage")).toBe(true);
		expect(await ok(who, "documents.correct")).toBe(false);

		expect(await register.selectContext(who, "administrator")).toBe(true);
		expect(await register.context(who)).toMatchObject({
			context: "administrator",
		});
	}));

it("starts a session as the person chose, or as what they are", () =>
	associated(async (kit) => {
		const { db, operator } = kit;
		const register = createRegister(db);
		const [office] = await db
			.insert(s.offices)
			.values({ title: "Director", kind: "committee" })
			.returning();
		const [home] = await db
			.insert(s.properties)
			.values({
				id: randomUUID(),
				lotId: "002",
				section: "",
				status: "active",
				streetAddress: "2 Maple Court",
				createdBy: (await operator(["access.manage"])).userId,
			})
			.returning();
		const person = async (has: {
			office?: true;
			home?: true;
			rights?: readonly string[];
		}) => {
			const { userId } = await operator([...(has.rights ?? [])] as never);
			if (has.office)
				await db
					.insert(s.officeTerms)
					.values({ officeId: office.id, userId, startsAt: new Date(0) });
			if (has.home)
				await db.insert(s.accessGrants).values({
					userId,
					role: "owner",
					action: "home.view",
					propertyId: home.id,
				});
			return userId;
		};
		const signIn = async (userId: string) => {
			const sessionId = randomUUID();
			await db.insert(s.session).values({
				id: sessionId,
				userId,
				token: randomUUID(),
				expiresAt: new Date(Date.now() + 300000),
				factorVerified: true,
			});
			await startSession(db, sessionId, userId);
			const actor = await readActor(db, { userId, sessionId });
			const { context, administration } = await register.context(actor);
			return contextName(context, administration);
		};
		const choose = (userId: string, actingAs: "every" | Context) =>
			db
				.insert(s.personalSettings)
				.values({ userId, actingAs } as never)
				.onConflictDoUpdate({
					target: s.personalSettings.userId,
					set: { actingAs } as never,
				});
		const home_ = { home: true } as const;

		const director = await person({ office: true, ...home_ });
		expect(await signIn(director)).toBe("Board member");
		// A record for another setting is no choice.
		await db.insert(s.personalSettings).values({ userId: director });
		expect(await signIn(director)).toBe("Board member");
		await choose(director, "homeowner");
		expect(await signIn(director)).toBe("Homeowner");
		// Nobody starts as something they do not have.
		await choose(director, "administrator");
		expect(await signIn(director)).toBe("Board member");

		const helper = await person({
			office: true,
			...home_,
			rights: administratorRights,
		});
		expect(await signIn(helper)).toBe("Board member");
		for (const [choice, name] of [
			["administrator", "Administrator"],
			["homeowner", "Homeowner"],
			["every", "Board member"],
		] as const) {
			await choose(helper, choice);
			expect(await signIn(helper)).toBe(name);
		}
		await db
			.update(s.officeTerms)
			.set({ endsAt: sql`now()-interval '1 second'` })
			.where(eq(s.officeTerms.userId, helper));
		expect(await signIn(helper)).toBe("Homeowner");

		expect(await signIn(await person(home_))).toBe("Homeowner");
		expect(await signIn(await person({}))).toBe("Homeowner");
		expect(await signIn(await person({ rights: administratorRights }))).toBe(
			"Administrator",
		);
		expect(await signIn(await person({ rights: ["accounting.view"] }))).toBe(
			"Personal rights",
		);
		const all = { rights: ["access.manage"] };
		expect(await signIn(await person(all))).toBe("Superuser");
		expect(await signIn(await person({ ...all, office: true, ...home_ }))).toBe(
			"Superuser",
		);
	}));

it("moves a session that acted for one office to all of them", () =>
	earlier(async ({ db, operator, upgrade }) => {
		const one = await operator([]),
			all = await operator([]),
			personal = await operator([]);
		const [office] = await db
			.insert(s.offices)
			.values({ title: "Secretary", kind: "officer" })
			.returning();
		await db.insert(s.sessionOffice).values([
			{ sessionId: one.sessionId, officeId: office.id },
			{ sessionId: all.sessionId, officeId: null },
		]);
		await db.insert(s.personalSettings).values([
			{ userId: one.userId, actingAs: "office", officeId: office.id },
			{ userId: personal.userId, actingAs: "personal" },
		]);
		await upgrade();
		const starts = await db.select().from(s.personalSettings);
		expect(starts.find((row) => row.userId === one.userId)).toMatchObject({
			actingAs: "every",
			officeId: null,
		});
		expect(starts.find((row) => row.userId === personal.userId)).toMatchObject({
			actingAs: "personal",
		});
		const rows = await db.select().from(s.sessionOffice);
		expect(rows.map((row) => [row.sessionId, row.officeId]).sort()).toEqual(
			[
				[one.sessionId, null],
				[all.sessionId, null],
			].sort(),
		);
		expect(
			await db
				.select({ home: s.session.asHomeowner })
				.from(s.session)
				.where(eq(s.session.id, personal.sessionId)),
		).toEqual([{ home: false }]);
	}));

it("keeps a search for the person who saved it", () =>
	associated(async ({ db, operator }) => {
		const { inbox, act } = await import("../mail/inbox.server");
		const clerk = await operator([]),
			other = await operator([]);
		const [box] = await db
			.insert(s.mailboxes)
			.values({
				title: "Office",
				kind: "Board",
				address: "office@example.test",
			})
			.returning();
		await db.insert(s.accessGrants).values(
			[clerk, other].map(({ userId }) => ({
				userId,
				role: "administrator" as const,
				action: "mailbox.view" as const,
				mailboxId: box.id,
			})),
		);
		const [thread] = await db
			.insert(s.mailThreads)
			.values({
				mailboxId: box.id,
				subject: "Gate",
				tags: ["gate", "repairs"],
			})
			.returning();
		await db.insert(s.mailMessages).values({
			mailboxId: box.id,
			threadId: thread.id,
			headerId: `<${randomUUID()}@example.test>`,
			subject: "Gate",
			sender: "owner@example.test",
			recipients: [box.address],
			body: "The gate is broken.",
			status: "received",
			receivedAt: new Date(),
		});
		const base = { q: "", view: "open" as const, page: 0 };
		const read = await inbox(db, clerk, { ...base, tag: "gate" });
		expect(read.rows.map((row) => row.id)).toEqual([thread.id]);
		expect(read.tags).toEqual([
			{ tag: "gate", n: 1 },
			{ tag: "repairs", n: 1 },
		]);
		expect((await inbox(db, clerk, { ...base, tag: "pool" })).rows).toEqual([]);

		await act(db, clerk, {
			kind: "keepSearch",
			name: "Gate",
			within: { q: "", view: "unassigned", tag: "gate", mailboxId: box.id },
		});
		const [kept] = (await inbox(db, clerk, base)).searches;
		expect(kept).toMatchObject({ name: "Gate", view: "unassigned" });
		expect((await inbox(db, other, base)).searches).toEqual([]);
		// Somebody else cannot remove it, and it cannot name a mailbox that the
		// person may not read.
		await act(db, other, { kind: "dropSearch", searchId: kept.id });
		expect((await inbox(db, clerk, base)).searches).toHaveLength(1);
		const stranger = await operator([]);
		await expect(
			act(db, stranger, {
				kind: "keepSearch",
				name: "Gate",
				within: { q: "", view: "open", mailboxId: box.id },
			}),
		).rejects.toThrow();
		await act(db, clerk, { kind: "dropSearch", searchId: kept.id });
		expect((await inbox(db, clerk, base)).searches).toEqual([]);
	}));
