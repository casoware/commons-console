import { randomUUID } from "node:crypto";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import pg from "pg";
import { expect, it } from "vitest";
import * as schema from "#/db/schema";
import { env } from "#/env";
import { createAssociation } from "./association.server";
import { provision } from "./provision.server";
import { settings } from "./settings";

it("allows one verified handover and rejects stale writes without disclosing contact details", async () => {
	const name = `assoc_${randomUUID().replaceAll("-", "")}`;
	const admin = new pg.Pool({ connectionString: env.DATABASE_URL });
	const url = new URL(env.DATABASE_URL);
	url.pathname = `/${name}`;
	const pool = new pg.Pool({ connectionString: url.toString() });
	const database = drizzle(pool, { schema });
	try {
		await admin.query(`CREATE DATABASE "${name}"`);
		await migrate(database, { migrationsFolder: "drizzle" });
		const service = createAssociation(database);
		const nominate = () =>
			provision(database, {
				name: "Candidate",
				email: `${randomUUID()}@example.test`,
				administrator: true,
			});
		const attempts = await Promise.allSettled([nominate(), nominate()]);
		expect(attempts.filter((x) => x.status === "fulfilled")).toHaveLength(1);
		const users = await database.select().from(schema.user);
		expect(users).toHaveLength(1);
		const actor = { userId: users[0].id, sessionId: randomUUID() };
		const other = { userId: randomUUID(), sessionId: randomUUID() };
		await database.insert(schema.user).values({
			id: other.userId,
			name: "Other",
			email: `${randomUUID()}@example.test`,
		});
		await database.insert(schema.session).values(
			[actor, other].map((a) => ({
				id: a.sessionId,
				userId: a.userId,
				token: randomUUID(),
				expiresAt: new Date(Date.now() + 60000),
				factorVerified: true,
			})),
		);
		expect(await service.accept(actor)).toBe(false);
		await database
			.update(schema.user)
			.set({ emailVerified: true, twoFactorEnabled: true });
		expect(await service.accept(other)).toBe(false);
		expect(await service.read(actor)).toBeNull();
		expect(await service.accept(actor)).toBe(true);
		expect(await service.accept(actor)).toBe(false);
		const record = await service.read(actor);
		expect(record).toMatchObject({
			assessment: "",
			fiscalEnd: "",
			issueDate: "",
			dueDate: "",
		});
		if (!record) throw new Error("Settings missing");
		const { hasLogo, ...fields } = record;
		expect(hasLogo).toBe(false);
		const data = settings.parse({
			...fields,
			legalName: "Test",
			displayName: "Sample",
			contactAddress: "Private postal address",
			logo: "keep",
			assessment: "50.02",
		});
		expect(await service.save(other, data)).toBe(false);
		expect(await service.save(actor, data)).toBe(true);
		expect(await service.save(actor, data)).toBe(false);
		expect(await service.read(other)).toBeNull();
		expect(
			await service.read({ ...actor, sessionId: other.sessionId }),
		).toBeNull();
		expect((await service.read(actor))?.assessment).toBe("50.02");
		const log = await database.select().from(schema.auditEvents);
		expect(
			log.some(
				(event) =>
					event.actorId === actor.userId &&
					event.action === "association.update",
			),
		).toBe(true);
		expect(JSON.stringify(log)).not.toContain(data.contactAddress);
	} finally {
		try {
			await pool.end();
			await admin.query(`DROP DATABASE IF EXISTS "${name}"`);
		} finally {
			await admin.end();
		}
	}
});
