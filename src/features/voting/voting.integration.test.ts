import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import * as s from "#/db/schema";
import { env } from "#/env";
import { feed, update as send } from "../communications/notices.server";
import { update as meetingChange } from "../meetings/meetings.server";
import { change } from "./ballot.server";
import { dashboard, signals, summary } from "./dashboard.server";
import { results } from "./export.server";

const name = `voting_${randomUUID().replaceAll("-", "")}`;
const admin = new pg.Pool({ connectionString: env.DATABASE_URL });
const url = new URL(env.DATABASE_URL);
url.pathname = `/${name}`;
const pool = new pg.Pool({ connectionString: url.href });
const db = drizzle(pool, { schema: s });
const account = () => ({ userId: randomUUID(), sessionId: randomUUID() });
const board = account(),
	first = account(),
	second = account();
const createdBy = board.userId;
const future = (minutes: number) =>
	new Date(Date.now() + minutes * 60000).toISOString();
describe("single exercise across recorded channels", () => {
	beforeAll(async () => {
		await admin.query(`CREATE DATABASE "${name}"`);
		await migrate(db, { migrationsFolder: "drizzle" });
		for (const { userId, sessionId } of [board, first, second]) {
			await db.insert(s.user).values({
				id: userId,
				name: "Test",
				email: `${userId}@example.test`,
				emailVerified: true,
				twoFactorEnabled: true,
			});
			await db.insert(s.session).values({
				id: sessionId,
				userId,
				token: randomUUID(),
				expiresAt: new Date(future(15)),
				factorVerified: true,
			});
		}
		await db.insert(s.association).values({
			administratorId: createdBy,
			noticeChannels: ["Portal", "Email", "Postal mail"],
		});
		await db
			.insert(s.accessGrants)
			.values(
				[
					"meetings.view",
					"voting.manage",
					"voting.approve",
					"voting.register",
					"voting.count",
					"voting.certify",
					"voting.observe",
					"voting.board",
					"meetings.manage",
					"meetings.approve",
					"checklists.manage",
					"properties.view",
					"announcements.manage",
					"announcements.policy",
					"announcements.publish",
					"announcements.send",
				].map((action) => ({ userId: createdBy, role: "board", action })),
			);
		await db
			.insert(s.accessGrants)
			.values({ role: "visitor", action: "site.view" });
		await seed();
	});
	afterAll(async () => {
		try {
			await pool.end();
			await admin.query(`DROP DATABASE IF EXISTS "${name}"`);
		} finally {
			await admin.end();
		}
	});
	const propertyIds = [randomUUID(), randomUUID(), randomUUID()];
	const meetingId = randomUUID();
	const question = {
		title: "Adopt",
		description: "Vote",
		kind: "resolution",
		seats: 1,
		limit: 1,
		options: [
			{ name: "Yes", biography: "" },
			{ name: "No", biography: "" },
		],
	};
	const rules = {
		cutoff: "2023-07-01",
		opens: future(-10),
		closes: future(60),
		electorate: "membership",
		quorum: 2,
		presence: "participation",
		abstentionCounts: true,
		threshold: 50,
		denominator: "decisive",
		tie: "runoff",
		proxy: "substitution",
		joint: "either",
		representatives: true,
		channels: ["online", "paper", "in person"],
		authority: "Synthetic adopted rule",
	};
	const draft = {
		action: "draft",
		meetingId,
		binding: true,
		mode: "recorded",
		rules,
		question,
	};
	async function seed() {
		await db.insert(s.meetings).values({
			id: meetingId,
			title: "Meeting",
			kind: "annual",
			audience: "board",
			location: "Office",
			agenda: "Agenda",
			startsAt: new Date(),
			endsAt: new Date(future(60)),
			approvedAt: new Date(),
			approvedBy: createdBy,
			createdBy,
		});
		for (const [index, propertyId] of propertyIds.entries()) {
			await db.insert(s.properties).values({
				id: propertyId,
				lotId: String(index),
				streetAddress: "Street",
				status: "active",
				createdBy,
			});
			for (const { userId } of index === 0
				? [first, second]
				: index === 1
					? [first]
					: [second]) {
				const personId = randomUUID(),
					relationshipId = randomUUID(),
					grantId = randomUUID();
				await db.insert(s.people).values({
					id: personId,
					name: userId === first.userId ? "First" : "Second",
					kind: "individual",
					createdBy,
				});
				await db.insert(s.propertyRelationships).values({
					id: relationshipId,
					propertyId,
					personId,
					role: "owner",
					residence: "absentee",
					startsOn: "2021-01-01",
					createdBy,
				});
				for (const action of ["home.view", "voting.cast", "voting.proxy"])
					await db.insert(s.accessGrants).values({
						id: action === "home.view" ? grantId : randomUUID(),
						propertyId,
						role: "owner",
						action,
						userId,
					});
				await db.insert(s.invitations).values({
					userId,
					relationshipId,
					grantId,
					email: `${userId}@example.test`,
					expiresOn: "2038-01-01",
					claimedAt: new Date(),
					approvedAt: new Date(),
					approvedBy: createdBy,
					createdBy,
				});
			}
		}
	}
	it("keeps restricted notices inside the original meeting audience", async () => {
		const notice = {
			action: "draft",
			title: "Restricted notice",
			body: "Reminder",
			audience: "meeting",
			kind: "news",
			startsAt: future(-5),
			expiresAt: future(55),
			mailboxId: "",
			section: "",
			urgent: false,
			pinned: false,
			meetingId,
		};
		await expect(
			send(db, board, { ...notice, audience: "public" }),
		).rejects.toThrow();
		await send(db, board, notice);
		const [row] = await db.select().from(s.notices);
		await send(db, board, { action: "approve", id: row.id });
		expect(await feed(db, board)).toHaveLength(1);
		expect(await feed(db, first)).toEqual([]);
		expect(await feed(db, null)).toEqual([]);
	});
	it("rejects secret mode, stale terms and an unresolved joint authority", async () => {
		await expect(
			change(db, board, { ...draft, mode: "secret" }),
		).rejects.toThrow();
		await expect(
			change(db, board, { ...draft, rules: { ...rules, authority: "" } }),
		).rejects.toThrow();
		const id = await change(db, board, {
			...draft,
			rules: { ...rules, joint: "designated" },
		});
		await change(db, board, { action: "snapshot", id });
		await expect(
			change(db, board, { action: "approve", id }),
		).rejects.toThrow();
		const data = await dashboard(db, board),
			seat = data.seats.find(
				(s) => s.contestId === id && s.state === "contested",
			);
		await change(db, board, {
			action: "decide",
			id,
			seatId: seat?.id,
			decision: "eligible",
			designated: data.actors.find((t) => t.seatId === seat?.id)?.id,
			note: "Authority confirmed",
		});
		await db
			.update(s.properties)
			.set({ streetAddress: "Correction" })
			.where(eq(s.properties.id, propertyIds[1]));
		await expect(
			change(db, board, { action: "approve", id }),
		).rejects.toThrow();
		const replacement = await change(db, board, { ...draft, replaces: id });
		await change(db, board, { id: replacement, action: "snapshot" });
		await change(db, board, { id: replacement, action: "approve" });
		await expect(
			change(db, board, { ...draft, replaces: replacement }),
		).rejects.toThrow();
		await change(db, board, {
			action: "void",
			id: replacement,
			note: "Exercise complete",
		});
	});
	it("serializes co-owner races, checks proxy authority, and recounts only after locking", async () => {
		const id = await change(db, board, draft);
		if (!id) throw new Error("No draft");
		await change(db, board, { action: "snapshot", id });
		expect((await dashboard(db, first)).contests).toEqual([]);
		await change(db, board, { action: "approve", id });
		const desk = await dashboard(db, board),
			personal = await dashboard(db, first);
		const [shared, owned, other] = desk.seats.filter((s) => s.contestId === id);
		expect(personal.seats.map((s) => s.id)).toEqual([shared.id, owned.id]);
		expect(await summary(db, first)).toHaveLength(1);
		expect(await signals(db, first)).toHaveLength(1);
		const authority = (seatId: string, name: string) =>
			desk.actors.find((a) => a.seatId === seatId && a.name === name)?.id;
		const cast = {
			action: "cast",
			id,
			seatId: shared.id,
			label: shared.label,
			authorityId: authority(shared.id, "First"),
			channel: "online",
			confirmed: true,
			choices: [0],
			note: "",
		};
		await expect(change(db, second, cast)).rejects.toThrow();
		await expect(
			change(db, first, { ...cast, confirmed: false }),
		).rejects.toThrow();
		await expect(
			change(db, first, { ...cast, choices: [0, 1] }),
		).rejects.toThrow();
		const race = await Promise.allSettled([
			change(db, first, cast),
			change(db, board, {
				...cast,
				authorityId: authority(shared.id, "Second"),
				channel: "paper",
				note: "Verified",
			}),
		]);
		expect(race.filter((r) => r.status === "fulfilled")).toHaveLength(1);
		await change(db, second, { action: "enroll", id });
		const [code] = (await dashboard(db, second)).codes;
		await change(db, first, {
			action: "grant",
			id,
			seatId: owned.id,
			code: code.id,
		});
		const [proxy] = (await dashboard(db, second)).proxies;
		const mandate = { id, seatId: owned.id, proxyId: proxy.id };
		await expect(
			change(db, second, { action: "revoke", ...mandate }),
		).rejects.toThrow();
		await change(db, second, { action: "accept", ...mandate });
		await change(db, board, { action: "verify", ...mandate, note: "Verified" });
		const delegated = {
			...cast,
			seatId: owned.id,
			label: owned.label,
			choices: [-1],
			authorityId: proxy.id,
		};
		await expect(change(db, first, delegated)).rejects.toThrow();
		await change(db, second, delegated);
		const person = authority(other.id, "Second");
		await change(db, board, {
			action: "checkin",
			id,
			seatId: other.id,
			authorityId: person,
			note: "Checked",
		});
		expect(
			(await dashboard(db, board)).live.find((row) => row.id === id)?.voted,
		).toBe(2);
		await change(db, board, {
			...cast,
			seatId: other.id,
			authorityId: person,
			channel: "in person",
			choices: [1],
			label: other.label,
			note: "Checked",
		});
		await expect(change(db, board, { action: "count", id })).rejects.toThrow();
		expect(await results(db, board, id)).toBeNull();
		await change(db, board, {
			action: "decide",
			id,
			seatId: shared.id,
			decision: "contested",
			note: "Disputed",
		});
		await change(db, board, { action: "lock", id });
		await expect(change(db, first, cast)).rejects.toThrow();
		await expect(change(db, board, { action: "count", id })).rejects.toThrow();
		await change(db, board, {
			action: "decide",
			id,
			seatId: shared.id,
			decision: "eligible",
			note: "Resolved",
		});
		await change(db, board, { action: "count", id });
		await expect(
			change(db, first, { action: "certify", id, note: "Invalid" }),
		).rejects.toThrow();
		await change(db, board, {
			action: "certify",
			id,
			note: "Tie requires runoff",
		});
		await change(db, board, { action: "count", id });
		const data = await dashboard(db, first);
		const latest = data.tally.filter((t) => t.contestId === id);
		expect(latest).toHaveLength(2);
		expect(latest[0].result).toEqual(latest[1].result);
		expect(latest[0].result).toMatchObject({
			voted: 3,
			quorum: true,
			abstentions: 1,
			tie: ["Yes", "No"],
		});
		expect(await results(db, first, id)).toBeInstanceOf(Response);
		expect(JSON.stringify(data)).not.toContain('"choices"');
	}, 30000);
	it("keeps board polls separate and rejects certification of polls", async () => {
		await meetingChange(db, board, {
			action: "attend",
			id: meetingId,
			revision: 1,
			name: "Attendance only",
			method: "in person",
		});
		const id = await change(db, board, {
			...draft,
			binding: false,
			rules: {
				...rules,
				electorate: "board",
				proxy: "disabled",
				cutoff: new Date().toLocaleDateString("sv-SE", {
					timeZone: "America/New_York",
				}),
				opens: new Date().toISOString(),
			},
		});
		await change(db, board, { action: "snapshot", id });
		await change(db, board, { action: "approve", id });
		const data = await dashboard(db, board);
		expect(data.live.find((x) => x.id === id)).toMatchObject({
			eligible: 1,
			voted: 0,
			checkedIn: 0,
		});
		await change(db, board, { action: "lock", id });
		await change(db, board, { action: "count", id });
		await expect(
			change(db, board, { action: "certify", id, note: "Invalid" }),
		).rejects.toThrow();
	});
});
