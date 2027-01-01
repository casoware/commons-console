import { randomUUID } from "node:crypto";
import { eq, sql } from "drizzle-orm";
import { expect, it } from "vitest";
import * as s from "#/db/schema";
import { associations } from "../migration/testing";
import { admit, steady } from "./guard.server";
import { consume, prune } from "./limiter.server";
import { type Limits, limitsOf, waitText } from "./model";
import { readProtection, saveProtection } from "./settings.server";

const association = associations();
const request = (ip: string, headers: Record<string, string> = {}) =>
	Object.assign(new Request("http://127.0.0.1:3000/", { headers }), { ip });

it("holds a limit under requests at the same time, whatever they claim", () =>
	association(async ({ db }) => {
		await db.update(s.protectionSettings).set({ limits: { form: 5 } });
		const answers = await Promise.all(
			Array.from({ length: 30 }, (_, i) =>
				admit(
					db,
					"form",
					request("192.0.2.1", { "x-forwarded-for": `203.0.113.${i}` }),
				),
			),
		);
		const refused = answers.filter((answer) => answer !== null);
		expect(refused).toHaveLength(25);
		for (const answer of refused) {
			const wait = Number(answer.headers.get("Retry-After"));
			expect([answer.status, answer.headers.get("Cache-Control")]).toEqual([
				429,
				"private, no-store",
			]);
			expect(wait).toBeGreaterThan(0);
			expect(await answer.json()).toEqual({
				ok: false,
				message: waitText(wait),
			});
		}
		// One network, one entry. Another network and an account go on.
		expect(await admit(db, "form", request("192.0.2.2"))).toBeNull();
		expect(await admit(db, "form", request("192.0.2.1"), "one")).toBeNull();
		const events = await db
			.select()
			.from(s.auditEvents)
			.where(eq(s.auditEvents.action, "limit.reach"));
		expect(events.map((event) => [event.subjectId, event.metadata])).toEqual([
			["form", { address: "192.0.2.1" }],
		]);
		const keys = await db.select().from(s.accountAttempts);
		expect(JSON.stringify(keys)).not.toContain("192.0.2");
	}));

it("starts again after the period and removes only what ended", () =>
	association(async ({ db }) => {
		await db.update(s.protectionSettings).set({ limits: { inbox: 2 } });
		const count = async () =>
			(await consume(db, "inbox", "A@example.test")).allowed;
		expect([await count(), await count(), await count()]).toEqual([
			true,
			true,
			false,
		]);
		await db
			.update(s.accountAttempts)
			.set({ resetsAt: sql`statement_timestamp()-interval '1 second'` });
		expect(await count()).toBe(true);
		await consume(db, "inbox", "old@example.test");
		expect(await prune(db)).toBe(0);
		await db
			.update(s.accountAttempts)
			.set({ resetsAt: sql`statement_timestamp()-interval '1 second'` });
		await consume(db, "inbox", "new@example.test");
		expect(await prune(db)).toBe(2);
		expect(await db.select().from(s.accountAttempts)).toHaveLength(1);
	}));

it("lets only an administrator see and change the limits", () =>
	association(async ({ db, operator }) => {
		const admin = await operator(["access.manage"]);
		const other = await operator(["forms.assign"]);
		const incoming = request("192.0.2.9", { "x-forwarded-for": "203.0.113.1" });
		expect(await readProtection(db, other, incoming)).toBeNull();
		const shown = await readProtection(db, admin, incoming);
		expect(shown).toMatchObject({
			address: "192.0.2.9",
			hops: 0,
			ignored: true,
			revision: 0,
			limits: limitsOf(null),
		});
		const limits: Limits = { ...limitsOf(null), form: 7 };
		for (const [actor, input] of [
			[other, { revision: 0, limits }],
			[admin, { revision: 1, limits }],
			[admin, { revision: 0, limits: { ...limits, form: 0 } }],
			[admin, { revision: 0, limits: { ...limits, more: 1 } }],
			[admin, { revision: 0, limits: { form: 7 } }],
		] as const)
			expect((await saveProtection(db, actor, input)).ok).toBe(false);
		expect(
			await saveProtection(db, admin, { revision: 0, limits }),
		).toMatchObject({ ok: true });
		expect((await readProtection(db, admin, incoming))?.limits.form).toBe(7);
		const [event] = await db
			.select()
			.from(s.auditEvents)
			.where(eq(s.auditEvents.action, "limit.update"));
		expect(event.metadata).toEqual({ officeId: null, form: "20 to 7" });
	}));

it("answers fast and slow work at the same beat, also when it fails", async () => {
	for (const [spent, total] of [
		[1, 250],
		[90, 250],
		[249, 250],
		[251, 500],
	]) {
		let clock = 0;
		const run = (work: () => Promise<unknown>) =>
			steady(
				work,
				() => clock,
				async (ms) => {
					clock += ms;
				},
			);
		await run(async () => {
			clock += spent;
		});
		expect(clock).toBe(total);
		const id = randomUUID();
		await expect(
			run(async () => {
				clock += spent;
				throw new Error(id);
			}),
		).rejects.toThrow(id);
		expect(clock).toBe(total * 2);
	}
});
