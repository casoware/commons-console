import { randomUUID } from "node:crypto";
import { eq, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import * as s from "#/db/schema";
import { env } from "#/env";
import { confirmFirst } from "../account/step-up";
import { feed, update as send } from "../communications/notices.server";
import {
	update as meetingChange,
	workspace,
} from "../meetings/meetings.server";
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
	second = account(),
	former = account();
const createdBy = board.userId;
const future = (minutes: number) =>
	new Date(Date.now() + minutes * 60000).toISOString();
describe("single exercise across recorded channels", () => {
	beforeAll(async () => {
		await admin.query(`CREATE DATABASE "${name}"`);
		await migrate(db, { migrationsFolder: "drizzle" });
		for (const { userId, sessionId } of [board, first, second, former]) {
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
				verifiedAt: new Date(),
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
		threshold: { numerator: 1, denominator: 2, comparison: "at least" },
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
				streetAddress: `${index} Street`,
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
			.set({ streetAddress: "1A Street" })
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
	it("gives a former owner no vote after their ownership ended", async () => {
		const [home] = propertyIds;
		for (const [name, startsOn, endsOn] of [
			["Former", "2001-05-01", "2021-01-01"],
			["Undated", null, "2001-05-01"],
		] as const) {
			const personId = randomUUID(),
				relationshipId = randomUUID(),
				grantId = randomUUID();
			await db
				.insert(s.people)
				.values({ id: personId, name, kind: "individual", createdBy });
			await db.insert(s.propertyRelationships).values({
				id: relationshipId,
				propertyId: home,
				personId,
				role: "owner",
				residence: "unknown",
				startsOn,
				endsOn,
				createdBy,
			});
			// Grants that were never withdrawn do not bring the vote back.
			for (const action of ["home.view", "voting.cast"])
				await db.insert(s.accessGrants).values({
					id: action === "home.view" ? grantId : randomUUID(),
					propertyId: home,
					role: "owner",
					action,
					userId: former.userId,
				});
			await db.insert(s.invitations).values({
				userId: former.userId,
				relationshipId,
				grantId,
				email: `${former.userId}@example.test`,
				expiresOn: "2038-01-01",
				claimedAt: new Date(),
				approvedAt: new Date(),
				approvedBy: createdBy,
				createdBy,
			});
		}
		const id = await change(db, board, draft);
		await change(db, board, { action: "snapshot", id });
		await change(db, board, { action: "approve", id });
		const desk = await dashboard(db, board);
		const seats = desk.seats.filter((seat) => seat.contestId === id);
		expect(seats).toHaveLength(3);
		const on = (seatId: string) =>
			desk.actors.filter((actor) => actor.seatId === seatId);
		expect(
			seats.flatMap((seat) => on(seat.id).map((actor) => actor.name)).sort(),
		).toEqual(["First", "First", "Second", "Second"]);
		const [shared] = seats;
		const seen = await dashboard(db, former);
		expect([seen.contests, seen.seats]).toEqual([[], []]);
		for (const { id: authorityId } of on(shared.id))
			await expect(
				change(db, former, {
					action: "cast",
					id,
					seatId: shared.id,
					label: shared.label,
					authorityId,
					channel: "online",
					confirmed: true,
					choices: [0],
					note: "",
				}),
			).rejects.toThrow();
		await change(db, board, { action: "void", id, note: "Exercise complete" });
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
		// An open session alone is not enough to vote.
		const confirmedAt = (at: Date | null) =>
			db
				.update(s.session)
				.set({ verifiedAt: at })
				.where(eq(s.session.id, first.sessionId));
		for (const at of [null, new Date(Date.now() - 11 * 60000)]) {
			await confirmedAt(at);
			await expect(change(db, first, cast)).rejects.toThrow(confirmFirst);
		}
		await confirmedAt(new Date());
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
				receivedAt: future(0),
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
			receivedAt: future(0),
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
	async function gather(changes: Partial<typeof s.meetings.$inferInsert> = {}) {
		const id = randomUUID();
		await db.insert(s.meetings).values({
			id,
			title: "Annual",
			kind: "annual",
			audience: "board",
			location: "Office",
			agenda: "Agenda",
			startsAt: new Date(),
			endsAt: new Date(future(60)),
			approvedAt: new Date(),
			approvedBy: createdBy,
			createdBy,
			...changes,
		});
		return id;
	}
	async function launch(meeting: string, changes: object = {}) {
		const id = await change(db, board, {
			...draft,
			meetingId: meeting,
			rules: { ...rules, ...changes },
		});
		if (!id) throw new Error("No draft");
		await change(db, board, { action: "snapshot", id });
		await change(db, board, { action: "approve", id });
		return id;
	}
	async function lots(contestId: string) {
		const desk = await dashboard(db, board);
		const seats = desk.seats.filter((row) => row.contestId === contestId);
		return seats.map((row) => {
			const actors = desk.actors.filter((t) => t.seatId === row.id);
			return {
				...row,
				actors,
				authority: (name: string) => actors.find((t) => t.name === name)?.id,
				proxy: desk.proxies.find((t) => t.seatId === row.id),
			};
		});
	}
	type Lot = Awaited<ReturnType<typeof lots>>[number];
	const ballot = (lot: Lot, authorityId?: string, changes: object = {}) => ({
		action: "cast",
		id: lot.contestId,
		seatId: lot.id,
		label: lot.label,
		authorityId,
		channel: "online",
		confirmed: true,
		choices: [0],
		note: "",
		...changes,
	});
	const paper = { channel: "paper", note: "Box 1", receivedAt: future(-5) };
	const end = (id: string) =>
		change(db, board, { action: "void", id, note: "Exercise complete" });
	// The deadline passes while the contest waits to be locked.
	const expire = (id: string) =>
		db
			.update(s.votes)
			.set({
				rules: sql`jsonb_set(${s.votes.rules},'{closes}',to_jsonb(${future(-1)}::text))`,
			})
			.where(eq(s.votes.id, id));
	async function edit(id: string, changes: object = {}) {
		const [row] = await db
			.select()
			.from(s.meetings)
			.where(eq(s.meetings.id, id));
		return meetingChange(db, board, {
			action: "schedule",
			existing: { id, revision: row.revision },
			title: row.title,
			kind: row.kind,
			audience: row.audience,
			location: row.location,
			remoteUrl: row.remoteUrl ?? "",
			startsAt: row.startsAt.toISOString(),
			endsAt: row.endsAt.toISOString(),
			remindAt: "",
			agenda: row.agenda,
			evidenceId: "",
			...changes,
		});
	}
	it("keeps an open vote running through harmless meeting edits and blocks the rest", async () => {
		const meeting = await gather();
		const warned = async () =>
			(await workspace(db, board)).rows.find((row) => row.id === meeting);
		await change(db, board, { ...draft, meetingId: meeting });
		expect(await warned()).toMatchObject({ openVotes: 0, preparedVotes: 1 });
		const id = await launch(meeting);
		expect(await warned()).toMatchObject({ openVotes: 1, preparedVotes: 1 });
		const [, lot] = await lots(id);
		await edit(meeting, {
			location: "Library",
			remoteUrl: "https://meet.example.test/room",
			agenda: "Reworded",
		});
		// Casting continues before and after the new calendar approval.
		expect(await summary(db, first)).toHaveLength(1);
		await change(db, first, ballot(lot, lot.authority("First")));
		for (const moved of [
			{ startsAt: future(5) },
			{ endsAt: future(90) },
			{ kind: "special" },
			{ audience: "members" },
		])
			await expect(edit(meeting, moved)).rejects.toThrow("A vote is open");
		const version = { id: meeting, revision: 2 };
		await meetingChange(db, board, { action: "approve", ...version });
		await expect(
			meetingChange(db, board, { action: "cancel", ...version }),
		).rejects.toThrow("A vote is open");
		const [, , other] = await lots(id);
		await change(db, second, ballot(other, other.authority("Second")));
		await end(id);
		await edit(meeting, { startsAt: future(5) });
		expect(await warned()).toMatchObject({ openVotes: 0, preparedVotes: 0 });
	}, 30000);
	it("refuses to open a vote whose meeting moved after drafting", async () => {
		const meeting = await gather();
		const make = async () => {
			const id = await change(db, board, { ...draft, meetingId: meeting });
			await change(db, board, { action: "snapshot", id });
			return id;
		};
		const id = await make();
		await edit(meeting, { location: "Library" });
		// Opening still needs an approved calendar entry.
		await expect(
			change(db, board, { action: "approve", id }),
		).rejects.toThrow();
		await meetingChange(db, board, {
			action: "approve",
			id: meeting,
			revision: 2,
		});
		await edit(meeting, { startsAt: future(5) });
		await meetingChange(db, board, {
			action: "approve",
			id: meeting,
			revision: 3,
		});
		await expect(
			change(db, board, { action: "approve", id }),
		).rejects.toThrow();
		// Either the edit or the opening wins, never both.
		const next = await make();
		const race = await Promise.allSettled([
			change(db, board, { action: "approve", id: next }),
			edit(meeting, { startsAt: future(10) }),
		]);
		expect(race.filter((r) => r.status === "fulfilled")).toHaveLength(1);
	}, 30000);
	it("lets an owner approved after the register was frozen vote once, and nobody new", async () => {
		const late = account(),
			outsider = account();
		const propertyId = randomUUID();
		await db.insert(s.properties).values({
			id: propertyId,
			lotId: "late",
			streetAddress: "90 Street",
			status: "active",
			createdBy,
		});
		async function link(startsOn: string, label: string) {
			const personId = randomUUID(),
				relationshipId = randomUUID();
			await db
				.insert(s.people)
				.values({ id: personId, name: label, kind: "individual", createdBy });
			await db.insert(s.propertyRelationships).values({
				id: relationshipId,
				propertyId,
				personId,
				role: "owner",
				residence: "absentee",
				startsOn,
				createdBy,
			});
			return relationshipId;
		}
		async function admit(actor: typeof late, relationshipId: string) {
			const { userId, sessionId } = actor;
			await db.insert(s.user).values({
				id: userId,
				name: "Late account",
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
				verifiedAt: new Date(),
			});
			const grantId = randomUUID();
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
		const registered = await link("2021-01-01", "Late");
		const id = await change(db, board, {
			...draft,
			meetingId: await gather(),
		});
		if (!id) throw new Error("No draft");
		await change(db, board, { action: "snapshot", id });
		// Approving an account does not change who is on the register.
		await admit(late, registered);
		await change(db, board, { action: "approve", id });
		const newer = await link("2023-08-01", "Newer");
		await admit(outsider, newer);
		const lot = (await lots(id)).find((row) => row.label.startsWith("90"));
		if (!lot) throw new Error("No entitlement");
		const person = lot.authority("Late");
		expect((await dashboard(db, late)).seats.map((t) => t.id)).toContain(
			lot.id,
		);
		expect((await dashboard(db, outsider)).seats).toEqual([]);
		await expect(change(db, outsider, ballot(lot, person))).rejects.toThrow();
		await expect(change(db, first, ballot(lot, person))).rejects.toThrow();
		const race = await Promise.allSettled([
			change(db, late, ballot(lot, person)),
			change(db, late, ballot(lot, person)),
			change(db, board, ballot(lot, person, paper)),
		]);
		expect(race.filter((r) => r.status === "fulfilled")).toHaveLength(1);
		await end(id);
		await db
			.update(s.properties)
			.set({ status: "inactive" })
			.where(eq(s.properties.id, propertyId));
	}, 30000);
	it("records, verifies, substitutes and revokes a proxy received on paper", async () => {
		const id = await launch(await gather());
		const [, lot] = await lots(id);
		const mandate = { id, seatId: lot.id };
		const form = {
			action: "paper proxy",
			...mandate,
			grantorId: lot.authority("First"),
			holder: "Neighbor",
			receivedAt: future(-5),
			note: "Folder 2",
		};
		const current = async () => {
			const proxy = (await lots(id))[1].proxy;
			if (!proxy) throw new Error("No proxy");
			return proxy;
		};
		await expect(change(db, first, form)).rejects.toThrow();
		await expect(
			change(db, board, { ...form, receivedAt: future(5) }),
		).rejects.toThrow("before the voting deadline");
		await expect(
			change(db, board, { ...form, evidenceId: randomUUID() }),
		).rejects.toThrow();
		await change(db, board, form);
		const original = await current();
		expect(original).toMatchObject({ name: "Neighbor", paper: true });
		const verify = { action: "verify", ...mandate, note: "Signature checked" };
		const entry = ballot(lot, original.id, paper);
		await expect(change(db, board, entry)).rejects.toThrow();
		await change(db, board, { ...verify, proxyId: original.id });
		// A verified proxy replaces the owner's own authority.
		await expect(
			change(db, first, ballot(lot, lot.authority("First"))),
		).rejects.toThrow();
		await change(db, board, { ...form, holder: "Second neighbor" });
		const substitute = await current();
		expect(substitute.id).not.toBe(original.id);
		await expect(change(db, board, entry)).rejects.toThrow();
		const revoke = { action: "revoke", ...mandate, proxyId: substitute.id };
		await expect(change(db, board, revoke)).rejects.toThrow();
		await change(db, board, { ...revoke, note: "Written revocation" });
		expect((await lots(id))[1].proxy).toBeUndefined();
		// The owner can also withdraw a paper proxy online.
		await change(db, board, form);
		const last = await current();
		await expect(
			change(db, second, { ...revoke, proxyId: last.id }),
		).rejects.toThrow();
		await change(db, first, { ...revoke, proxyId: last.id });
		await change(db, board, form);
		const final = await current();
		await change(db, board, { ...verify, proxyId: final.id });
		await change(db, board, ballot(lot, final.id, paper));
		const kept = await db
			.select()
			.from(s.proxies)
			.where(eq(s.proxies.seatId, lot.id));
		expect(kept).toHaveLength(4);
		await end(id);
	}, 30000);
	it("enters timely paper ballots after closing and corrects one without losing it", async () => {
		const id = await launch(await gather(), { quorum: 1 });
		const [shared, owned, other] = await lots(id);
		await change(db, first, ballot(shared, shared.authority("First")));
		await expire(id);
		const holder = other.authority("Second");
		await expect(change(db, second, ballot(other, holder))).rejects.toThrow();
		for (const receivedAt of [undefined, future(0), future(5)])
			await expect(
				change(db, board, ballot(other, holder, { ...paper, receivedAt })),
			).rejects.toThrow("before the voting deadline");
		await change(db, board, ballot(other, holder, paper));
		const entry = (await lots(id))[2];
		expect(entry).toMatchObject({ voted: true, entryChannel: "paper" });
		expect(new Date(entry.receivedAt ?? 0).toISOString()).toBe(
			paper.receivedAt,
		);
		const undo = {
			action: "void ballot",
			id,
			seatId: other.id,
			entryId: entry.entryId,
			note: "Misread",
		};
		await expect(change(db, second, undo)).rejects.toThrow();
		await expect(change(db, board, { ...undo, note: "" })).rejects.toThrow();
		const [online] = await db
			.select()
			.from(s.votingParticipation)
			.where(eq(s.votingParticipation.seatId, shared.id));
		await expect(
			change(db, board, { ...undo, seatId: shared.id, entryId: online.id }),
		).rejects.toThrow();
		await change(db, board, undo);
		expect((await lots(id))[2]).toMatchObject({ voted: false, entryId: null });
		const correct = ballot(other, holder, { ...paper, choices: [1] });
		const race = await Promise.allSettled([
			change(db, board, correct),
			change(db, board, correct),
		]);
		expect(race.filter((r) => r.status === "fulfilled")).toHaveLength(1);
		// A stale void cannot remove the corrected entry.
		await expect(change(db, board, undo)).rejects.toThrow();
		const saved = await db
			.select({
				reason: s.votingParticipation.voidReason,
				choices: s.recordedVotes.choices,
			})
			.from(s.votingParticipation)
			.innerJoin(
				s.recordedVotes,
				eq(s.recordedVotes.participationId, s.votingParticipation.id),
			)
			.where(eq(s.votingParticipation.seatId, other.id))
			.orderBy(s.votingParticipation.createdAt);
		expect(saved).toEqual([
			{ reason: "Misread", choices: [0] },
			{ reason: null, choices: [1] },
		]);
		await change(db, board, { action: "lock", id });
		await expect(
			change(db, board, ballot(owned, owned.authority("First"), paper)),
		).rejects.toThrow();
		const [now] = (await lots(id)).filter((t) => t.id === other.id);
		await expect(
			change(db, board, { ...undo, entryId: now.entryId }),
		).rejects.toThrow();
		await change(db, board, { action: "count", id });
		const [count] = (await dashboard(db, board)).tally;
		expect(count.result).toMatchObject({
			voted: 2,
			totals: [
				{ name: "Yes", votes: 1 },
				{ name: "No", votes: 1 },
			],
		});
	}, 30000);
	it("checks a property in once for every question of its meeting", async () => {
		const meeting = await gather();
		const one = await launch(meeting, { presence: "checked in" });
		const two = await launch(meeting);
		const elsewhere = await launch(await gather());
		const [, lot] = await lots(one);
		const [, voted] = await lots(two);
		await change(db, first, ballot(voted, voted.authority("First")));
		const arrive = {
			action: "checkin",
			id: one,
			seatId: lot.id,
			authorityId: lot.authority("First"),
			note: "Identity checked",
		};
		await expect(change(db, first, arrive)).rejects.toThrow();
		await change(db, board, arrive);
		await expect(change(db, board, arrive)).rejects.toThrow();
		// A question opened later in the meeting uses the same check-in.
		const three = await launch(meeting);
		const present = (await dashboard(db, board)).live;
		for (const id of [one, two, three])
			expect(present.find((row) => row.id === id)?.checkedIn).toBe(1);
		expect(present.find((row) => row.id === elsewhere)?.checkedIn).toBe(0);
		const register = (await workspace(db, board)).attendees.filter(
			(row) => row.meetingId === meeting,
		);
		expect(register).toHaveLength(1);
		expect(register[0]).toMatchObject({
			name: "First",
			property: "1A Street",
		});
		const [joint, later] = await lots(three);
		await change(
			db,
			board,
			ballot(later, later.authority("First"), {
				channel: "in person",
				note: "Desk",
				receivedAt: future(0),
			}),
		);
		// Concurrent check-ins at different questions admit one property once.
		const [other] = await lots(two);
		const race = await Promise.allSettled([
			change(db, board, {
				...arrive,
				id: three,
				seatId: joint.id,
				authorityId: joint.authority("First"),
			}),
			change(db, board, {
				...arrive,
				id: two,
				seatId: other.id,
				authorityId: other.authority("Second"),
			}),
		]);
		expect(race.filter((r) => r.status === "fulfilled")).toHaveLength(1);
		for (const id of [one, two, three, elsewhere]) await end(id);
	}, 30000);
	it("carries a proxy holder's check-in only to questions with that proxy", async () => {
		const meeting = await gather();
		const one = await launch(meeting),
			two = await launch(meeting),
			three = await launch(meeting);
		for (const id of [one, two]) {
			const [, lot] = await lots(id);
			await change(db, board, {
				action: "paper proxy",
				id,
				seatId: lot.id,
				grantorId: lot.authority("First"),
				holder: id === one ? "Neighbor" : "neighbor",
				receivedAt: future(-5),
				note: "Folder 2",
			});
			await change(db, board, {
				action: "verify",
				id,
				seatId: lot.id,
				proxyId: (await lots(id))[1].proxy?.id,
				note: "Signature checked",
			});
		}
		const [, lot] = await lots(one);
		await change(db, board, {
			action: "checkin",
			id: one,
			seatId: lot.id,
			authorityId: lot.proxy?.id,
			note: "Identity checked",
		});
		expect((await lots(two))[1].checkedIn).toBe(true);
		expect((await lots(three))[1].checkedIn).toBe(false);
		for (const id of [one, two, three]) await end(id);
	}, 30000);
});
