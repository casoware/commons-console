import { randomUUID } from "node:crypto";
import { desc, eq, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import * as schema from "#/db/schema";
import { scratchDatabase } from "#/db/testing";
import { recipient } from "../billing/context.server";
import { resident } from "./households.server";
import { createRegister } from "./register.server";
import { updateHousehold } from "./residents.server";

const scratch = scratchDatabase("roster");
const { pool } = scratch;
const db = drizzle(pool, { schema });
const actor = () => ({ userId: randomUUID(), sessionId: randomUUID() });
const superuser = actor(),
	manager = actor(),
	reader = actor(),
	owner = actor(),
	other = actor();
const register = createRegister(db);
const email = (a: ReturnType<typeof actor>) => `${a.userId}@example.test`;
const sent: string[] = [];
const household = (who: typeof manager, input: unknown) =>
	updateHousehold(
		db,
		who,
		input,
		async (message) => {
			sent.push(message.email);
		},
		async () => {},
	);
const run = async (who: typeof manager, input: unknown, ok = true) => {
	const result = await household(who, input);
	expect(result.ok, result.message).toBe(ok);
};
async function save(input: unknown, who = manager) {
	const result = await register.save(who, input);
	if (!result.ok) throw new Error(result.message);
	return result.id;
}
const home = (lotId: string, streetAddress: string, rest = {}) =>
	save(
		{
			action: "addProperty",
			lotId,
			streetAddress,
			mailingAddress: "",
			section: "",
			status: "active",
			...rest,
		},
		superuser,
	);
const lot = (lotId: string) => home(lotId, "Sample street");
const person = (name: string, email = "", kind = "individual") =>
	save({
		action: "addPerson",
		name,
		email,
		kind,
		phone: "Private number",
		mailingAddress: "Private address",
	});
const link = (
	propertyId: string,
	personId: string,
	role = "owner",
	representsId = "",
	documentVersionId = "",
) =>
	save({
		action: "addRelationship",
		propertyId,
		personId,
		role,
		representsId,
		documentVersionId,
		startsOn: "2001-01-01",
		endsOn: "",
		residence: role === "owner" ? "absentee" : "unknown",
	});

describe("home access", () => {
	beforeAll(async () => {
		await scratch.create();
		await migrate(db, { migrationsFolder: "drizzle" });
		for (const a of [superuser, manager, reader, owner, other]) {
			await db.insert(schema.user).values({
				id: a.userId,
				name: "Test",
				email: email(a),
				emailVerified: true,
				twoFactorEnabled: true,
			});
			await db.insert(schema.session).values({
				id: a.sessionId,
				userId: a.userId,
				token: randomUUID(),
				expiresAt: new Date(Date.now() + 300000),
				factorVerified: true,
			});
		}
		await db.insert(schema.accessGrants).values(
			["view", "correct", "invite", "approve"].map((s) => ({
				role: "board",
				userId: manager.userId,
				action: `properties.${s}`,
			})),
		);
		await db.insert(schema.accessGrants).values(
			["access.manage", "properties.view"].map((action) => ({
				role: "administrator",
				userId: superuser.userId,
				action,
			})),
		);
	});
	afterAll(async () => {
		await scratch.drop();
	});
	it("keeps dated rights and opens evidence with the property record", async () => {
		const a = await lot("A"),
			b = await lot("B"),
			trust = await person("Trust", "", "trust"),
			agent = await person("Representative"),
			co = await person("Co-owner");
		const documentId = randomUUID(),
			id = randomUUID(),
			createdBy = manager.userId;
		await db.insert(schema.documents).values({
			id: documentId,
			createdBy,
			currentVersion: 1,
			evidence: "property",
		});
		await db.insert(schema.documentVersions).values({
			id,
			documentId,
			version: 1,
			createdBy,
			storageKey: randomUUID(),
			name: "Restricted.pdf",
			contentType: "application/pdf",
			byteCount: 1,
			sha256: "0".repeat(64),
		});
		const ownership = await link(a, trust, "owner", "", id);
		const appointment = await link(a, agent, "representative", trust);
		await link(a, co);
		await link(b, co);
		await link(b, "", "vacancy");
		const end = {
			action: "endRelationship",
			propertyId: a,
			relationshipId: ownership,
			endsOn: "2010-01-01",
		};
		expect((await register.save(manager, end)).ok).toBe(false);
		await save({ ...end, relationshipId: appointment });
		await save(end);
		await db.insert(schema.accessGrants).values({
			role: "board",
			userId: reader.userId,
			action: "properties.view",
			propertyId: a,
		});
		const scoped = await register.read(reader, a);
		expect(scoped.lots.map((l) => l.id)).toEqual([a]);
		expect(scoped.history[0].documentVersionId).toBe(id);
		expect((await register.read(reader, b)).history).toEqual([]);
		expect(
			scoped.relationships.filter((r) => !r.endsOn || r.endsOn > "2010-01-01"),
		).toHaveLength(1);
		expect(
			scoped.relationships.filter((r) => !r.endsOn || r.endsOn > "2009-12-31"),
		).toHaveLength(3);
		expect((await register.read(manager, a)).history[0].documentVersionId).toBe(
			id,
		);
		expect(
			(
				await register.save(manager, {
					action: "editContact",
					personId: co,
					revision: 1,
					email: "",
					phone: "",
					mailingAddress: "",
					role: "owner",
				})
			).ok,
		).toBe(false);
	});
	it("requires a verified claim, approval and exact grant for each active home", async () => {
		const a = await lot("C"),
			b = await lot("D"),
			personId = await person("Resident", email(owner)),
			first = await link(a, personId),
			second = await link(b, personId);
		const invite = async (propertyId: string, relationshipId: string) => {
			await run(manager, {
				action: "invite",
				propertyId,
				relationshipId,
				expiresOn: "2100-01-01",
			});
			return (await resident(db, owner)).invitations[0].id;
		};
		await db.insert(schema.accessGrants).values({
			role: "owner",
			action: "home.view",
			userId: owner.userId,
			propertyId: a,
		});
		expect((await resident(db, owner)).homes).toEqual([]);
		const revoked = await invite(a, first);
		await run(manager, {
			action: "decide",
			decision: "revoke",
			invitationId: revoked,
			propertyId: a,
		});
		await run(owner, { action: "claim", invitationId: revoked }, false);
		const expired = await invite(a, first);
		await db
			.update(schema.invitations)
			.set({ expiresOn: "2001-01-01" })
			.where(eq(schema.invitations.id, expired));
		await run(owner, { action: "claim", invitationId: expired }, false);
		const approve = async (propertyId: string, relationshipId: string) => {
			const invitationId = await invite(propertyId, relationshipId);
			const claim = { action: "claim", invitationId };
			await run(other, claim, false);
			const attempts = await Promise.all([
				household(owner, claim),
				household(owner, claim),
			]);
			expect(attempts.filter((r) => r.ok)).toHaveLength(1);
			expect((await resident(db, owner)).homes.map((h) => h.id)).not.toContain(
				propertyId,
			);
			await run(manager, {
				action: "decide",
				decision: "approve",
				invitationId,
				propertyId,
			});
			return invitationId;
		};
		await approve(a, first);
		const approved = await approve(b, second);
		expect((await resident(db, owner)).homes).toHaveLength(2);
		await run(manager, {
			action: "decide",
			decision: "revoke",
			invitationId: approved,
			propertyId: b,
		});
		expect((await resident(db, owner)).homes.map((h) => h.id)).toEqual([a]);
		await save({
			action: "endRelationship",
			propertyId: a,
			relationshipId: first,
			endsOn: "2010-01-01",
		});
		expect((await resident(db, owner)).homes).toEqual([]);
		expect(sent).toContain(email(owner));
	});
	it("separates offline delivery, opt-in fields, withdrawal and reviewed corrections", async () => {
		const propertyId = await lot("E"),
			personId = await person("Individual", email(other)),
			offline = await person("Offline"),
			relationshipId = await link(propertyId, personId, "tenant"),
			extra = await link(propertyId, offline);
		await run(manager, {
			action: "delivery",
			relationshipId: extra,
			propertyId,
			role: "primary",
		});
		await run(manager, {
			action: "delivery",
			relationshipId,
			propertyId,
			role: "extra",
		});
		await run(manager, {
			action: "report",
			channel: "email",
			personId,
			revision: 1,
			occurredOn: "2002-01-01",
		});
		const list = await register.read(manager, propertyId);
		expect(list.assignments.find((a) => a.primary)?.relationshipId).toBe(extra);
		expect(list.problems[0].address).toBe(email(other));
		const invitation = {
			action: "invite",
			propertyId,
			relationshipId,
			expiresOn: "2100-01-01",
		};
		// Whoever reads a shared address could sign in as this person.
		await db
			.insert(schema.sharedAddresses)
			.values({ address: email(other), createdBy: manager.userId });
		await run(manager, invitation, false);
		expect((await resident(db, other)).invitations).toEqual([]);
		await run(manager, { ...invitation, shared: "on" });
		const invitationId = (await resident(db, other)).invitations[0].id;
		await run(other, { action: "claim", invitationId });
		await run(manager, {
			action: "decide",
			decision: "approve",
			invitationId,
			propertyId,
		});
		const input = { action: "choices", personId, revision: 1 };
		await run(other, {
			...input,
			previous: 0,
			confirm: "on",
			shareName: "on",
			shareEmail: "on",
		});
		// The choice about electronic communication is not theirs to record as
		// staff, and not part of the directory form.
		await run(other, { ...input, previous: 1, emailNotice: "on" }, false);
		await run(
			other,
			{
				action: "communication",
				personId,
				revision: 1,
				previous: 1,
				electronic: "yes",
			},
			false,
		);
		const answered = (await resident(db, other)).preferences[0].id;
		await run(manager, {
			action: "communication",
			personId,
			revision: 1,
			previous: answered,
			electronic: "yes",
		});
		const current = await resident(db, other);
		expect(current.directory).toEqual([
			{
				name: "Individual",
				email: email(other),
				phone: null,
				mailingAddress: null,
			},
		]);
		expect((await resident(db, owner)).directory).toEqual([]);
		await run(other, {
			...input,
			previous: current.preferences[0].id,
		});
		// Leaving the directory keeps the answer about communication.
		const withdrawn = await resident(db, other);
		expect(withdrawn.directory).toEqual([]);
		expect(withdrawn.preferences.map((c) => c.electronic)).toEqual([
			true,
			true,
			null,
		]);
		await run(other, {
			action: "request",
			personId,
			revision: 1,
			email: email(owner),
			phone: "",
			mailingAddress: "",
		});
		const correctionId = (await register.read(manager)).requests[0].id;
		await run(manager, {
			action: "review",
			decision: "accept",
			correctionId,
			personId,
		});
		expect((await resident(db, owner)).homes).toEqual([]);
		expect((await resident(db, other)).homes.map((h) => h.id)).toEqual([
			propertyId,
		]);
	});
	it("keeps stated preferences through a correction and names those that end", async () => {
		const personId = await person("Cora Linden", "cora@example.test");
		const edit = (revision: number, email: string, phone: string) =>
			register.save(manager, {
				action: "editContact",
				personId,
				revision,
				email,
				phone,
				mailingAddress: "",
			});
		const latest = async () =>
			(
				await db
					.select()
					.from(schema.contactChoices)
					.where(eq(schema.contactChoices.personId, personId))
					.orderBy(desc(schema.contactChoices.id))
			)[0];
		expect(await edit(1, "cora@example.test", "555-0100")).toMatchObject({
			ok: true,
			message: "",
		});
		expect(await latest()).toBeUndefined();
		await run(manager, {
			action: "choices",
			personId,
			revision: 2,
			previous: 0,
			confirm: "on",
			shareName: "on",
			sharePhone: "on",
			contactBy: "text",
		});
		await run(manager, {
			action: "communication",
			personId,
			revision: 2,
			previous: (await latest()).id,
			electronic: "yes",
		});
		expect(await edit(2, "cora.linden@example.test", "555-0101")).toMatchObject(
			{ ok: true, message: "" },
		);
		expect(await latest()).toMatchObject({
			revision: 3,
			electronic: true,
			postal: false,
			emailNotice: true,
			optionalNews: true,
			sharePhone: true,
			contactBy: "text",
			confirmedOn: null,
		});
		const phoneless = await edit(3, "cora.linden@example.test", "");
		expect(phoneless).toMatchObject({
			message: expect.stringMatching(
				/phone in the directory and the best way to reach them\.$/,
			),
		});
		expect(await latest()).toMatchObject({
			emailNotice: true,
			shareName: true,
			sharePhone: false,
			contactBy: null,
		});
		expect(await edit(4, "", "")).toMatchObject({
			message: expect.stringContaining("communication by email"),
		});
		expect(await latest()).toMatchObject({
			revision: 5,
			// Agreed for an address that is gone, so a new one is asked about.
			electronic: null,
			emailNotice: false,
			optionalNews: false,
			shareName: true,
		});
		// A refusal needs no address and holds for a new one.
		await run(
			manager,
			{
				action: "communication",
				personId,
				revision: 5,
				previous: (await latest()).id,
				electronic: "yes",
			},
			false,
		);
		await run(manager, {
			action: "communication",
			personId,
			revision: 5,
			previous: (await latest()).id,
			electronic: "no",
		});
		expect(await edit(5, "new@example.test", "")).toMatchObject({ ok: true });
		expect(await latest()).toMatchObject({
			revision: 6,
			electronic: false,
			postal: true,
			emailNotice: false,
		});
	});
	it("names homes by address and keeps the lot ID and ownership history with the office", async () => {
		const twelve = await home("H-12", "12 Alder Lane"),
			nine = await home("H-9", "9 Alder Lane, Mapleton");
		const lives = actor();
		await db.insert(schema.user).values({
			id: lives.userId,
			name: "Test",
			email: email(lives),
			emailVerified: true,
			twoFactorEnabled: true,
		});
		await db.insert(schema.session).values({
			id: lives.sessionId,
			userId: lives.userId,
			token: randomUUID(),
			expiresAt: new Date(Date.now() + 300000),
			factorVerified: true,
		});
		const personId = await person("Ada Birch", email(lives));
		const past = await person("Former Birch");
		const sold = await link(twelve, past);
		await save({
			action: "endRelationship",
			propertyId: twelve,
			relationshipId: sold,
			endsOn: "2010-01-01",
		});
		for (const propertyId of [twelve, nine]) {
			const relationshipId = await link(propertyId, personId);
			await run(manager, {
				action: "invite",
				propertyId,
				relationshipId,
				expiresOn: "2100-01-01",
			});
			const invitationId = (await resident(db, lives)).invitations[0].id;
			await run(lives, { action: "claim", invitationId });
			await run(manager, {
				action: "decide",
				decision: "approve",
				invitationId,
				propertyId,
			});
		}
		const view = await resident(db, lives);
		expect(view.homes).toEqual([
			{ id: nine, name: "9 Alder Lane" },
			{ id: twelve, name: "12 Alder Lane" },
		]);
		expect(JSON.stringify(view)).not.toMatch(/H-9|H-12|Former Birch/);
		await expect(register.read(lives)).rejects.toThrow();

		// A past owner can be neither invited nor billed.
		for (const input of [
			{ action: "invite", expiresOn: "2100-01-01" },
			{ action: "delivery", role: "primary" },
		])
			await run(
				manager,
				{ ...input, propertyId: twelve, relationshipId: sold },
				false,
			);

		const correct = {
			action: "correctLot",
			propertyId: twelve,
			revision: 1,
			lotId: "H-120",
			reason: "Plat map checked",
		};
		const before = await register.read(manager, twelve);
		await db.insert(schema.accessGrants).values({
			role: "board",
			userId: lives.userId,
			action: "properties.view",
			propertyId: twelve,
		});
		const scoped = await register.read(lives);
		expect(scoped.lots.map((l) => l.id)).toEqual([twelve]);
		expect(scoped.relationships.map((r) => r.propertyId)).toEqual(
			scoped.relationships.map(() => twelve),
		);
		for (const [who, input] of [
			[lives, correct],
			[manager, { ...correct, reason: "" }],
			[manager, { ...correct, revision: 2 }],
			[manager, { ...correct, lotId: "H-12" }],
		] as const)
			expect((await register.save(who, input)).ok).toBe(false);
		expect(
			await register.save(manager, { ...correct, lotId: "h-9" }),
		).toMatchObject({
			ok: false,
			message: "That lot ID is already registered.",
		});
		await save(correct);
		const after = await register.read(manager, twelve);
		expect(after.lots.find((l) => l.id === twelve)).toMatchObject({
			lotId: "H-120",
			streetAddress: "12 Alder Lane",
			revision: 2,
		});
		expect(after.relationships).toEqual(before.relationships);
		expect(after.assignments).toEqual(before.assignments);
		expect(after.invitations).toEqual(before.invitations);
		expect((await resident(db, lives)).homes).toEqual(view.homes);
		const events = await db
			.select()
			.from(schema.auditEvents)
			.where(eq(schema.auditEvents.action, "property.lot"));
		expect(events).toHaveLength(1);
		expect(events[0].metadata).toMatchObject({
			propertyId: twelve,
			previous: "H-12",
			current: "H-120",
			reason: "Plat map checked",
		});
	});
	it("lets only the superuser add a home or take one out of use", async () => {
		const add = (who: typeof manager, lotId: string) =>
			register.save(who, {
				action: "addProperty",
				lotId,
				streetAddress: "1 Birch Way",
				mailingAddress: "",
				section: "",
				status: "active",
			});
		const count = async () => (await register.read(manager)).lots.length;
		const before = await count();
		expect(await add(manager, "N-1")).toMatchObject({
			ok: false,
			message: expect.stringContaining("Only the superuser"),
		});
		expect(await count()).toBe(before);
		const added = await add(superuser, "N-1");
		if (!added.ok) throw new Error(added.message);
		const edit = (streetAddress: string, status: string, revision: number) =>
			register.save(manager, {
				action: "editProperty",
				propertyId: added.id,
				revision,
				streetAddress,
				mailingAddress: "",
				section: "",
				status,
			});
		expect(await edit("2 Birch Way", "active", 1)).toMatchObject({ ok: true });
		expect(await edit("2 Birch Way", "inactive", 2)).toMatchObject({
			ok: false,
			message: expect.stringContaining("Only the superuser"),
		});
		expect((await register.read(manager)).canRegister).toBe(false);
		expect((await register.read(superuser)).canRegister).toBe(true);
	});
	it("records a title held for one day beside its neighbours", async () => {
		const propertyId = await lot("Pass");
		const [seller, passes, buyer] = [
			await person("Sam Seller"),
			await person("Pat Passes"),
			await person("Bo Buyer"),
		];
		const add = (
			personId: string,
			startsOn: string,
			endsOn: string,
			rest = {},
		) =>
			register.save(manager, {
				action: "addRelationship",
				propertyId,
				personId,
				role: "owner",
				representsId: "",
				documentVersionId: "",
				startsOn,
				endsOn,
				residence: "unknown",
				...rest,
			});
		const day = "2024-05-06";
		const ok = { ok: true },
			no = { ok: false };
		expect(await add(seller, "2020-01-01", day)).toMatchObject(ok);
		expect(await add(buyer, day, "")).toMatchObject(ok);
		expect(await add(passes, day, day)).toMatchObject(ok);
		// Not twice, and not inside or at the start of another title of the same
		// person.
		expect(await add(passes, day, day)).toMatchObject(no);
		expect(await add(passes, "2024-05-01", "")).toMatchObject(no);
		expect(await add(buyer, day, day)).toMatchObject(no);
		expect(await add(seller, "2022-02-02", "2022-02-02")).toMatchObject(no);
		expect(await add(passes, "2023-05-06", "2023-05-05")).toMatchObject(no);
		// Only a title can last one day.
		expect(await add(passes, day, day, { role: "tenant" })).toMatchObject(no);
		await expect(
			pool.query(
				"insert into property_relationship(id,property_id,person_id,role,residence,starts_on,ends_on,created_by) values(gen_random_uuid(),$1,$2,'tenant','unknown',$3,$3,$4)",
				[propertyId, passes, day, manager.userId],
			),
		).rejects.toThrow(/relationship_dates/);

		// An open title can end on the day it began.
		const second = await lot("Pass twice");
		const open = await link(second, passes);
		const end = (endsOn: string) =>
			register.save(manager, {
				action: "endRelationship",
				propertyId: second,
				relationshipId: open,
				endsOn,
			});
		expect(await end("2000-12-31")).toMatchObject(no);
		expect(await end("2001-01-01")).toMatchObject(ok);
	});
	it("mails to the home only when a person gave no address", async () => {
		const homeId = await home("M-1", "20 Alder Lane");
		const add = (name: string, mailingAddress: string) =>
			save({
				action: "addPerson",
				name,
				email: "",
				kind: "individual",
				phone: "",
				mailingAddress,
			});
		const own = await add("Away Birch", "PO Box 1"),
			blank = await add("Home Birch", ""),
			absent = await add("Absent Birch", ""),
			former = await add("Past Birch", "");
		for (const [personId, residence, endsOn] of [
			[own, "resident", ""],
			[blank, "unknown", ""],
			[absent, "absentee", ""],
			[former, "resident", "2010-01-01"],
		])
			await save({
				action: "addRelationship",
				propertyId: homeId,
				personId,
				role: "owner",
				representsId: "",
				documentVersionId: "",
				startsOn: "2001-01-01",
				endsOn,
				residence,
			});
		const allowed = sql<boolean>`true`;
		const payer = (id: string) =>
			db.transaction((tx) => recipient(tx, allowed, id, homeId));
		expect(await payer(own)).toMatchObject({ address: "PO Box 1" });
		expect((await payer(own)).atHome).toBeUndefined();
		expect(await payer(blank)).toMatchObject({
			address: "20 Alder Lane",
			atHome: true,
		});
		expect((await payer(absent)).address).toBeNull();
		expect((await payer(former)).address).toBeNull();
		const parties = (await register.read(manager)).parties;
		const shown = (id: string) => parties.find((p) => p.id === id)?.homeAddress;
		expect([own, blank, absent, former].map(shown)).toEqual([
			null,
			"20 Alder Lane",
			null,
			null,
		]);
		// Somebody who may not see the home does not learn its address here.
		await db.insert(schema.propertyRelationships).values({
			id: randomUUID(),
			propertyId: (
				await db
					.select({ id: schema.properties.id })
					.from(schema.properties)
					.where(eq(schema.properties.lotId, "A"))
			)[0].id,
			personId: blank,
			role: "tenant",
			residence: "unknown",
			startsOn: "2005-01-01",
			createdBy: manager.userId,
		});
		const partial = (await register.read(reader)).parties.find(
			(p) => p.id === blank,
		);
		expect(partial?.homeAddress).toBe("Sample street");
		await run(manager, {
			action: "report",
			channel: "postal",
			personId: blank,
			revision: 1,
			occurredOn: "2012-01-01",
		});
		await run(
			manager,
			{
				action: "report",
				channel: "postal",
				personId: absent,
				revision: 1,
				occurredOn: "2012-01-01",
			},
			false,
		);
	});
});
