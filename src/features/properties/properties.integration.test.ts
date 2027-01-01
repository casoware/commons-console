import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import * as schema from "#/db/schema";
import { env } from "#/env";
import { resident } from "./households.server";
import { createRegister } from "./register.server";
import { updateHousehold } from "./residents.server";

const name = `roster_${randomUUID().replaceAll("-", "")}`;
const admin = new pg.Pool({ connectionString: env.DATABASE_URL });
const url = new URL(env.DATABASE_URL);
url.pathname = `/${name}`;
const pool = new pg.Pool({ connectionString: url.toString() });
const db = drizzle(pool, { schema });
const actor = () => ({ userId: randomUUID(), sessionId: randomUUID() });
const manager = actor(),
	reader = actor(),
	owner = actor(),
	other = actor();
const register = createRegister(db);
const email = (a: ReturnType<typeof actor>) => `${a.userId}@example.test`;
const sent: string[] = [];
const run = async (who: typeof manager, input: unknown, ok = true) => {
	const result = await updateHousehold(db, who, input, async (message) => {
		sent.push(message.email);
	});
	expect(result.ok, result.message).toBe(ok);
};
async function save(input: unknown) {
	const result = await register.save(manager, input);
	if (!result.ok) throw new Error(result.message);
	return result.id;
}
const lot = (lotId: string) =>
	save({
		action: "addProperty",
		lotId,
		streetAddress: "Sample street",
		mailingAddress: "",
		section: "",
		status: "active",
	});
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
		await admin.query(`CREATE DATABASE "${name}"`);
		await migrate(db, { migrationsFolder: "drizzle" });
		for (const a of [manager, reader, owner, other]) {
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
	});
	afterAll(async () => {
		try {
			await pool.end();
			await admin.query(`DROP DATABASE IF EXISTS "${name}"`);
		} finally {
			await admin.end();
		}
	});
	it("keeps dated rights and additionally restricts evidence by document", async () => {
		const a = await lot("A"),
			b = await lot("B"),
			trust = await person("Trust", "", "trust"),
			agent = await person("Representative"),
			co = await person("Co-owner");
		const documentId = randomUUID(),
			id = randomUUID(),
			createdBy = manager.userId;
		await db
			.insert(schema.documents)
			.values({ id: documentId, createdBy, currentVersion: 1 });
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
		const [files] = await db
			.insert(schema.accessGrants)
			.values({
				role: "board",
				userId: createdBy,
				action: "documents.correct",
			})
			.returning({ id: schema.accessGrants.id });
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
		expect(scoped.history).toEqual([]);
		expect(
			scoped.relationships.filter((r) => !r.endsOn || r.endsOn > "2010-01-01"),
		).toHaveLength(1);
		expect(
			scoped.relationships.filter((r) => !r.endsOn || r.endsOn > "2009-12-31"),
		).toHaveLength(3);
		expect((await register.read(manager, a)).history[0].documentVersionId).toBe(
			id,
		);
		// Evidence follows the right to open the file, not the person who added it.
		await db
			.update(schema.accessGrants)
			.set({ userId: reader.userId })
			.where(eq(schema.accessGrants.id, files.id));
		expect((await register.read(reader, a)).history[0].documentName).toBe(
			"Restricted.pdf",
		);
		expect((await register.read(manager, a)).history).toEqual([]);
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
				updateHousehold(db, owner, claim),
				updateHousehold(db, owner, claim),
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
		await run(manager, {
			action: "invite",
			propertyId,
			relationshipId,
			expiresOn: "2100-01-01",
		});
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
			emailNotice: "on",
			confirm: "on",
			shareName: "on",
			shareEmail: "on",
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
			postal: "on",
		});
		const withdrawn = await resident(db, other);
		expect(withdrawn.directory).toEqual([]);
		expect(withdrawn.preferences.map((c) => c.emailNotice)).toEqual([
			false,
			true,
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
});
