import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { eq, inArray, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { expect, it } from "vitest";
import * as schema from "#/db/schema";
import { scratchDatabase } from "#/db/testing";
import { createRegister } from "../access/register.server";
import { attachmentStore } from "./attachments.server";
import { configureMail, transportFor } from "./credentials.server";
import { importMail, syncBox } from "./inbound.server";
import { act, inbox } from "./inbox.server";
import { processDelivery, saveDraft, sendDraft } from "./outbound.server";

it("separates copies, attachments, delegated actions and uncertain delivery across mailbox queues", async () => {
	const scratch = scratchDatabase("mail");
	const db = drizzle(scratch.pool, { schema });
	const directory = await mkdtemp(join(tmpdir(), "mail-test-"));
	const files = attachmentStore(directory);
	try {
		await scratch.create();
		await migrate(db, { migrationsFolder: "drizzle" });
		const make = () => ({ userId: randomUUID(), sessionId: randomUUID() });
		const manager = make(),
			volunteer = make(),
			other = make();
		for (const { userId, sessionId } of [manager, volunteer, other]) {
			await db.insert(schema.user).values({
				id: userId,
				name: "Fixture",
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
		await db.insert(schema.accessGrants).values({
			role: "administrator",
			action: "access.manage",
			userId: manager.userId,
		});
		const a = "first@example.test",
			b = "second@example.test",
			alias = "alias@example.test";
		const primary = {
			kind: "mailbox" as const,
			title: "A",
			category: "Board" as const,
			address: a,
			aliases: [alias],
		};
		expect(await register.apply(manager, primary)).toBe(true);
		await expect(
			register.apply(manager, { ...primary, address: b }),
		).rejects.toThrow("A already has one of these addresses.");
		expect(
			await register.apply(manager, {
				...primary,
				address: b,
				title: "B",
				aliases: [],
			}),
		).toBe(true);
		const [first, second] = (await register.read(manager))?.boxes ?? [];
		const mailboxId = first.id;
		const grant = async (userId: string, mailboxId: string, action: string) => {
			const [g] = await db
				.insert(schema.accessGrants)
				.values({
					role: "board",
					action: `mailbox.${action}`,
					userId,
					mailboxId,
				})
				.returning();
			return g;
		};
		const query = { view: "all" as const, page: 0, q: "" };
		expect((await inbox(db, manager, query)).available.length).toBe(0);
		for (const box of [first, second])
			await grant(manager.userId, box.id, "manage");
		await grant(volunteer.userId, first.id, "view");
		await grant(other.userId, second.id, "view");
		expect(
			(await inbox(db, volunteer, query)).available.map((x) => x.id),
		).toEqual([first.id]);
		const login = {
			user: randomUUID(),
			password: randomUUID(),
			host: "example.test",
			port: 993,
			security: "tls" as const,
		};
		await configureMail(db, {
			mailboxId,
			imap: login,
			smtp: login,
			sentFolder: "Sent",
		});
		expect(
			(await transportFor(db, mailboxId)).imap.password === login.password,
		).toBe(true);
		expect(
			JSON.stringify(await db.select().from(schema.mailTransports)).includes(
				login.password,
			),
		).toBe(false);
		const raw = Buffer.from(
			[
				"From: outside@example.test",
				`To: ${alias}`,
				"Subject: Test thread",
				"Message-ID: <first@example.test>",
				"MIME-Version: 1.0",
				'Content-Type: multipart/mixed; boundary="sample"',
				"",
				"--sample",
				"Content-Type: text/plain",
				"",
				"Outside body",
				"--sample",
				"Content-Disposition: attachment; filename=test.txt",
				"Content-Type: text/plain",
				"",
				"evidence",
				"--sample--",
				"",
			].join("\r\n"),
		);
		const event = {
			box: first.id,
			raw,
			uid: 1,
			validity: "1",
			receivedAt: new Date(),
			sent: false,
		};
		expect(await importMail(db, event, files)).toBe(true);
		expect(await importMail(db, event, files)).toBe(false);
		expect(await importMail(db, { ...event, box: second.id }, files)).toBe(
			true,
		);
		const [thread] = (await inbox(db, volunteer, query)).rows;
		const threadId = thread.id,
			version = 1;
		const details = (await inbox(db, volunteer, { ...query, threadId })).detail;
		if (!details) throw new Error();
		expect(details.contents.length).toBe(1);
		expect((await inbox(db, other, { ...query, threadId })).detail).toBeNull();
		const file = details.attachments[0];
		expect(
			(await (await files.download(db, volunteer, file.id)).text()).trim(),
		).toBe("evidence");
		await expect(files.download(db, other, file.id)).rejects.toThrow();
		await act(db, volunteer, { kind: "mark", threadId, version, read: true });
		expect((await inbox(db, volunteer, query)).rows[0].unread).toBe(false);
		await grant(other.userId, mailboxId, "view");
		expect(
			(await inbox(db, other, { ...query, mailboxId })).rows[0].unread,
		).toBe(true);
		await act(db, volunteer, {
			kind: "note",
			threadId,
			version,
			body: "Private note",
		});
		await expect(
			act(db, other, { kind: "note", threadId, version, body: "Stale note" }),
		).rejects.toThrow();
		// A conversation goes only to people who may answer it.
		const assign = () =>
			act(db, volunteer, {
				kind: "assign",
				version: 2,
				threadId,
				assignedTo: volunteer.userId,
				priority: true,
				tags: ["review"],
				followUp: "2031-05-01T12:00:00Z",
				state: "waiting",
			});
		await expect(assign()).rejects.toThrow("may read and answer");
		const answering = await grant(volunteer.userId, mailboxId, "reply");
		const assisting = await grant(other.userId, mailboxId, "reply");
		await assign();
		await grant(manager.userId, mailboxId, "view");
		await act(db, manager, {
			kind: "handoff",
			mailboxId,
			from: volunteer.userId,
			to: other.userId,
		});
		expect(
			(
				await inbox(db, other, { ...query, view: "mine" })
			).rows[0].followUp?.toISOString(),
		).toBe("2031-05-01T12:00:00.000Z");
		const reply = {
			mailboxId,
			sender: alias,
			subject: "Reply",
			body: "Public reply",
			to: ["outside@example.test"],
			cc: [],
			attachments: [],
			replyToId: details.contents[0].id,
			threadVersion: 1,
		};
		await db
			.update(schema.accessGrants)
			.set({ revokedAt: new Date() })
			.where(inArray(schema.accessGrants.id, [answering.id, assisting.id]));
		await expect(saveDraft(db, volunteer, reply, files)).rejects.toThrow();
		const replyGrant = await grant(volunteer.userId, mailboxId, "reply");
		await expect(
			saveDraft(
				db,
				volunteer,
				{ ...reply, to: ["unrelated@example.test"] },
				files,
			),
		).rejects.toThrow();
		const saved = await saveDraft(db, volunteer, reply, files);
		const attempt = await sendDraft(db, volunteer, saved.id, 1, async () => {});
		const signal = new AbortController().signal;
		let sends = 0;
		const uncertain = async () => {
			sends++;
			throw new Error();
		};
		await processDelivery(db, attempt, signal, uncertain, files);
		await processDelivery(db, attempt, signal, uncertain, files);
		expect(sends).toBe(1);
		expect((await db.select().from(schema.mailAttempts))[0].outcome).toBe(
			"uncertain",
		);
		await expect(
			sendDraft(db, volunteer, saved.id, 1, async () => {}),
		).rejects.toThrow();
		await expect(
			act(db, other, {
				kind: "review",
				messageId: saved.id,
				disposition: "retry",
			}),
		).rejects.toThrow();
		await act(db, volunteer, {
			kind: "review",
			messageId: saved.id,
			disposition: "retry",
		});
		const pending = saved;
		const next = await sendDraft(db, volunteer, pending.id, 2, async () => {});
		await db
			.update(schema.accessGrants)
			.set({ revokedAt: new Date() })
			.where(eq(schema.accessGrants.id, replyGrant.id));
		await processDelivery(db, next, signal, uncertain, files);
		expect(sends).toBe(1);
		expect(
			(
				await db
					.select()
					.from(schema.mailAttempts)
					.where(eq(schema.mailAttempts.id, next))
			)[0].outcome,
		).toBe("held");
		const follow = Buffer.from(
			[
				"From: outside@example.test",
				"Subject: Re: Test thread",
				"Message-ID: <next@example.test>",
				"In-Reply-To: <first@example.test>",
				"",
				"New comment",
			].join("\r\n"),
		);
		await importMail(db, { ...event, raw: follow, uid: 2 }, files);
		const updated = (await inbox(db, volunteer, { ...query, threadId })).detail;
		expect(updated?.thread.state).toBe("open");
		expect(updated?.internal[0]?.body).toBe("Private note");
		const bounce = Buffer.from(
			[
				"From: postmaster@example.test",
				"Subject: Delivery failure",
				"Message-ID: <report@example.test>",
				"In-Reply-To: <first@example.test>",
				"MIME-Version: 1.0",
				'Content-Type: multipart/report; report-type=delivery-status; boundary="report"',
				"",
				"--report",
				"Content-Type: text/plain",
				"",
				"Failed",
				"--report--",
				"",
			].join("\r\n"),
		);
		await importMail(db, { ...event, raw: bounce, uid: 3 }, files);
		expect(
			(
				await inbox(db, volunteer, { ...query, threadId })
			).detail?.contents.some((m) => m.bounce),
		).toBe(true);
		expect(
			(await inbox(db, manager, { ...query, mailboxId })).available.find(
				(b) => b.id === mailboxId,
			)?.view,
		).toBe(true);
		expect(
			(await inbox(db, manager, { ...query, mailboxId })).available.find(
				(b) => b.id === second.id,
			)?.view,
		).toBe(false);
		const sender = await grant(other.userId, mailboxId, "send");
		const separate = await saveDraft(
			db,
			other,
			{ ...reply, replyToId: undefined, threadVersion: undefined },
			files,
		);
		const queued = await sendDraft(db, other, separate.id, 1, async () => {});
		await db
			.update(schema.accessGrants)
			.set({
				startsAt: sql`now()-interval '2 days'`,
				endsAt: sql`now()-interval '1 day'`,
			})
			.where(eq(schema.accessGrants.id, sender.id));

		await processDelivery(db, queued, signal, uncertain, files);
		expect(sends).toBe(1);
		let calls = 0;
		await syncBox(db, mailboxId, signal, {
			by: volunteer,
			fetcher: async () => {
				calls++;
				return false;
			},
		});
		expect(calls).toBe(0);
		await syncBox(db, mailboxId, signal, {
			by: manager,
			fetcher: async () => {
				calls++;
				return false;
			},
		});
		expect(calls).toBe(1);
		expect(
			JSON.stringify(await db.select().from(schema.auditEvents)),
		).not.toContain("Private note");
	} finally {
		await scratch.drop();
		await rm(directory, { recursive: true, force: true });
	}
}, 20000);
