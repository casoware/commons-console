import { randomUUID } from "node:crypto";
import { eq, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { expect, it } from "vitest";
import * as schema from "#/db/schema";
import { scratchDatabase } from "#/db/testing";
import { type Actor, can, canQueued } from "./access.server";
import { createRegister } from "./register.server";
import { actForOffice } from "./testing";

it("checks active grants for live sessions and queued work across succession", async () => {
	const scratch = scratchDatabase("access");
	const db = drizzle(scratch.pool, { schema });
	try {
		await scratch.create();
		await migrate(db, { migrationsFolder: "drizzle" });
		const create = (): Actor => ({
			userId: randomUUID(),
			sessionId: randomUUID(),
		});
		const manager = create(),
			owner = create(),
			deputy = create(),
			accountant = create();
		for (const { userId, sessionId } of [manager, owner, deputy, accountant]) {
			await db.insert(schema.user).values({
				id: userId,
				name: "Member",
				email: `${userId}@example.test`,
				emailVerified: true,
				twoFactorEnabled: true,
			});
			await db.insert(schema.session).values({
				id: sessionId,
				userId,
				token: randomUUID(),
				expiresAt: new Date(Date.now() + 300000),
				factorVerified: true,
			});
		}
		const register = createRegister(db);
		const [adminGrant] = await db
			.insert(schema.accessGrants)
			.values({
				role: "administrator",
				action: "access.manage",
				userId: manager.userId,
			})
			.returning();
		const yes = async (predicate: ReturnType<typeof can>) =>
			(await db.select({ passed: predicate }).from(schema.user).limit(1))[0]
				.passed;
		await expect(
			register.apply(manager, {
				kind: "revoke",
				subject: "grant",
				id: adminGrant.id,
			}),
		).rejects.toThrow("last superuser");
		expect(await register.read(owner)).toBeNull();
		const office = {
			kind: "office" as const,
			title: "Finance",
			type: "officer" as const,
		};
		expect(await register.apply(owner, office)).toBe(false);
		expect(await register.apply(manager, office)).toBe(true);
		const officeId = (await register.read(manager))?.positions[0].id;
		if (!officeId) throw new Error();
		const period = {
			startsAt: new Date(Date.now() - 60000).toISOString(),
			expectedEnd: new Date(Date.now() + 3600000).toISOString(),
		};
		expect(
			await register.apply(manager, {
				kind: "term",
				userId: owner.userId,
				officeId,
				...period,
			}),
		).toBe(true);
		await expect(
			register.apply(manager, {
				kind: "term",
				userId: deputy.userId,
				officeId,
				...period,
			}),
		).rejects.toThrow("Member holds this position.");
		const propertyId = randomUUID(),
			mailboxId = randomUUID();
		await db.insert(schema.properties).values({
			id: propertyId,
			lotId: "1",
			streetAddress: "1 Sample Street",
			status: "active",
			createdBy: manager.userId,
		});
		await db.insert(schema.mailboxes).values({
			id: mailboxId,
			title: "Fixture",
			address: "shared@example.test",
			kind: "Board",
		});
		expect(
			await register.apply(manager, {
				kind: "grant",
				role: "owner",
				userId: owner.userId,
				propertyId,
				actions: ["home.view"],
			}),
		).toBe(true);
		expect(
			await register.apply(manager, {
				kind: "grant",
				role: "accountant",
				userId: accountant.userId,
				actions: ["accounting.view"],
			}),
		).toBe(true);
		expect(
			await register.apply(manager, {
				kind: "grant",
				role: "accountant",
				userId: accountant.userId,
				actions: ["accounting.post"],
			}),
		).toBe(false);
		expect(await yes(can(accountant, "accounting.view"))).toBe(true);
		expect(await yes(can(accountant, "accounting.post"))).toBe(false);
		expect(await yes(can(owner, "home.view", { propertyId }))).toBe(true);
		expect(
			await yes(can(owner, "home.view", { propertyId: randomUUID() })),
		).toBe(false);
		expect(await yes(can(owner, "home.view"))).toBe(false);
		expect(
			await register.apply(manager, {
				kind: "grant",
				role: "officer",
				officeId,
				actions: ["mailbox.send"],
				mailboxId,
			}),
		).toBe(true);
		const current = await register.read(manager);
		const grant = current?.permissions.find((p) => p.action === "mailbox.send");
		const term = current?.appointments[0];
		if (!term || !grant) throw new Error();
		const delegation = {
			kind: "delegate" as const,
			userId: deputy.userId,
			termId: term.id,
			grantId: grant.id,
			endsAt: new Date(Date.now() + 300000).toISOString(),
		};
		expect(await register.apply(manager, delegation)).toBe(true);
		expect(await actForOffice(db, accountant, officeId)).toBe(false);
		for (const actor of [deputy, owner]) {
			expect(await actForOffice(db, actor, officeId)).toBe(true);
			actor.officeId = officeId;
			expect(await yes(can(actor, "mailbox.send", { mailboxId }))).toBe(true);
			expect(await yes(can(actor, "mailbox.reply", { mailboxId }))).toBe(false);
			expect(
				await yes(can(actor, "mailbox.send", { mailboxId: randomUUID() })),
			).toBe(false);
			expect(await yes(canQueued(actor, "mailbox.send", { mailboxId }))).toBe(
				true,
			);
		}
		await db
			.update(schema.delegations)
			.set({ startsAt: sql`now()+interval '1 minute'` });
		expect(await yes(canQueued(deputy, "mailbox.send", { mailboxId }))).toBe(
			false,
		);
		await db.update(schema.delegations).set({
			startsAt: sql`now()-interval '1 minute'`,
			endsAt: sql`now()-interval '1 second'`,
		});
		expect(await yes(can(deputy, "mailbox.send", { mailboxId }))).toBe(false);
		await db
			.update(schema.officeTerms)
			.set({ endsAt: sql`now()-interval '1 second'` })
			.where(eq(schema.officeTerms.id, term.id));
		expect(await yes(can(owner, "mailbox.send", { mailboxId }))).toBe(false);
		expect(await yes(canQueued(owner, "mailbox.send", { mailboxId }))).toBe(
			false,
		);
		expect((await register.context(owner)).actions).toEqual([]);
		expect(await register.selectContext(owner, "homeowner")).toBe(true);
		delete owner.officeId;
		expect(await yes(can(owner, "home.view", { propertyId }))).toBe(true);
		expect(
			await register.apply(manager, {
				kind: "term",
				officeId,
				userId: accountant.userId,
				expectedEnd: period.expectedEnd,
			}),
		).toBe(true);
		expect(await actForOffice(db, owner, officeId)).toBe(false);
		expect(await actForOffice(db, accountant, officeId)).toBe(true);
		expect(
			await yes(
				can({ ...accountant, officeId }, "mailbox.send", { mailboxId }),
			),
		).toBe(true);
		expect(
			await register.apply(manager, {
				kind: "revoke",
				subject: "grant",
				id: grant.id,
			}),
		).toBe(true);
		expect(
			await yes(
				canQueued({ ...accountant, officeId }, "mailbox.send", { mailboxId }),
			),
		).toBe(false);
	} finally {
		await scratch.drop();
	}
});
