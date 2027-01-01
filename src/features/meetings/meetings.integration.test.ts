import { randomUUID } from "node:crypto";
import { eq, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import * as s from "#/db/schema";
import { scratchDatabase } from "#/db/testing";
import { dispatch, plan } from "../communications/delivery.server";
import {
	desk,
	feed,
	update as publish,
	unsubscribe,
} from "../communications/notices.server";
import { configureMail } from "../mail/credentials.server";
import {
	calendar,
	resolutionEligible,
	update,
	workspace,
} from "./meetings.server";
import { packet } from "./packet.server";
import { reminders } from "./reminders.server";

const scratch = scratchDatabase("events");
const db = drizzle(scratch.pool, { schema: s });
const account = () => ({ userId: randomUUID(), sessionId: randomUUID() });
const board = account(),
	first = account(),
	second = account();
const createdBy = board.userId;
const future = (minutes: number) =>
	new Date(Date.now() + minutes * 60000).toISOString();
describe("private audiences and delivery authority", () => {
	beforeAll(async () => {
		await scratch.create();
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
	});
	afterAll(async () => {
		await scratch.drop();
	});
	it("hides unreleased records, attendance, recusal details and private downloads across rescheduling", async () => {
		const documentId = randomUUID(),
			evidenceId = randomUUID();
		await db
			.insert(s.documents)
			.values({ id: documentId, createdBy, currentVersion: 1 });
		await db.insert(s.documentVersions).values({
			id: evidenceId,
			documentId,
			version: 1,
			createdBy,
			storageKey: randomUUID(),
			name: "Controlled.pdf",
			contentType: "application/pdf",
			byteCount: 1,
			sha256: "0".repeat(64),
		});
		const [files] = await db
			.insert(s.accessGrants)
			.values({
				userId: createdBy,
				role: "board",
				action: "documents.correct",
			})
			.returning();
		const meeting = {
			action: "schedule",
			kind: "board",
			audience: "board",
			title: "Private meeting",
			location: "Hall",
			remoteUrl: "",
			startsAt: future(60),
			endsAt: future(90),
			remindAt: future(-2),
			agenda: "Review",
			evidenceId,
		};
		await update(db, board, meeting);
		const [row] = (await workspace(db, board)).rows;
		expect(await calendar(db, board)).toHaveLength(0);
		const { id } = row;
		await update(db, board, { action: "approve", id, revision: 1 });
		await update(db, board, {
			...meeting,
			startsAt: future(30),
			existing: { id, revision: 1 },
		});
		expect(await packet(db, board, id, "pdf")).toBeNull();
		const version = { id, revision: 2 };
		await expect(
			update(db, first, { action: "approve", ...version }),
		).rejects.toThrow();
		await update(db, board, { action: "approve", ...version });
		expect(await reminders(db)).toBe(1);
		expect(await reminders(db)).toBe(0);
		expect(await packet(db, first, id, "ics")).toBeNull();
		expect(await packet(db, null, id, "pdf")).toBeNull();
		expect(await (await packet(db, board, id, "ics"))?.text()).toContain(
			"SEQUENCE:2",
		);
		await update(db, board, {
			action: "attend",
			...version,
			name: "Visitor",
			method: "remote",
		});
		await update(db, board, {
			action: "resolve",
			...version,
			title: "Selection",
			decision: "adopted",
			rationale: "Completed",
		});
		const { attendees, decisions } = await workspace(db, board);
		await update(db, board, {
			action: "conflict",
			...version,
			attendanceId: attendees[0].id,
			resolutionId: decisions[0].id,
			reason: "Private reason",
			recused: true,
		});
		await update(db, board, {
			action: "minutes",
			...version,
			minutes: "Approved record",
		});
		expect((await calendar(db, board))[0].minutes).toBeNull();
		await update(db, board, {
			action: "approveMinutes",
			...version,
			recordRevision: 2,
		});
		const [eligible] = await db
			.select({ ok: resolutionEligible(board, decisions[0].id) })
			.from(sql`(values(1)) as check_access`);
		expect(eligible.ok).toBe(true);
		const records = await calendar(db, board);
		expect(records[0].fileName).toBe("Controlled.pdf");
		await db
			.update(s.accessGrants)
			.set({ revokedAt: new Date() })
			.where(eq(s.accessGrants.id, files.id));
		expect((await calendar(db, board))[0].fileName).toBeNull();
		expect(records[0].minutes).toBe("Approved record");
		expect(JSON.stringify(records)).not.toContain("Private reason");
		expect((await packet(db, board, id, "pdf"))?.status).toBe(200);
		expect((await workspace(db, first)).attendees).toEqual([]);
	});
	it("retains previous completion evidence across terms without transferring former officer access", async () => {
		const [office] = await db
			.insert(s.offices)
			.values({ title: "Officer", kind: "officer" })
			.returning();
		const officeId = office.id;
		await db
			.insert(s.accessGrants)
			.values({ officeId, role: "officer", action: "checklists.work" });
		const [term] = await db
			.insert(s.officeTerms)
			.values({ officeId, userId: first.userId, endsAt: new Date(future(15)) })
			.returning();
		for (const actor of [first, second])
			await db
				.insert(s.sessionOffice)
				.values({ sessionId: actor.sessionId, officeId });
		const former = { ...first, officeId },
			next = { ...second, officeId };
		for (const year of [2030, 2031])
			await update(db, board, { action: "cycle", year });
		// A term past its expected end is still a term.
		const filled = async () =>
			(await workspace(db, board)).offices.find((o) => o.id === officeId)
				?.filled;
		const held = eq(s.officeTerms.id, term.id);
		expect(await filled()).toBe(true);
		await db
			.update(s.officeTerms)
			.set({ startsAt: new Date(0), endsAt: null, expectedEnd: new Date(1) })
			.where(held);
		expect(await filled()).toBe(true);
		await db.update(s.officeTerms).set({ revokedAt: new Date() }).where(held);
		expect(await filled()).toBe(false);
		await db
			.update(s.officeTerms)
			.set({ ...term })
			.where(held);
		const items = (await workspace(db, board)).items;
		expect(items).toHaveLength(16);
		expect(items.every((i) => !i.dueOn)).toBe(true);
		const progress = {
			action: "progress",
			id: items[0].id,
			revision: 1,
			status: "open",
			evidenceId: "",
			note: "Assigned",
		};
		await update(db, board, {
			...progress,
			assignment: { officeId, dueOn: "" },
		});
		await update(db, former, {
			...progress,
			revision: 2,
			status: "complete",
			note: "Receipt recorded",
		});
		await db
			.update(s.officeTerms)
			.set({ revokedAt: new Date() })
			.where(eq(s.officeTerms.id, term.id));
		await db.insert(s.officeTerms).values({
			officeId,
			userId: second.userId,
			endsAt: new Date(future(15)),
		});
		expect((await workspace(db, former)).history).toHaveLength(0);
		expect((await workspace(db, next)).history[0].note).toBe(
			"Receipt recorded",
		);
		await expect(
			update(db, former, { ...progress, revision: 3 }),
		).rejects.toThrow();
	});
	it("holds missing policy, handles bounce and opt-out, and never repeats a claimed handoff", async () => {
		const mailboxId = randomUUID();
		await db.insert(s.mailboxes).values({
			id: mailboxId,
			kind: "shared",
			title: "Replies",
			address: "replies@example.test",
			actorId: createdBy,
		});
		await db.insert(s.accessGrants).values(
			["mailbox.view", "mailbox.send", "mailbox.manage"].map((action) => ({
				userId: createdBy,
				role: "board",
				action,
				mailboxId,
			})),
		);
		const login = {
			host: "example.test",
			user: randomUUID(),
			password: randomUUID(),
			port: 993,
			security: "tls" as const,
		};
		await configureMail(db, {
			mailboxId,
			imap: login,
			smtp: login,
			sentFolder: "Sent",
		});
		await db.update(s.mailboxes).set({ autoSync: true, lastSync: new Date() });
		const propertyId = randomUUID();
		await db.insert(s.properties).values({
			id: propertyId,
			lotId: "1",
			streetAddress: "Road",
			status: "active",
			createdBy,
		});
		for (const name of ["postal", "bounced", "available"]) {
			const personId = randomUUID(),
				email = `${name}@example.test`;
			await db.insert(s.people).values({
				id: personId,
				name,
				email,
				kind: "individual",
				mailingAddress: "Mailing address",
				createdBy,
			});
			await db.insert(s.propertyRelationships).values({
				id: randomUUID(),
				propertyId,
				personId,
				role: "owner",
				residence: "absentee",
				startsOn: "2020-01-01",
				createdBy,
			});
			await db.insert(s.contactChoices).values({
				personId,
				revision: 1,
				emailNotice: true,
				postal: name === "postal",
				optionalNews: name === "available",
				shareEmail: false,
				shareName: false,
				sharePhone: false,
				shareAddress: false,
				createdBy,
			});
			if (name === "bounced")
				await db.insert(s.contactIssues).values({
					personId,
					channel: "email",
					address: email,
					occurredOn: "2024-01-01",
					createdBy,
				});
		}
		async function draft(kind: string, title: string) {
			await publish(db, board, {
				action: "draft",
				title,
				body: "Message",
				audience: "owners",
				kind,
				startsAt: future(-5),
				expiresAt: future(60),
				mailboxId,
				section: "",
				urgent: true,
				pinned: true,
				meetingId: "",
			});
			return (await desk(db, board)).drafts.find((d) => d.title === title)?.id;
		}
		const id = await draft("official", "First");
		await expect(
			publish(db, board, { action: "approve", id }),
		).rejects.toThrow();
		for (const kind of ["official", "news"])
			await publish(db, board, {
				action: "rule",
				kind,
				description: "Confirmed",
				email: true,
				postal: kind === "official",
			});
		await publish(db, board, { action: "approve", id });
		expect(await feed(db, null)).toEqual([]);
		await Promise.all([plan(db), plan(db)]);
		for (let i = 0; i < 3; i++)
			await dispatch(db, async () => ({ outcome: "failed", accepted: 0 }));
		const failed = (await desk(db, board)).deliveries.find(
			(d) => d.status === "failed",
		);
		expect(failed?.attempts).toBe(1);
		await publish(db, board, { action: "retry", id: failed?.id });
		let sent = 0,
			token = "";
		const drain = async () => {
			for (let i = 0; i < 6; i++)
				await dispatch(db, async (_, msg) => {
					if (msg.recipients.length !== 1 || msg.cc.length)
						throw new Error("Expected one recipient");
					sent++;
					token = msg.body.split("#")[1];
					return { outcome: "sent", accepted: 1 };
				});
		};
		await drain();
		const { deliveries } = await desk(db, board);
		expect(deliveries.filter((d) => d.status === "postal")).toHaveLength(2);
		expect(sent).toBe(1);
		await expect(
			publish(db, board, { action: "retry", id: failed?.id }),
		).rejects.toThrow();
		await publish(db, board, {
			action: "draft",
			title: "Bulletin",
			body: "Event",
			audience: "public",
			kind: "news",
			startsAt: future(-5),
			expiresAt: future(5),
			mailboxId: "",
			section: "",
			urgent: true,
			pinned: true,
			meetingId: "",
		});
		const bulletin = (await desk(db, board)).drafts.find(
			(d) => d.title === "Bulletin",
		);
		await publish(db, board, { action: "approve", id: bulletin?.id });
		expect((await feed(db, null)).map((n) => n.title)).toEqual(["Bulletin"]);
		await db
			.update(s.notices)
			.set({ expiresAt: new Date(future(-1)) })
			.where(eq(s.notices.title, "Bulletin"));
		expect(await feed(db, null)).toEqual([]);

		await publish(db, board, {
			action: "approve",
			id: await draft("news", "Second"),
		});
		await plan(db);
		await Promise.all([drain(), drain()]);
		expect(sent).toBe(2);
		expect(await unsubscribe(db, token)).toBe(true);
		await publish(db, board, {
			action: "approve",
			id: await draft("news", "Third"),
		});
		await plan(db);
		await drain();
		expect(sent).toBe(2);
		await publish(db, board, {
			action: "approve",
			id: await draft("official", "Fourth"),
		});
		await plan(db);
		await db
			.update(s.accessGrants)
			.set({ revokedAt: new Date() })
			.where(eq(s.accessGrants.action, "mailbox.send"));
		await drain();
		expect(sent).toBe(2);
		expect(
			(await desk(db, board)).deliveries.filter((d) => d.status === "held"),
		).toHaveLength(3);
	});
});
