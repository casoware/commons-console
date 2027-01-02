// The last evening of a fiscal year. In UTC it is the next year already.
import { randomUUID as uid } from "node:crypto";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { afterAll, beforeAll, expect, it } from "vitest";
import * as s from "#/db/schema";
import { scratchDatabase } from "#/db/testing";
import { zonedFormat } from "../access/time";
import { readFigures } from "../accounting/figures.server";
import { currentYears } from "../accounting/fiscal.server";
import { postManual } from "../accounting/journal.server";
import type { Tx } from "../billing/context.server";
import { periodChoices } from "./periods";
import type { ReportId } from "./statement";
import { buildStatement } from "./statements.server";

// One connection that is never given up, because the clock is set in it.
const { pool, ...scratch } = scratchDatabase("evening", {
	max: 1,
	idleTimeoutMillis: 0,
});
const db = drizzle(pool, { schema: s });
const a = { userId: uid(), sessionId: uid() };
const evening = "2031-01-01T00:30:00Z";
const write = <T>(work: (tx: Tx) => Promise<T>) =>
	db.transaction((tx) => work(tx as Tx));

beforeAll(async () => {
	await scratch.create();
	await migrate(db, { migrationsFolder: "drizzle" });
	// A clock that this file sets stands in front of the one of the database.
	await pool.query(`create schema clock;
create function clock.statement_timestamp() returns timestamptz language sql stable as $$ select '${evening}'::timestamptz $$;
set search_path to clock, pg_catalog, public`);
	await db.insert(s.user).values({
		id: a.userId,
		name: "Sample",
		email: "sample@example.test",
		emailVerified: true,
		twoFactorEnabled: true,
	});
	await db.insert(s.session).values({
		id: a.sessionId,
		userId: a.userId,
		token: uid(),
		expiresAt: new Date("2040-01-01"),
		factorVerified: true,
	});
	await db.insert(s.association).values({
		administratorId: a.userId,
		displayName: "Maple Hollow Homeowners Association",
		timezone: "America/New_York",
	});
	await db.insert(s.accessGrants).values(
		["view", "post", "correct"].map((action) => ({
			role: "administrator",
			userId: a.userId,
			action: `accounting.${action}`,
			startsAt: new Date(0),
		})),
	);
});
afterAll(scratch.drop);

it("keeps an entry of the last evening in the year that ends", async () => {
	const [fund] = await db
		.insert(s.funds)
		.values({ code: "RS", name: "Reserve", kind: "reserve" })
		.returning();
	const [cash, interest] = await db
		.insert(s.ledgerAccounts)
		.values([
			{ code: "1000", name: "Savings", kind: "asset" },
			{ code: "4000", name: "Interest", kind: "income" },
		])
		.returning();
	await db
		.insert(s.bankAccounts)
		.values({ kind: "savings", actorId: a.userId, accountId: cash.id });
	await write(currentYears);
	// The day that a new entry starts with, and the year that is offered first.
	const { today, zone } = await readFigures(a, db);
	expect(today).toBe("2030-12-31");
	const [present] = periodChoices(today, { month: 12, day: 31 }, today);
	expect(present).toMatchObject({ from: "2030-01-01", to: "2030-12-31" });
	await write((tx) =>
		postManual(tx, a, {
			requestId: uid(),
			kind: "manual",
			currency: "USD",
			accountingDate: today,
			reference: "Interest",
			lines: [
				{ fundId: fund.id, accountId: cash.id, side: "debit", cents: 411 },
				{ fundId: fund.id, accountId: interest.id, side: "credit", cents: 411 },
			],
		}),
	);
	const shown = (report: ReportId, from: string, to: string, label: string) =>
		write(async (tx) => {
			const { lines } = await buildStatement(tx, a, { report, from, to });
			const line = lines.find((one) => one.label === label);
			return (
				line?.cells?.filter((cell) => typeof cell === "number").at(-1) ?? 0
			);
		});
	const old = [present.from, present.to] as const;
	const next = ["2031-01-01", "2031-12-31"] as const;
	const own = "4000 · Interest";
	for (const [report, label] of [
		["income", "Total income"],
		["cash", "Total received"],
		["reserve", "Total added"],
		["trial", own],
		["ledger", "Interest"],
		["balance", "Result of this fiscal year"],
	] as const) {
		expect([report, await shown(report, ...old, label)]).toEqual([report, 411]);
		expect([report, await shown(report, ...next, label)]).toEqual([report, 0]);
	}
	// A position keeps it in both years.
	expect(await shown("balance", ...old, "Total assets")).toBe(411);
	expect(await shown("balance", ...next, "Total assets")).toBe(411);
	expect(await shown("balance", ...next, "Results of earlier years")).toBe(411);
	// What a printed page says about when it was made.
	expect(zonedFormat(zone).format(new Date(evening))).toMatch(
		/^Dec 31, 2030, 7:30.PM EST$/,
	);
});
