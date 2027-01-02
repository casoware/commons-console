import { randomUUID } from "node:crypto";
import { and, eq, inArray } from "drizzle-orm";
import { expect, it } from "vitest";
import * as s from "#/db/schema";
import { associations } from "../migration/testing";
import { type Actor, can } from "./access.server";
import type { Scope } from "./access-sql.server";
import type { Action } from "./permissions";
import { createRegister } from "./register.server";
import { dueDecisions, remindReviews } from "./review.server";
import { actForOffice } from "./testing";

const associated = associations();
type Kit = Parameters<Parameters<typeof associated>[0]>[0];
const day = 86400000;
const at = (days: number) => new Date(Date.now() + days * day);
const iso = (days: number) => at(days).toISOString();

async function setup({ db, operator }: Kit) {
	const register = createRegister(db);
	const chief = await operator(["access.manage"]);
	const allowed = async (who: Actor, action: string, scope?: Scope) =>
		(await db.select({ ok: can(who, action, scope) }).from(s.association))[0]
			.ok;
	const office = async (
		title: string,
		actions: Action[] = [],
		type: "officer" | "committee" = "officer",
	) => {
		await register.apply(chief, { kind: "office", title, type });
		const [{ id }] = await db
			.select({ id: s.offices.id })
			.from(s.offices)
			.where(eq(s.offices.title, title));
		if (actions.length)
			await register.apply(chief, {
				kind: "grant",
				role: type,
				officeId: id,
				actions,
			});
		return id;
	};
	const appoint = (
		officeId: string,
		who: Actor,
		more: { startsAt?: string; replaces?: string } = {},
	) =>
		register.apply(chief, {
			kind: "term",
			officeId,
			userId: who.userId,
			expectedEnd: iso(400),
			...more,
		});
	const terms = (officeId: string) =>
		db
			.select()
			.from(s.officeTerms)
			.where(eq(s.officeTerms.officeId, officeId))
			.orderBy(s.officeTerms.startsAt);
	// The expected end of a term, or of all its rights, has come.
	const pass = (officeId: string) =>
		db
			.update(s.officeTerms)
			.set({ startsAt: at(-400), expectedEnd: at(-1) })
			.where(eq(s.officeTerms.officeId, officeId));
	const sit = async (who: Actor, officeId: string) => {
		expect(await actForOffice(db, who, officeId)).toBe(true);
		who.officeId = officeId;
	};
	return { register, chief, allowed, office, appoint, terms, pass, sit };
}

it("keeps an office and its rights past the expected end until a person ends the term", () =>
	associated(async (kit) => {
		const { db, operator } = kit;
		const { register, chief, allowed, office, appoint, terms, pass, sit } =
			await setup(kit);
		const holder = await operator([]),
			deputy = await operator([]);
		const officeId = await office("Treasurer", ["accounting.post"]);
		await appoint(officeId, holder);
		await sit(holder, officeId);
		expect((await dueDecisions(db, chief)).seats).toEqual([]);

		await pass(officeId);
		expect(await allowed(holder, "accounting.post")).toBe(true);
		expect(await actForOffice(db, holder, officeId)).toBe(true);
		expect((await register.context(holder)).actions).toContain(
			"accounting.post",
		);
		const [term] = await terms(officeId);
		expect((await register.read(chief))?.appointments).toMatchObject([
			{ id: term.id, active: true, due: true },
		]);
		expect((await dueDecisions(db, chief)).seats).toMatchObject([
			{ id: term.id, office: "Treasurer" },
		]);
		// Nobody else is told.
		expect(await dueDecisions(db, holder)).toEqual({
			seats: [],
			rights: [],
			homes: [],
			here: false,
		});
		// An administrator who acts for an office is told too, and that the
		// decision belongs to their personal account.
		const second = await office("Secretary", []);
		await appoint(second, chief);
		const acting = { ...chief };
		await sit(acting, second);
		expect(await allowed(acting, "access.manage")).toBe(false);
		expect(await dueDecisions(db, acting)).toMatchObject({
			seats: [{ id: term.id }],
			here: false,
		});
		await register.selectContext(acting, "homeowner");

		// A delegation has an end that somebody chose for one absence.
		const [grant] = await db
			.select()
			.from(s.accessGrants)
			.where(eq(s.accessGrants.officeId, officeId));
		const absence = {
			kind: "delegate" as const,
			userId: deputy.userId,
			termId: term.id,
			grantId: grant.id,
		};
		expect(await register.apply(chief, { ...absence, endsAt: iso(7) })).toBe(
			true,
		);
		await sit(deputy, officeId);
		expect(await allowed(deputy, "accounting.post")).toBe(true);
		await db
			.update(s.delegations)
			.set({ startsAt: at(-7), endsAt: new Date(Date.now() - 1000) });
		expect(await allowed(deputy, "accounting.post")).toBe(false);
		await db.update(s.delegations).set({ endsAt: at(7) });

		await expect(
			register.apply(chief, {
				kind: "extend",
				termId: term.id,
				expectedEnd: iso(-2),
			}),
		).rejects.toThrow("after today");
		await register.apply(chief, {
			kind: "extend",
			termId: term.id,
			expectedEnd: iso(365),
		});
		expect((await dueDecisions(db, chief)).seats).toEqual([]);
		expect(await allowed(holder, "accounting.post")).toBe(true);

		// Ending it takes effect at once, for the deputy too.
		await pass(officeId);
		expect(
			await register.apply(chief, {
				kind: "revoke",
				subject: "term",
				id: term.id,
			}),
		).toBe(true);
		for (const who of [holder, deputy]) {
			expect(await allowed(who, "accounting.post")).toBe(false);
			expect(await actForOffice(db, who, officeId)).toBe(false);
		}
		expect((await dueDecisions(db, chief)).seats).toEqual([]);
		await expect(
			register.apply(chief, {
				kind: "extend",
				termId: term.id,
				expectedEnd: iso(365),
			}),
		).rejects.toThrow("has ended");
	}));

it("hands an office to a successor, and back when that one never starts", () =>
	associated(async (kit) => {
		const { db, operator } = kit;
		const { register, chief, allowed, office, appoint, terms, pass, sit } =
			await setup(kit);
		const [first, second, third] = [
			await operator([]),
			await operator([]),
			await operator([]),
		];
		const officeId = await office("Secretary", ["documents.correct"]);
		await appoint(officeId, first);
		await sit(first, officeId);
		await pass(officeId);
		const [term] = await terms(officeId);
		await expect(appoint(officeId, second)).rejects.toThrow(
			"holds this position",
		);

		// A successor from next month: the present holder stays until then.
		await appoint(officeId, second, { startsAt: iso(30), replaces: term.id });
		const [before, next] = await terms(officeId);
		expect(before.endsAt).toEqual(next.startsAt);
		expect(next.replacesId).toBe(term.id);
		expect(await allowed(first, "documents.correct")).toBe(true);
		expect(await actForOffice(db, second, officeId)).toBe(false);
		// The successor withdraws, so nothing ends next month.
		await register.apply(chief, {
			kind: "revoke",
			subject: "term",
			id: next.id,
		});
		expect((await terms(officeId))[0].endsAt).toBeNull();

		await appoint(officeId, third, { replaces: term.id });
		expect(await allowed(first, "documents.correct")).toBe(false);
		await sit(third, officeId);
		expect(await allowed(third, "documents.correct")).toBe(true);

		// A committee has several members and one of them can hand over.
		const committee = await office("Garden", ["forms.review"], "committee");
		await appoint(committee, first);
		await appoint(committee, second);
		const seats = await terms(committee);
		expect(seats.every((seat) => !seat.endsAt)).toBe(true);
		await appoint(committee, third, { replaces: seats[0].id });
		await sit(second, committee);
		expect(await allowed(second, "forms.review")).toBe(true);
	}));

it("stops a right by itself only when a person chose that end", () =>
	associated(async (kit) => {
		const { db, operator } = kit;
		const { register, chief, allowed } = await setup(kit);
		const counter = await operator([]),
			books = await operator([]);
		const give = (who: Actor, action: Action, more = {}) =>
			register.apply(chief, {
				kind: "grant",
				role: "accountant",
				userId: who.userId,
				actions: [action],
				...more,
			});
		await give(counter, "accounting.view", { endsAt: iso(2) });
		await give(books, "accounting.view");
		expect(await allowed(counter, "accounting.view")).toBe(true);
		await db
			.update(s.accessGrants)
			.set({ startsAt: at(-3) })
			.where(inArray(s.accessGrants.userId, [counter.userId, books.userId]));
		await db
			.update(s.accessGrants)
			.set({ endsAt: new Date(Date.now() - 1000) })
			.where(eq(s.accessGrants.userId, counter.userId));
		expect(await allowed(counter, "accounting.view")).toBe(false);
		expect(await allowed(books, "accounting.view")).toBe(true);
		const open = await db
			.select({
				endsAt: s.accessGrants.endsAt,
				expectedEnd: s.accessGrants.expectedEnd,
			})
			.from(s.accessGrants)
			.where(eq(s.accessGrants.userId, books.userId));
		expect(open).toEqual([{ endsAt: null, expectedEnd: null }]);
	}));

it("lists the rights of an earlier version until somebody keeps or ends them", () =>
	associated(async (kit) => {
		const { db, operator } = kit;
		const { register, chief, allowed } = await setup(kit);
		const books = await operator([]);
		const director = await operator([]);
		const rows = await db
			.insert(s.accessGrants)
			.values([
				...["accounting.view", "accounting.export", "vendors.view"].map(
					(action) => ({
						userId: books.userId,
						role: "accountant" as const,
						action,
						expectedEnd: at(90),
					}),
				),
				{
					userId: director.userId,
					role: "board" as const,
					action: "voting.view",
					expectedEnd: at(90),
				},
			])
			.returning();
		// A board term is not due before its end, the others are at once.
		expect((await dueDecisions(db, chief)).rights).toMatchObject([
			{ count: 3 },
		]);
		const [keep, later, now, seat] = rows.map((row) => row.id);
		const decide = (
			decision: "keep" | "end",
			ids: string[],
			more: { endsAt?: string; expectedEnd?: string } = {},
		) => register.apply(chief, { kind: "review", decision, ids, ...more });
		await decide("keep", [keep]);
		await decide("end", [later], { endsAt: iso(5) });
		await decide("end", [now]);
		expect(await allowed(books, "accounting.view")).toBe(true);
		expect(await allowed(books, "accounting.export")).toBe(true);
		expect(await allowed(books, "vendors.view")).toBe(false);
		const left = await db
			.select()
			.from(s.accessGrants)
			.where(eq(s.accessGrants.userId, books.userId));
		expect(left.filter((g) => g.expectedEnd && !g.revokedAt)).toEqual([]);
		expect(left.find((g) => g.id === later)?.endsAt).toBeTruthy();
		await expect(decide("keep", [keep])).rejects.toThrow("already");

		await db
			.update(s.accessGrants)
			.set({ startsAt: at(-400), expectedEnd: at(-1) })
			.where(eq(s.accessGrants.id, seat));
		expect(await allowed(director, "voting.view")).toBe(true);
		expect((await dueDecisions(db, chief)).rights).toMatchObject([
			{ count: 1 },
		]);
		await expect(decide("keep", [seat])).rejects.toThrow("expected end");
		await decide("keep", [seat], { expectedEnd: iso(300) });
		expect((await dueDecisions(db, chief)).rights).toEqual([]);

		// Nobody loses the register by accident.
		const [own] = await db
			.update(s.accessGrants)
			.set({ expectedEnd: at(1) })
			.where(
				and(
					eq(s.accessGrants.userId, chief.userId),
					eq(s.accessGrants.action, "access.manage"),
				),
			)
			.returning();
		await expect(decide("end", [own.id])).rejects.toThrow("last superuser");
	}));

it("reminds the people who can decide once a month and changes no access", () =>
	associated(async (kit) => {
		const { db, operator, a } = kit;
		const { chief, allowed, office, appoint, pass, sit } = await setup(kit);
		const holder = await operator([]);
		const officeId = await office("President", ["meetings.manage"]);
		await appoint(officeId, holder);
		await sit(holder, officeId);
		const home = randomUUID(),
			tenant = randomUUID();
		await db.insert(s.properties).values({
			id: home,
			lotId: "1",
			streetAddress: "1 Maple Hollow",
			status: "active",
			createdBy: a.userId,
		});
		await db.insert(s.people).values({
			id: tenant,
			name: "Sample Tenant",
			kind: "individual",
			createdBy: a.userId,
		});
		await db.insert(s.propertyRelationships).values({
			id: randomUUID(),
			propertyId: home,
			personId: tenant,
			role: "tenant",
			residence: "unknown",
			startsOn: "2020-01-01",
			expectedEnd: "2024-12-31",
			createdBy: a.userId,
		});
		let sent: [string, string][] = [];
		const run = async () => {
			sent = [];
			await remindReviews(
				db,
				async (_, input) => {
					expect(input.body).not.toMatch(/Sample|President|Maple/);
					sent.push([input.type, input.recipientId]);
				},
				"https://example.test",
			);
			return sent;
		};
		// The roster belongs to the operator, the register to the administrator.
		expect(await run()).toEqual([["properties.review", a.userId]]);
		await pass(officeId);
		expect(await run()).toEqual([["access.term", chief.userId]]);
		expect(await run()).toEqual([]);
		await db.update(s.officeTerms).set({ remindedAt: at(-31) });
		expect(await run()).toEqual([["access.term", chief.userId]]);
		expect(await allowed(holder, "meetings.manage")).toBe(true);
		expect((await dueDecisions(db, a)).homes).toMatchObject([
			{ propertyId: home, role: "tenant" },
		]);
	}));
