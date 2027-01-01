import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import * as s from "#/db/schema";
import { env } from "#/env";
import type { AccountMail } from "../account/mail.server";
import { can, signedIn } from "./access-sql.server";
import { change } from "./permissions";
import { createRegister } from "./register.server";
import { restoreAdministrator } from "./restore.server";

const name = `restore_${randomUUID().replaceAll("-", "")}`;
const admin = new pg.Pool({ connectionString: env.DATABASE_URL });
const url = new URL(env.DATABASE_URL);
url.pathname = `/${name}`;
const pool = new pg.Pool({ connectionString: url.href });
const db = drizzle(pool, { schema: s });
const old = new Date(Date.now() - 72 * 3600_000);
async function create(factor = true) {
	const actor = { userId: randomUUID(), sessionId: randomUUID() };
	await db.insert(s.user).values({
		id: actor.userId,
		name: "Sample",
		email: `${actor.userId}@example.test`,
		emailVerified: true,
		twoFactorEnabled: factor,
	});
	await db.insert(s.session).values({
		id: actor.sessionId,
		userId: actor.userId,
		token: randomUUID(),
		expiresAt: new Date(Date.now() + 3600_000),
		factorVerified: factor,
	});
	return actor;
}
describe("administrator restore and invitations", () => {
	beforeAll(async () => {
		await admin.query(`create database "${name}"`);
		await migrate(db, { migrationsFolder: "drizzle" });
	});
	afterAll(async () => {
		await pool.end();
		await admin.query(`drop database if exists "${name}"`);
		await admin.end();
	});

	it("restores a named account only when no administrator was active, and records it", async () => {
		const chief = await create(),
			successor = await create();
		const allowed = async (actor: typeof chief) =>
			(
				await db
					.select({ ok: can(actor, "access.manage") })
					.from(s.user)
					.limit(1)
			)[0].ok;
		const email = `${successor.userId}@example.test`;
		const reason = "The treasurer and president lost their phones.";
		await expect(restoreAdministrator(db, { email, reason })).rejects.toThrow(
			"Provision",
		);
		await db
			.insert(s.association)
			.values({ administratorId: chief.userId, acceptedAt: new Date() });
		await db.insert(s.accessGrants).values({
			userId: chief.userId,
			role: "administrator",
			action: "access.manage",
		});
		await expect(
			restoreAdministrator(db, { email: "nobody@example.test", reason }),
		).rejects.toThrow("No account");
		await expect(restoreAdministrator(db, { email, reason })).rejects.toThrow(
			"48 hours",
		);
		expect(await allowed(successor)).toBe(false);
		// Signing out removes the session, but yesterday's work still counts.
		await db.delete(s.session).where(eq(s.session.userId, chief.userId));
		await db.insert(s.auditEvents).values({
			id: randomUUID(),
			actorType: "user",
			actorId: chief.userId,
			action: "access.grant",
			subjectType: "grant",
		});
		await expect(restoreAdministrator(db, { email, reason })).rejects.toThrow(
			"48 hours",
		);
		await db.update(s.auditEvents).set({ createdAt: old });
		const result = await restoreAdministrator(db, { email, reason });
		expect(result).toEqual({
			email,
			others: [`${chief.userId}@example.test`],
		});
		// Its earlier sessions end. The authenticator stays unless asked for.
		expect(await allowed(successor)).toBe(false);
		const next = { userId: successor.userId, sessionId: randomUUID() };
		await db.insert(s.session).values({
			id: next.sessionId,
			userId: next.userId,
			token: randomUUID(),
			expiresAt: new Date(Date.now() + 3600_000),
		});
		expect(await allowed(next)).toBe(false);
		await db.update(s.session).set({ factorVerified: true });
		expect(await allowed(next)).toBe(true);

		await expect(
			restoreAdministrator(db, { email, reason, removeAuthenticator: true }),
		).rejects.toThrow("48 hours");
		await restoreAdministrator(db, {
			email,
			reason,
			removeAuthenticator: true,
			force: true,
		});
		const [target] = await db
			.select()
			.from(s.user)
			.where(eq(s.user.id, successor.userId));
		expect(target.twoFactorEnabled).toBe(false);
		expect(
			await db
				.select()
				.from(s.accessGrants)
				.where(eq(s.accessGrants.userId, successor.userId)),
		).toHaveLength(1);
		const events = await db
			.select()
			.from(s.auditEvents)
			.where(eq(s.auditEvents.action, "access.restore"))
			.orderBy(s.auditEvents.createdAt);
		expect(events.map((event) => event.metadata)).toEqual([
			{ reason, granted: true, removedAuthenticator: false, forced: false },
			{ reason, granted: false, removedAuthenticator: true, forced: true },
		]);
		await db.delete(s.accessGrants);
	});

	it("invites a person without a home with dated rights", async () => {
		const chief = await create(),
			outsider = await create();
		await db.insert(s.accessGrants).values({
			userId: chief.userId,
			role: "administrator",
			action: "access.manage",
		});
		const sent: AccountMail[] = [];
		const register = createRegister(db, async (mail) => {
			sent.push(mail);
		});
		const endsAt = new Date(Date.now() + 86400_000).toISOString();
		const accountant = {
			kind: "invite",
			name: "Sample Accountant",
			email: "Books@Example.test",
			actions: ["accounting.view", "accounting.export"],
			endsAt,
		};
		const { endsAt: _end, ...undated } = accountant;
		for (const wrong of [
			undated,
			{ ...accountant, actions: [] },
			{ ...accountant, actions: ["accounting.post"] },
			{ ...accountant, officeId: randomUUID() },
		])
			expect(change.safeParse(wrong).success).toBe(false);
		const input = change.parse(accountant);
		expect(await register.apply(outsider, input)).toBe(false);
		expect(sent).toEqual([]);
		expect(await register.apply(chief, input)).toBe(true);
		await expect(register.apply(chief, input)).rejects.toThrow(
			"already has an account",
		);
		const [person] = await db
			.select()
			.from(s.user)
			.where(eq(s.user.email, "books@example.test"));
		const grants = await db
			.select()
			.from(s.accessGrants)
			.where(eq(s.accessGrants.userId, person.id));
		expect(grants).toHaveLength(2);
		expect(grants.every((g) => g.endsAt?.toISOString() === endsAt)).toBe(true);
		expect(sent).toHaveLength(1);
		expect(sent[0].to).toBe(person.email);
		// The mailbox alone does not open what was granted.
		await db
			.update(s.user)
			.set({ emailVerified: true })
			.where(eq(s.user.id, person.id));
		const guest = { userId: person.id, sessionId: randomUUID() };
		await db.insert(s.session).values({
			id: guest.sessionId,
			userId: guest.userId,
			token: randomUUID(),
			expiresAt: new Date(Date.now() + 3600_000),
		});
		const [access] = await db
			.select({ open: signedIn(guest), read: can(guest, "accounting.view") })
			.from(s.user)
			.limit(1);
		expect(access).toEqual({ open: false, read: false });
		await expect(
			register.apply(chief, { kind: "remind", userId: person.id }),
		).rejects.toThrow("already signed in");

		await register.apply(chief, {
			kind: "office",
			title: "Manager",
			type: "officer",
		});
		const [office] = await db.select().from(s.offices);
		const manager = change.parse({
			kind: "invite",
			name: "Sample Manager",
			email: "manager@example.test",
			officeId: office.id,
			endsAt,
		});
		expect(await register.apply(chief, manager)).toBe(true);
		const [term] = await db.select().from(s.officeTerms);
		expect(term.endsAt?.toISOString()).toBe(endsAt);
		// The position is taken. Nothing of the second invitation remains.
		await expect(
			register.apply(
				chief,
				change.parse({ ...manager, email: "other@example.test" }),
			),
		).rejects.toThrow("holds this position");
		expect(
			await db
				.select()
				.from(s.user)
				.where(eq(s.user.email, "other@example.test")),
		).toEqual([]);
		expect(
			await register.apply(chief, { kind: "remind", userId: term.userId }),
		).toBe(true);
		expect(sent).toHaveLength(3);
	});
});
