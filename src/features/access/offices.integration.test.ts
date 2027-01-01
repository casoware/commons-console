import { randomUUID } from "node:crypto";
import { and, eq, inArray, sql } from "drizzle-orm";
import { expect, it } from "vitest";
import * as s from "#/db/schema";
import { postEntry } from "../accounting/journal.server";
import { associations } from "../migration/testing";
import { readActor } from "./access.server";
import { type Actor, can, canQueued, under } from "./access-sql.server";
import { createRegister } from "./register.server";
import { actForOffice } from "./testing";

const association = associations();
const earlier = associations("0063_small_board");
type Kit = Parameters<Parameters<typeof association>[0]>[0];
type Person = { userId: string; sessionId: string };
const ago = sql`now()-interval '1 day'`;

async function board({ db, operator }: Kit) {
	// Two offices. Finance posts, and a seat on the board approves and reviews.
	const offices: Record<string, string> = {};
	for (const [title, actions] of Object.entries({
		Treasurer: [
			"accounting.view",
			"accounting.post",
			"accounting.correct",
			"vendors.view",
		],
		"Director, seat 2": ["accounting.view", "accounting.approve"],
		Secretary: ["properties.view", "forms.review"],
	})) {
		const [office] = await db
			.insert(s.offices)
			.values({ title, kind: "officer" })
			.returning();
		offices[title] = office.id;
		await db.insert(s.accessGrants).values(
			actions.map((action) => ({
				role: "officer",
				action,
				officeId: office.id,
			})),
		);
	}
	const appoint = async (person: Person, title: string) =>
		(
			await db
				.insert(s.officeTerms)
				.values({
					officeId: offices[title],
					userId: person.userId,
					startsAt: ago,
				})
				.returning()
		)[0].id;
	const person = await operator([]);
	const terms = {
		treasurer: await appoint(person, "Treasurer"),
		director: await appoint(person, "Director, seat 2"),
	};
	await db
		.insert(s.sessionOffice)
		.values({ sessionId: person.sessionId, officeId: null });
	const yes = async (rule: ReturnType<typeof can>) =>
		(await db.select({ ok: rule }).from(sql`(values(1)) as t`))[0].ok;
	const held = async (actor: Actor) => {
		const list = ["accounting.post", "accounting.approve", "forms.review"];
		const found = [];
		for (const action of list)
			if (await yes(can(actor, action))) found.push(action);
		return found;
	};
	return { offices, appoint, person, terms, yes, held };
}

it("gives the rights of every office in force and of no other", () =>
	association(async (kit) => {
		const { db } = kit;
		const b = await board(kit);
		const actor = await readActor(db, b.person);
		expect(actor.seats?.length).toBe(6);
		expect(await b.held(actor)).toEqual([
			"accounting.post",
			"accounting.approve",
		]);
		const register = createRegister(db);
		expect(
			[...new Set((await register.context(actor)).actions)].sort(),
		).toEqual([
			"accounting.approve",
			"accounting.correct",
			"accounting.post",
			"accounting.view",
			"vendors.view",
		]);
		// Acting as one office leaves the rights of the other out.
		expect(await actForOffice(db, actor, b.offices["Director, seat 2"])).toBe(
			true,
		);
		const one = await readActor(db, b.person);
		expect(one).toEqual({
			...b.person,
			officeId: b.offices["Director, seat 2"],
		});
		expect(await b.held(one)).toEqual(["accounting.approve"]);
		// A request that started with both has nothing once the choice changed.
		expect(await b.held(actor)).toEqual([]);
		// An office somebody else holds cannot be chosen, and neither context has
		// what the personal account has.
		expect(await actForOffice(db, one, b.offices.Secretary)).toBe(false);
		await db.insert(s.accessGrants).values({
			userId: b.person.userId,
			role: "board",
			action: "forms.review",
			expectedEnd: sql`now()+interval '1 year'`,
		});
		await db.update(s.sessionOffice).set({ officeId: null });
		expect(await b.held(actor)).toEqual([
			"accounting.post",
			"accounting.approve",
		]);
		await db.delete(s.sessionOffice);
		expect(await b.held(b.person)).toEqual(["forms.review"]);
	}));

it("drops an office the moment a person ends its term, also inside a request", () =>
	association(async (kit) => {
		const { db } = kit;
		const b = await board(kit);
		const actor = await readActor(db, b.person);
		const queued = { userId: actor.userId, officeId: b.offices.Treasurer };
		expect(await b.yes(canQueued(queued, "accounting.post"))).toBe(true);
		const end = (id: string) =>
			db
				.update(s.officeTerms)
				.set({ revokedAt: sql`now()` })
				.where(eq(s.officeTerms.id, id));
		// An expected end that passed takes nothing away.
		await db.update(s.officeTerms).set({ expectedEnd: ago });
		expect(await b.held(actor)).toHaveLength(2);
		await end(b.terms.treasurer);
		expect(await b.held(actor)).toEqual(["accounting.approve"]);
		expect(
			(await readActor(db, b.person)).seats?.map((seat) => seat.officeId),
		).toEqual([b.offices["Director, seat 2"], b.offices["Director, seat 2"]]);
		// What was queued for the office that ended stops, whatever else they hold.
		expect(await b.yes(canQueued(queued, "accounting.post"))).toBe(false);
		expect(await b.yes(canQueued(queued, "accounting.approve"))).toBe(false);
		await end(b.terms.director);
		expect(await b.held(actor)).toEqual([]);
		// The personal account remains, without a new sign-in.
		const left = await readActor(db, b.person);
		expect(left.officeId).toBeUndefined();
		await db.insert(s.accessGrants).values({
			userId: b.person.userId,
			role: "accountant",
			action: "accounting.view",
		});
		expect(await b.yes(can(left, "accounting.view"))).toBe(true);
	}));

it("reaches one right of an office by delegation and nothing else of it", () =>
	association(async (kit) => {
		const { db, operator } = kit;
		const b = await board(kit);
		const deputy = await operator([]);
		await b.appoint(deputy, "Secretary");
		const [grant] = await db
			.select()
			.from(s.accessGrants)
			.where(
				and(
					eq(s.accessGrants.action, "accounting.post"),
					eq(s.accessGrants.officeId, b.offices.Treasurer),
				),
			);
		await db.insert(s.delegations).values({
			termId: b.terms.treasurer,
			grantId: grant.id,
			userId: deputy.userId,
			startsAt: ago,
			endsAt: sql`now()+interval '1 day'`,
		});
		await db
			.insert(s.sessionOffice)
			.values({ sessionId: deputy.sessionId, officeId: null });
		const actor = await readActor(db, deputy);
		expect(await b.held(actor)).toEqual(["accounting.post", "forms.review"]);
		expect(await b.yes(can(actor, "accounting.view"))).toBe(false);
		expect(under(actor, "accounting.post").officeId).toBe(b.offices.Treasurer);
		expect(under(actor, "forms.review").officeId).toBe(b.offices.Secretary);
	}));

it("names one office for every action, and always the same one", () =>
	association(async (kit) => {
		const { db } = kit;
		const b = await board(kit);
		const actor = await readActor(db, b.person);
		const { Treasurer, "Director, seat 2": seat } = b.offices;
		// Both give this right. The one with fewer rights is the more specific.
		for (let i = 0; i < 3; i++)
			expect(
				under(await readActor(db, b.person), "accounting.view").officeId,
			).toBe(seat);
		// Unless the record itself is the other one's.
		expect(under(actor, "accounting.view", undefined, Treasurer).officeId).toBe(
			Treasurer,
		);
		// A named office that does not give the right is not put on record.
		expect(
			under(actor, "accounting.approve", undefined, Treasurer).officeId,
		).toBe(seat);
		// An entry says who posted it and for which office, and so does the audit.
		const chart = await kit.chart();
		const entry = await db.transaction((tx) =>
			postEntry(tx, actor, {
				kind: "manual",
				currency: "USD",
				accountingDate: "2025-06-01",
				sourceType: "manual",
				sourceId: randomUUID(),
				reference: "Opening",
				memo: "Opening balance",
				lines: [
					{
						fundId: chart.fund.id,
						accountId: chart.id("1000"),
						side: "debit",
						cents: 500,
					},
					{
						fundId: chart.fund.id,
						accountId: chart.id("3000"),
						side: "credit",
						cents: 500,
					},
				],
			}),
		);
		const [saved] = await db
			.select()
			.from(s.journalEntries)
			.where(eq(s.journalEntries.id, entry.id));
		expect(saved).toMatchObject({
			actorId: actor.userId,
			officeId: Treasurer,
		});
		const [event] = await db
			.select()
			.from(s.auditEvents)
			.where(eq(s.auditEvents.subjectId, entry.id));
		expect(event).toMatchObject({
			actorId: actor.userId,
			metadata: { officeId: Treasurer },
		});
	}));

it("keeps the routes, the open sessions and an edited example through the upgrade", () =>
	earlier(async ({ db, pool, a, operator, upgrade }) => {
		const officer = await operator([]);
		const [office] = await db
			.insert(s.offices)
			.values({ title: "Treasurer", kind: "officer" })
			.returning();
		const box = randomUUID();
		await pool.query(
			`insert into mailbox(id,title,address,kind) values ($1,'Board','board@example.test','Board')`,
			[box],
		);
		await pool.query(
			"insert into session_office(session_id,office_id) values ($1,$2)",
			[officer.sessionId, office.id],
		);
		const form = async (reviewer: string | null, mailbox: string | null) => {
			const id = randomUUID();
			await pool.query(
				`insert into publication(id,family_id,revision,section,title,body,email,audience,reviewer_id,mailbox_id,notify,fields,created_by)
 values ($1,$1,1,'form','Ask','','','public',$2,$3,$4,'[]',$5)`,
				[id, reviewer, mailbox, reviewer ? [reviewer] : [], a.userId],
			);
			return id;
		};
		const forms = [await form(officer.userId, null), await form(null, box)];
		await pool.query(
			"update office_preset set actions='{forms.review}', revision=2 where name='Secretary'",
		);
		await pool.query(
			`insert into office_preset(name,kind,actions) values ('board member','officer','{forms.review}')`,
		);
		await upgrade();
		const rows = await db
			.select()
			.from(s.publications)
			.where(inArray(s.publications.id, forms));
		expect(rows.find((row) => row.id === forms[0])).toMatchObject({
			reviewerId: officer.userId,
			mailboxId: null,
			routeOfficeId: null,
			routeEveryone: false,
			notify: [officer.userId],
		});
		expect(rows.find((row) => row.id === forms[1])).toMatchObject({
			reviewerId: null,
			mailboxId: box,
			routeOfficeId: null,
			routeEveryone: false,
		});
		expect(await db.select().from(s.sessionOffice)).toMatchObject([
			{ sessionId: officer.sessionId, officeId: null },
		]);
		// What the association made its own stays as it is.
		const presets = await db.select().from(s.officePresets);
		for (const title of ["Secretary", "board member"])
			expect(presets.find((row) => row.name === title)?.actions).toEqual([
				"forms.review",
			]);
		expect(
			presets.filter((row) => /board member/i.test(row.name)),
		).toHaveLength(1);
	}));
