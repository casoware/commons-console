import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import pg from "pg";
import { expect, it } from "vitest";
import * as schema from "#/db/schema";
import { env } from "#/env";
import type { EntryInput } from "./journal";
import { postEntry, reverseEntry } from "./journal.server";
import type { SetupChange } from "./setup";
import { changeSetup } from "./setup.server";

it("guards chart changes and posts each balanced source once with an immutable history", async () => {
	const name = `journal_${randomUUID().replaceAll("-", "")}`;
	const admin = new pg.Pool({ connectionString: env.DATABASE_URL });
	const url = new URL(env.DATABASE_URL);
	url.pathname = `/${name}`;
	const pool = new pg.Pool({ connectionString: url.toString() });
	const db = drizzle(pool, { schema });
	try {
		await admin.query(`create database "${name}"`);
		await migrate(db, { migrationsFolder: "drizzle" });
		const actor = { userId: randomUUID(), sessionId: randomUUID() };
		await db.insert(schema.user).values({
			id: actor.userId,
			name: "Member",
			email: `${actor.userId}@example.test`,
			emailVerified: true,
			twoFactorEnabled: true,
		});
		await db.insert(schema.session).values({
			id: actor.sessionId,
			userId: actor.userId,
			token: randomUUID(),
			expiresAt: new Date(Date.now() + 300000),
			factorVerified: true,
		});
		await db
			.insert(schema.association)
			.values({ administratorId: actor.userId, acceptedAt: new Date() });
		const save = (input: SetupChange) => changeSetup(actor, input, db);
		const account = {
			operation: "account",
			code: "1000",
			name: "Cash",
			kind: "asset",
		} as const;
		await expect(save(account)).rejects.toThrow(/access/);
		await db
			.insert(schema.accessGrants)
			.values(
				["accounting.view", "accounting.post", "accounting.correct"].map(
					(action) => ({ userId: actor.userId, role: "board", action }),
				),
			);
		await save(account);
		await save({
			operation: "account",
			kind: "equity",
			code: "3000",
			name: "Balance",
		});
		await save({
			operation: "fund",
			kind: "operating",
			code: "OP",
			name: "Operating",
		});
		await save({
			operation: "fund",
			kind: "reserve",
			code: "RS",
			name: "Reserve",
		});
		const [cash, equity] = await db
			.select()
			.from(schema.ledgerAccounts)
			.orderBy(schema.ledgerAccounts.code);
		const [first, second] = await db
			.select()
			.from(schema.funds)
			.orderBy(schema.funds.code);
		const period = {
			operation: "period",
			startsOn: "2024-01-01",
			endsOn: "2024-06-30",
		} as const;
		await expect(save(period)).rejects.toThrow(/Confirm/);
		await db
			.update(schema.association)
			.set({ fiscalEndMonth: 6, fiscalEndDay: 30 });
		const race = await Promise.allSettled([
			save(period),
			save({ ...period, startsOn: "2024-02-01" }),
		]);
		expect(race.filter((r) => r.status === "fulfilled")).toHaveLength(1);
		const input: EntryInput = {
			sourceType: "transfer",
			sourceId: randomUUID(),
			kind: "transfer",
			currency: "USD",
			accountingDate: "2024-05-01",
			reference: "Transfer",
			lines: [
				{ fundId: first.id, purpose: "cash", side: "credit", cents: 125 },
				{ fundId: first.id, accountId: equity.id, side: "debit", cents: 125 },
				{ fundId: second.id, purpose: "cash", side: "debit", cents: 125 },
				{ fundId: second.id, accountId: equity.id, side: "credit", cents: 125 },
			],
		};
		const post = (entry: EntryInput = input) =>
			db.transaction((tx) => postEntry(tx, actor, entry));
		await expect(post()).rejects.toThrow(/Map/);
		for (const fund of [first, second])
			await save({
				operation: "map",
				purpose: "cash",
				fundId: fund.id,
				accountId: cash.id,
				revision: 0,
			});
		await expect(
			post({ ...input, lines: [input.lines[0], input.lines[2]] }),
		).rejects.toThrow(/balance/);
		expect(await db.select().from(schema.journalEntries)).toHaveLength(0);
		const [a, b] = await Promise.all([post(), post()]);
		expect(a.id).toBe(b.id);
		expect(a.replayed).not.toBe(b.replayed);
		await expect(post({ ...input, reference: "Changed" })).rejects.toThrow(
			/different posting/,
		);
		await save({
			operation: "edit",
			entity: "account",
			id: cash.id,
			code: "1010",
			name: "Bank",
			active: true,
			revision: 1,
		});
		const reversed = await db.transaction((tx) =>
			reverseEntry(tx, actor, {
				entryId: a.id,
				accountingDate: "2024-06-01",
				reference: "Correction",
			}),
		);
		const [original] = await db
			.select()
			.from(schema.journalLines)
			.where(eq(schema.journalLines.entryId, a.id))
			.orderBy(schema.journalLines.position);
		const [offset] = await db
			.select()
			.from(schema.journalLines)
			.where(eq(schema.journalLines.entryId, reversed.id))
			.orderBy(schema.journalLines.position);
		expect(original.accountCode).toBe("1000");
		expect(offset.accountId).toBe(original.accountId);
		expect(offset.side).toBe("debit");
		expect(offset.cents).toBe(original.cents);
		await expect(
			db.update(schema.journalEntries).set({ reference: "Edited" }),
		).rejects.toThrow();
		await expect(db.delete(schema.journalLines)).rejects.toThrow();
		await db.update(schema.fiscalPeriods).set({ locked: true });
		await expect(post({ ...input, sourceId: randomUUID() })).rejects.toThrow(
			/open period/,
		);
		expect(await db.select().from(schema.journalEntries)).toHaveLength(2);
	} finally {
		await pool.end();
		await admin.query(`drop database if exists "${name}" with (force)`);
		await admin.end();
	}
});
