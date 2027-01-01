import { randomUUID } from "node:crypto";
import { and, eq, inArray, sql } from "drizzle-orm";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { expect, it } from "vitest";
import * as s from "#/db/schema";
import { association, associations } from "../migration/testing";
import { type Actor, can } from "./access.server";
import type { Scope } from "./access-sql.server";
import type { Action } from "./permissions";
import { createRegister } from "./register.server";
import { dueDecisions, remindReviews } from "./review.server";
import { actForOffice } from "./testing";

const associated = associations();
type Kit = Parameters<Parameters<typeof association>[0]>[0];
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
		await expect(decide("end", [own.id])).rejects.toThrow(
			"Another administrator",
		);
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

it("keeps everyone in place through the upgrade and re-opens nothing", () =>
	association(async (kit) => {
		const { db, pool, operator, resident, upgrade, a } = kit;
		await pool.query("update association set timezone='America/Chicago'");
		const board = await operator([]),
			former = await operator([]),
			deputy = await operator([]);
		const office = randomUUID(),
			other = randomUUID();
		await db.insert(s.offices).values([
			{ id: office, title: "Treasurer", kind: "officer" },
			{ id: other, title: "Secretary", kind: "officer" },
		]);
		const [seated, past, removed] = await db
			.insert(s.officeTerms)
			.values([
				{
					officeId: office,
					userId: board.userId,
					startsAt: at(-300),
					endsAt: at(60),
				},
				{
					officeId: office,
					userId: former.userId,
					startsAt: at(-700),
					endsAt: at(-300),
				},
				{
					officeId: other,
					userId: former.userId,
					startsAt: at(-300),
					endsAt: at(60),
					revokedAt: at(-10),
				},
			])
			.returning();
		const grant = {
			role: "officer" as const,
			officeId: office,
			startsAt: at(-300),
		};
		const [dated, ended, standing] = await db
			.insert(s.accessGrants)
			.values([
				{ ...grant, action: "accounting.post", endsAt: at(60) },
				{ ...grant, action: "accounting.correct", endsAt: at(-5) },
				{ ...grant, action: "accounting.view" },
			])
			.returning();
		await db.insert(s.delegations).values({
			grantId: dated.id,
			termId: seated.id,
			userId: deputy.userId,
			startsAt: at(-1),
			endsAt: at(5),
		});
		// A tenant whose lease, and with it every right, ends next year, one who
		// left, and a home that stands empty until a known day.
		const homes = [randomUUID(), randomUUID(), randomUUID()];
		await db.insert(s.properties).values(
			homes.map((id, index) => ({
				id,
				lotId: `${index}`,
				streetAddress: `${index} Maple Hollow`,
				status: "active" as const,
				createdBy: a.userId,
			})),
		);
		const people = [randomUUID(), randomUUID()];
		await db.insert(s.people).values(
			people.map((id) => ({
				id,
				name: "Sample",
				kind: "individual" as const,
				createdBy: a.userId,
			})),
		);
		const link = {
			role: "tenant" as const,
			residence: "unknown" as const,
			startsOn: "2020-01-01",
			createdBy: a.userId,
		};
		const links = [randomUUID(), randomUUID(), randomUUID()];
		await db.insert(s.propertyRelationships).values([
			{
				...link,
				id: links[0],
				propertyId: homes[0],
				personId: people[0],
				endsOn: "2099-06-30",
			},
			{
				...link,
				id: links[1],
				propertyId: homes[1],
				personId: people[1],
				endsOn: "2021-06-30",
			},
			{
				...link,
				id: links[2],
				propertyId: homes[2],
				role: "vacancy",
				endsOn: "2099-06-30",
			},
		]);
		const tenant = await resident(people[0]);
		await db
			.update(s.accessGrants)
			.set({
				endsAt: sql`'2099-06-30'::timestamp at time zone 'America/Chicago'`,
			})
			.where(eq(s.accessGrants.userId, tenant.userId));

		await upgrade();

		const terms = await db.select().from(s.officeTerms);
		const term = (id: string) => terms.find((row) => row.id === id);
		expect(term(seated.id)).toMatchObject({
			endsAt: null,
			expectedEnd: seated.endsAt,
		});
		for (const row of [past, removed])
			expect(term(row.id)).toMatchObject({
				endsAt: row.endsAt,
				revokedAt: row.revokedAt,
			});
		const grants = await db.select().from(s.accessGrants);
		const right = (id: string) => grants.find((row) => row.id === id);
		expect(right(dated.id)).toMatchObject({
			endsAt: null,
			expectedEnd: dated.endsAt,
		});
		expect(right(ended.id)).toMatchObject({
			endsAt: ended.endsAt,
			expectedEnd: null,
		});
		expect(right(standing.id)).toMatchObject({
			endsAt: null,
			expectedEnd: null,
		});
		// The relationship carries the date, so this right needs no review.
		expect(grants.find((row) => row.userId === tenant.userId)).toMatchObject({
			endsAt: null,
			expectedEnd: null,
		});
		const homesAfter = await db.select().from(s.propertyRelationships);
		const dates = Object.fromEntries(
			homesAfter.map((row) => [row.id, [row.endsOn, row.expectedEnd]]),
		);
		expect(dates).toEqual({
			[links[0]]: [null, "2099-06-30"],
			[links[1]]: ["2021-06-30", null],
			[links[2]]: ["2099-06-30", null],
		});
		const [delegation] = await db.select().from(s.delegations);
		expect(delegation.endsAt?.getTime()).toBeLessThan(at(6).getTime());

		const { chief, allowed, sit } = await setup(kit);
		await sit(board, office);
		await sit(deputy, office);
		for (const who of [board, deputy])
			expect(await allowed(who, "accounting.post")).toBe(true);
		expect(await allowed(board, "accounting.correct")).toBe(false);
		expect(await actForOffice(db, former, office)).toBe(false);
		expect(await actForOffice(db, former, other)).toBe(false);
		expect(await allowed(tenant, "home.view", { propertyId: homes[0] })).toBe(
			true,
		);
		// The old end of the seat is not here yet. The right is to be looked at.
		const due = await dueDecisions(db, chief);
		expect(due.seats).toEqual([]);
		expect(due.rights).toEqual([{ holder: "Treasurer", count: 1 }]);
		const [event] = await db
			.select()
			.from(s.auditEvents)
			.where(eq(s.auditEvents.action, "access.standing"));
		expect(event.metadata).toEqual({
			terms: 1,
			residentRights: 1,
			rightsToReview: 1,
			relationships: 1,
		});
	}, "_standing_access"));

it("drops the tables of removed features only when they are empty", () =>
	association(async ({ db, pool, upgrade, census }) => {
		await pool.query(
			"insert into organization(id,name,slug,created_at) values ('1','Sample','sample',now())",
		);
		const before = await census();
		await expect(upgrade()).rejects.toMatchObject({
			cause: { message: expect.stringContaining("organization") },
		});
		// The whole upgrade is one transaction, so nothing of it remains.
		expect(await census()).toEqual(before);
		const columns = `select count(*)::int as n from information_schema.columns
 where table_schema='public' and (table_name,column_name) in (('session','active_organization_id'),('office_term','expected_end'))`;
		expect((await pool.query(columns)).rows).toEqual([{ n: 1 }]);
		await pool.query("delete from organization");
		await migrate(db, { migrationsFolder: "drizzle" });
		expect((await pool.query(columns)).rows).toEqual([{ n: 1 }]);
		const { rows } = await pool.query(
			"select count(*)::int as n from information_schema.tables where table_schema='public' and table_name ~ '^(apikey|organization|member|invitation|feature_flag|invoice_ninja|medusa|file_ui)'",
		);
		expect(rows).toEqual([{ n: 0 }]);
	}, "_standing_access"));
