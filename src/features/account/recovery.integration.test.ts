import { randomUUID } from "node:crypto";
import { eq, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import pg from "pg";
import { expect, it } from "vitest";
import * as s from "#/db/schema";
import { env } from "#/env";
import { auth } from "#/lib/auth";
import { verified } from "../access/access-sql.server";
import {
	authorizeRecovery,
	cancelRecovery,
	completeRecovery,
	recoveryOptions,
} from "./recovery.server";

it("binds one recovery to the original factor, approved evidence, current named custodian and verified address", async () => {
	const name = `recover_${randomUUID().replaceAll("-", "")}`;
	const admin = new pg.Pool({ connectionString: env.DATABASE_URL });
	const url = new URL(env.DATABASE_URL);
	url.pathname = `/${name}`;
	const pool = new pg.Pool({ connectionString: url.toString() });
	const db = drizzle(pool, { schema: s });
	try {
		await admin.query(`create database "${name}"`);
		await migrate(db, { migrationsFolder: "drizzle" });
		async function create() {
			const a = { userId: randomUUID(), sessionId: randomUUID() };
			await db.insert(s.user).values({
				id: a.userId,
				name: "Fixture",
				email: `${a.userId}@example.test`,
				emailVerified: true,
				twoFactorEnabled: true,
			});
			await db.insert(s.session).values({
				id: a.sessionId,
				userId: a.userId,
				token: randomUUID(),
				expiresAt: new Date(Date.now() + 300000),
				factorVerified: true,
			});
			await db.insert(s.account).values({
				id: randomUUID(),
				userId: a.userId,
				providerId: "credential",
				accountId: a.userId,
				password: randomUUID(),
			});
			await db.insert(s.twoFactor).values({
				id: randomUUID(),
				userId: a.userId,
				secret: randomUUID(),
				backupCodes: randomUUID(),
				verified: true,
			});
			return a;
		}
		const custodian = await create(),
			target = await create(),
			other = await create();
		const documentId = randomUUID(),
			evidenceId = randomUUID();
		await db.insert(s.documents).values({
			id: documentId,
			createdBy: custodian.userId,
			currentVersion: 1,
			evidence: "recovery",
		});
		await db.insert(s.documentVersions).values({
			id: evidenceId,
			documentId,
			version: 1,
			storageKey: randomUUID(),
			sha256: randomUUID(),
			name: "Fixture",
			byteCount: 1,
			contentType: "text/plain",
			createdBy: custodian.userId,
		});
		const [grant] = await db
			.insert(s.accessGrants)
			.values({
				userId: custodian.userId,
				role: "administrator",
				action: "account.recover",
			})
			.returning();
		const input = { targetId: target.userId, evidenceId, approved: true };
		const password = randomUUID();
		let token = "";
		const send = async (recipient: string, proof: string) => {
			expect(recipient === `${target.userId}@example.test`).toBe(true);
			token = proof;
		};
		const approve = () => authorizeRecovery(custodian, input, db, send);
		expect(await recoveryOptions(other, db)).toBeNull();
		await expect(authorizeRecovery(other, input, db, send)).rejects.toThrow();
		await expect(
			authorizeRecovery(
				custodian,
				{ ...input, targetId: custodian.userId },
				db,
				send,
			),
		).rejects.toThrow();
		await expect(
			authorizeRecovery(
				custodian,
				{ ...input, evidenceId: randomUUID() },
				db,
				send,
			),
		).rejects.toThrow();
		await expect(
			authorizeRecovery(custodian, { ...input, approved: false }, db, send),
		).rejects.toThrow();
		await approve();
		expect(
			await db
				.select()
				.from(s.session)
				.where(eq(s.session.id, target.sessionId)),
		).toHaveLength(0);
		const options = await recoveryOptions(custodian, db);
		if (!options) throw new Error();
		expect(options.activeRequests).toHaveLength(1);
		await cancelRecovery(custodian, options.activeRequests[0].id, db);
		await expect(completeRecovery(token, password, db)).rejects.toThrow();
		await approve();
		await db
			.update(s.accessGrants)
			.set({
				startsAt: sql`now()-interval '1 day'`,
				endsAt: sql`now()-interval '1 hour'`,
			})
			.where(eq(s.accessGrants.id, grant.id));
		await expect(completeRecovery(token, password, db)).rejects.toThrow();
		await db
			.update(s.accessGrants)
			.set({ endsAt: null })
			.where(eq(s.accessGrants.id, grant.id));
		await approve();
		// A library document is no evidence, whatever rights the custodian holds.
		await db.insert(s.accessGrants).values({
			userId: custodian.userId,
			role: "administrator",
			action: "documents.correct",
		});
		const classify = (evidence: "recovery" | null) =>
			db
				.update(s.documents)
				.set({ evidence })
				.where(eq(s.documents.id, documentId));
		await classify(null);
		expect((await recoveryOptions(custodian, db))?.evidence).toEqual([]);
		await expect(approve()).rejects.toThrow();
		await expect(completeRecovery(token, password, db)).rejects.toThrow();
		await classify("recovery");
		const previous = token;
		await approve();
		await expect(completeRecovery(previous, password, db)).rejects.toThrow();
		await db.insert(s.session).values({
			id: target.sessionId,
			userId: target.userId,
			token: randomUUID(),
			expiresAt: new Date(Date.now() + 300000),
			factorVerified: true,
		});
		const results = await Promise.allSettled([
			completeRecovery(token, password, db),
			completeRecovery(token, password, db),
		]);
		expect(results.filter((v) => v.status === "fulfilled")).toHaveLength(1);
		await expect(completeRecovery(token, password, db)).rejects.toThrow();
		const [account] = await db
			.select()
			.from(s.account)
			.where(eq(s.account.userId, target.userId));
		expect(
			!!account.password &&
				(await (
					await auth.$context
				).password.verify({ hash: account.password, password })),
		).toBe(true);
		expect(
			await db
				.select()
				.from(s.twoFactor)
				.where(eq(s.twoFactor.userId, target.userId)),
		).toHaveLength(0);
		const [person] = await db
			.select()
			.from(s.user)
			.where(eq(s.user.id, target.userId));
		expect(person.emailVerified).toBe(true);
		expect(person.twoFactorEnabled).toBe(false);
		expect(
			await db
				.select()
				.from(s.session)
				.where(eq(s.session.id, target.sessionId)),
		).toHaveLength(0);
		// With authority, every sign-in starts with an unverified session.
		await db.insert(s.accessGrants).values({
			userId: target.userId,
			role: "accountant",
			action: "accounting.view",
		});
		await db.insert(s.session).values({
			id: target.sessionId,
			userId: target.userId,
			token: randomUUID(),
			expiresAt: new Date(Date.now() + 300000),
		});
		expect(
			(await db.select().from(s.session).where(verified(target))).length,
		).toBe(0);
		const audit = JSON.stringify([
			await db.select().from(s.auditEvents),
			await db.select().from(s.recoveries),
		]);
		expect(audit.includes(token) || audit.includes(password)).toBe(false);
	} finally {
		await pool.end();
		await admin.query(`drop database if exists "${name}"`);
		await admin.end();
	}
}, 20000);
