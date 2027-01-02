import { randomUUID } from "node:crypto";
import { sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { afterAll, beforeAll, expect, it } from "vitest";
import * as s from "#/db/schema";
import { scratchDatabase } from "#/db/testing";
import { dayOf } from "./access.server";
import { createRegister } from "./register.server";

// One connection that is never given up, because the clock is set in it.
const { pool, ...scratch } = scratchDatabase("days", {
	max: 1,
	idleTimeoutMillis: 0,
});
const db = drizzle(pool, { schema: s });
const roster = createRegister(db);
const actor = { userId: randomUUID(), sessionId: randomUUID() };

beforeAll(async () => {
	await scratch.create();
	await migrate(db, { migrationsFolder: "drizzle" });
	// A clock that this file sets stands in front of the one of the database.
	await pool.query(`create schema clock;
create table clock.stands(at timestamptz not null);
insert into clock.stands values (pg_catalog.now());
create function clock.statement_timestamp() returns timestamptz language sql stable as 'select at from clock.stands';
set search_path to clock, pg_catalog, public`);
	await db.insert(s.user).values({
		id: actor.userId,
		name: "Sample",
		email: "sample@example.test",
		emailVerified: true,
		twoFactorEnabled: true,
	});
	await db.insert(s.session).values({
		id: actor.sessionId,
		userId: actor.userId,
		token: randomUUID(),
		expiresAt: new Date("2040-01-01"),
		factorVerified: true,
	});
	await db.insert(s.association).values({
		administratorId: actor.userId,
		timezone: "America/New_York",
	});
	await db.insert(s.accessGrants).values(
		// Only the superuser adds homes.
		["properties.view", "properties.correct", "access.manage"].map(
			(action) => ({
				role: "administrator",
				userId: actor.userId,
				action,
				startsAt: new Date(0),
			}),
		),
	);
});
afterAll(scratch.drop);

const save = async (input: unknown) => {
	const result = await roster.save(actor, input);
	if (!result.ok) throw new Error(result.message);
	return result.id;
};
async function open() {
	const propertyId = await save({
		action: "addProperty",
		lotId: randomUUID().slice(0, 8),
		streetAddress: "1 Alder Lane",
		mailingAddress: "",
		section: "",
		status: "active",
	});
	const personId = await save({
		action: "addPerson",
		name: "Sample",
		email: "",
		kind: "individual",
		phone: "",
		mailingAddress: "",
	});
	const relationshipId = await save({
		action: "addRelationship",
		propertyId,
		personId,
		role: "owner",
		representsId: "",
		documentVersionId: "",
		startsOn: "2001-01-01",
		endsOn: "",
		residence: "unknown",
	});
	return { propertyId, relationshipId };
}

it.each([
	["before midnight in UTC", "2030-06-30T23:59:00Z", "2030-06-30"],
	["after midnight in UTC", "2030-07-01T00:01:00Z", "2030-06-30"],
	["before midnight at the association", "2030-07-01T03:59:00Z", "2030-06-30"],
	["after midnight at the association", "2030-07-01T04:01:00Z", "2030-07-01"],
	["on the last evening of a year", "2031-01-01T00:30:00Z", "2030-12-31"],
])("takes the day from the association %s", async (_when, at, day) => {
	await pool.query("update clock.stands set at=$1", [at]);
	const next = new Date(Date.parse(day) + 86400000).toISOString().slice(0, 10);
	// What a screen prints for something recorded now.
	const [shown] = await db
		.select({ day: dayOf(sql`${at}::timestamptz`) })
		.from(s.association);
	expect(shown.day).toBe(day);
	// An end is a day that has come, and an expected end one that has not.
	const home = await open();
	await expect(
		save({ action: "expectEnd", ...home, expectedEnd: day }),
	).rejects.toThrow("Choose a day after today");
	await save({ action: "expectEnd", ...home, expectedEnd: next });
	await expect(
		save({ action: "endRelationship", ...home, endsOn: next }),
	).rejects.toThrow("Choose today or an earlier day");
	await save({ action: "endRelationship", ...home, endsOn: day });
});
