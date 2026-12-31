import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import pg from "pg";
import { expect, it } from "vitest";
import * as s from "#/db/schema";
import { env } from "#/env";
import type { Actor } from "../access/access.server";
import { evidenceStore } from "./evidence.server";
import { type Command, command } from "./input";
import { changeVendor } from "./payables.server";
import { readVendors } from "./read.server";
import { remindVendors } from "./reminders.server";

it("protects private files, approved bids and current officer reminders", async () => {
	const name = `payables_${randomUUID().replaceAll("-", "")}`;
	const admin = new pg.Pool({ connectionString: env.DATABASE_URL });
	const url = new URL(env.DATABASE_URL);
	url.pathname = `/${name}`;
	const pool = new pg.Pool({ connectionString: url.toString() });
	const db = drizzle(pool, { schema: s });
	const directory = await mkdtemp(join(tmpdir(), "vendor-test-"));
	const store = evidenceStore(directory);
	try {
		await admin.query(`create database "${name}"`);
		await migrate(db, { migrationsFolder: "drizzle" });
		async function person(actions: string[]) {
			const actor = { userId: randomUUID(), sessionId: randomUUID() };
			await db.insert(s.user).values({
				id: actor.userId,
				name: "Example",
				email: `${actor.userId}@example.test`,
				emailVerified: true,
				twoFactorEnabled: true,
			});
			await db.insert(s.session).values({
				id: actor.sessionId,
				userId: actor.userId,
				token: randomUUID(),
				expiresAt: new Date(Date.now() + 300000),
				factorVerified: true,
			});
			await db.insert(s.accessGrants).values(
				actions.map((action) => ({
					userId: actor.userId,
					role: "administrator",
					action,
				})),
			);
			return actor;
		}
		const shared = ["vendors.view", "payables.view", "accounting.view"];
		const adminUser = await person([
			...shared,
			"vendors.correct",
			"vendors.approve",
			"meetings.manage",
			"vendors.private",
			"access.manage",
			"accounting.post",
			"payables.draft",
			"payables.pay",
		]);
		const reviewer = await person([
			...shared,
			"accounting.approve",
			"accounting.post",
		]);
		const reader = await person(["vendors.view"]);
		const save = (input: Command, a: Actor = adminUser) =>
			changeVendor(db, a, command.parse(input), store);
		await db
			.insert(s.association)
			.values({ administratorId: adminUser.userId, acceptedAt: new Date() });
		const [office] = await db
			.insert(s.offices)
			.values([
				{ kind: "officer", title: "First" },
				{ kind: "officer", title: "Second" },
			])
			.returning();
		const profile = {
			displayName: "Fixture",
			legalName: "Fixture Ltd",
			categories: ["Roofing"],
			contacts: "Desk",
			preferred: "Desk",
			terms: "",
			notes: "",
			assignments: "Inspect",
			responsibleOfficeId: office.id,
		};
		const vendorId = await save({ action: "profile", profile });
		const other = await save({
			action: "profile",
			profile: {
				...profile,
				displayName: "Second firm",
				legalName: "Second Ltd",
			},
		});
		const first = {
			action: "bid",
			project: "Inspection",
			scope: "Site",
			basis: "Each visit",
			received: "2000-01-01",
			cents: 500,
			vendorId,
		} as const;
		const bidId = await save(first);
		const second = await save({ ...first, cents: 300, vendorId: other });
		const createdBy = adminUser.userId;
		const [meeting] = await db
			.insert(s.meetings)
			.values({
				kind: "board",
				title: "Selection",
				audience: "board",
				location: "Room",
				startsAt: new Date(0),
				endsAt: new Date(100),
				createdBy,
				agenda: "Review",
			})
			.returning();
		const resolution = {
			meetingId: meeting.id,
			createdBy,
			title: "Confidential decision",
			rationale: "Private minutes",
		};
		const [adopted, rejected] = await db
			.insert(s.meetingResolutions)
			.values([
				{ ...resolution, decision: "adopted" },
				{ ...resolution, decision: "rejected" },
			])
			.returning();
		const award = {
			action: "award",
			bidId,
			resolutionId: adopted.id,
			rationale: "Insurance",
			starts: "2000-01-01",
			ends: null,
			expiresReminder: null,
			renewOpens: null,
			renewBy: "2099-01-01",
			renewReminder: "2000-01-01",
			cancelOpens: null,
			cancelBy: null,
			cancelReminder: null,
		} as const;
		await expect(save(award)).rejects.toThrow();
		await db
			.update(s.meetings)
			.set({ minutesApprovedAt: new Date() })
			.where(eq(s.meetings.id, meeting.id));
		await expect(save(award, reviewer)).rejects.toThrow();
		await expect(
			save({ ...award, resolutionId: rejected.id }),
		).rejects.toThrow();
		await expect(
			save({ ...award, cancelReminder: "2000-01-01" }),
		).rejects.toThrow();
		await save(award);
		await expect(save({ ...award, bidId: second })).rejects.toThrow();
		await expect(save(first)).rejects.toThrow();
		const evidence = {
			action: "record",
			vendorId,
			kind: "insurance",
			label: "Restricted reference",
			details: "Private limit",
			effective: "2000-01-01",
			expires: "2099-02-01",
			remind: "2000-01-01",
			bidId,
			replaces: null,
			file: {
				name: "restricted.pdf",
				body: Buffer.from("synthetic").toString("base64"),
			},
		} as const;
		await expect(save({ ...evidence, vendorId: other })).rejects.toThrow();
		const old = await save(evidence);
		await save({ ...evidence, replaces: old });
		await save({
			...evidence,
			kind: "service",
			label: "Consultation",
			details: "Site visit",
			expires: null,
			remind: null,
			file: undefined,
		});
		const account = (a: Actor) =>
			readVendors(db, a, { contracts: true }).then((v) => v.contracts);
		const view = await account(reader);
		expect(view.proposals.map((b) => b.cents)).toEqual([300, 500]);
		expect(view.contracts[0].bidId).toBe(bidId);
		expect(view.history).toHaveLength(1);
		expect(JSON.stringify(view)).not.toMatch(
			/Private|Confidential|restricted/i,
		);
		const full = await account(adminUser);
		expect(full.contracts[0].resolution).toBe(resolution.title);
		const file = full.attachments[0].id;
		expect(await (await store.downloadRecord(db, adminUser, file)).text()).toBe(
			"synthetic",
		);
		await expect(store.downloadRecord(db, reader, file)).rejects.toThrow();
		await db
			.insert(s.accessGrants)
			.values({ role: "officer", officeId: office.id, action: "vendors.view" });
		const term = {
			officeId: office.id,
			startsAt: new Date(0),
			endsAt: new Date("2099-01-01"),
		};
		await db.insert(s.officeTerms).values([
			{ ...term, userId: reader.userId, revokedAt: new Date() },
			{ ...term, userId: reviewer.userId },
		]);
		expect(await remindVendors(db)).toBe(1);
		expect(await remindVendors(db)).toBe(0);
		await db.insert(s.accessGrants).values({
			role: "officer",
			officeId: office.id,
			action: "vendors.private",
		});
		expect(await remindVendors(db)).toBe(1);
		expect(await remindVendors(db)).toBe(0);
		const sent = await db.select().from(s.notifications);
		expect(sent.map((t) => t.recipientId)).toEqual([
			reviewer.userId,
			reviewer.userId,
		]);
		expect(JSON.stringify(sent)).not.toContain("Insurance");
		await db
			.update(s.accessGrants)
			.set({ revokedAt: new Date() })
			.where(eq(s.accessGrants.action, "vendors.private"));
		await expect(store.downloadRecord(db, adminUser, file)).rejects.toThrow();
	} finally {
		await pool.end();
		await admin.query(`drop database if exists "${name}"`);
		await admin.end();
		await rm(directory, { recursive: true, force: true });
	}
}, 20000);
