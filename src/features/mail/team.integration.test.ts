import { randomUUID } from "node:crypto";
import { and, eq, inArray } from "drizzle-orm";
import { simpleParser } from "mailparser";
import { expect, it, vi } from "vitest";
import * as s from "#/db/schema";
import { createNotification } from "#/integrations/notifications/notifications.server";
import {
	applicationRealtime,
	recipientChannel,
} from "#/lib/realtime-hub.server";
import { type Actor, readActor } from "../access/access.server";
import { association, associations } from "../migration/testing";
import { changeHeld } from "../outbound/held.server";
import { attachmentStore } from "./attachments.server";
import { configureMail } from "./credentials.server";
import { importMail } from "./inbound.server";
import { act, inbox } from "./inbox.server";
import { type Draft, type Lookup, operation, profile } from "./input";
import type { Notify } from "./notices.server";
import { deliver, processDelivery, saveDraft } from "./outbound.server";
import { composeMail } from "./outgoing.server";
import { forgetAfter, visit } from "./presence.server";
import { readProfile, saveProfile } from "./profile.server";

const associated = associations();
type Kit = Parameters<Parameters<typeof associated>[0]>[0];
const signal = new AbortController().signal;
const outside = "sam.visitor@example.test";

// One shared mailbox and the people who work in it.
async function office({ db, a: admin, root, operator }: Kit) {
	const files = attachmentStore(root);
	const mailbox = async (title: string, signature = "") => {
		const address = `${title.toLowerCase()}-${randomUUID()}@example.test`;
		const [row] = await db
			.insert(s.mailboxes)
			.values({
				title,
				kind: "Board",
				address,
				signature,
				lastSync: new Date(),
			})
			.returning();
		const login = {
			user: "mail",
			password: "fixture-only",
			host: "127.0.0.1",
			port: 1,
			security: "tls" as const,
		};
		await configureMail(db, {
			mailboxId: row.id,
			displayName: `Maple Hollow ${title}`,
			imap: login,
			smtp: login,
			sentFolder: "Sent",
		});
		return { ...row, title };
	};
	const box = await mailbox("Board", "{association}");
	const allow = (who: Actor, actions: string[], mailboxId = box.id) =>
		db.insert(s.accessGrants).values(
			actions.map((action) => ({
				userId: who.userId,
				role: "board" as const,
				action: `mailbox.${action}`,
				mailboxId,
			})),
		);
	const member = async (name: string, ...actions: string[]) => {
		const who: Actor = await operator([]);
		await db.update(s.user).set({ name }).where(eq(s.user.id, who.userId));
		if (actions.length) await allow(who, actions);
		return who;
	};
	const lose = (who: Actor, ...actions: string[]) =>
		db
			.update(s.accessGrants)
			.set({ revokedAt: new Date() })
			.where(
				and(
					eq(s.accessGrants.userId, who.userId),
					inArray(
						s.accessGrants.action,
						actions.map((action) => `mailbox.${action}`),
					),
				),
			);
	const told: { to: string; type: string; text: string; channels: string[] }[] =
		[];
	const notify: Notify = async (tx, input, channels) => {
		told.push({
			to: input.recipientId,
			type: input.type,
			text: `${input.title} ${input.body}`,
			channels,
		});
		await createNotification(tx, input);
	};
	let uid = 0;
	const receive = async (
		subject: string,
		{
			answers,
			body = "Text from outside",
			to = box.id,
			from = outside,
		} = {} as {
			answers?: string;
			body?: string;
			to?: string;
			from?: string;
		},
	) => {
		uid++;
		await importMail(
			db,
			{
				box: to,
				raw: Buffer.from(
					[
						`From: ${from}`,
						`To: ${box.address}`,
						`Subject: ${subject}`,
						`Message-ID: <in-${uid}@example.test>`,
						...(answers ? [`In-Reply-To: ${answers}`] : []),
						"",
						body,
					].join("\r\n"),
				),
				uid,
				validity: "1",
				receivedAt: new Date(),
				sent: false,
			},
			files,
			notify,
		);
		const [message] = await db
			.select()
			.from(s.mailMessages)
			.where(eq(s.mailMessages.headerId, `<in-${uid}@example.test>`));
		return message;
	};
	const list = async (who: Actor, view: Lookup["view"] = "all", q = "") =>
		(await inbox(db, who, { view, q, page: 0 })).rows.map((r) => r.subject);
	const open = async (who: Actor, threadId: string) =>
		(await inbox(db, who, { view: "all", q: "", page: 0, threadId })).detail;
	const write = (
		who: Actor,
		message: typeof s.mailMessages.$inferSelect,
		more: Partial<Draft> = {},
	) =>
		saveDraft(
			db,
			who,
			{
				mailboxId: box.id,
				sender: box.address,
				subject: `Re: ${message.subject}`,
				body: "Thank you.",
				to: [message.sender],
				cc: [],
				attachments: [],
				replyToId: message.id,
				threadVersion: 1,
				...more,
			},
			files,
		);
	const sent: Awaited<ReturnType<typeof simpleParser>>[] = [];
	const accept: typeof deliver = async (c, mail, parts) => {
		const { raw } = await composeMail(c, mail, parts);
		sent.push(await simpleParser(raw));
		return { outcome: "sent", accepted: mail.recipients.length };
	};
	const post = async (
		who: Actor,
		messageId: string,
		more: { version?: number; seen?: number; state?: "waiting" } = {},
		send = accept,
	) => {
		let attempt = "";
		await act(
			db,
			who,
			{ kind: "send", messageId, version: 1, ...more },
			{
				queue: async (_, id) => {
					attempt = id;
				},
			},
		);
		await processDelivery(
			db,
			attempt,
			signal,
			send,
			files,
			async () => {},
			notify,
		);
		return attempt;
	};
	const run = (who: Actor, input: unknown) =>
		act(db, who, operation.parse(input), { notify });
	const assign = (who: Actor, ids: string[], assignedTo: string | null) =>
		run(who, { kind: "triage", threadIds: ids, assignedTo });
	return {
		db,
		admin,
		box,
		mailbox,
		allow,
		member,
		lose,
		told,
		receive,
		list,
		open,
		write,
		sent,
		post,
		run,
		assign,
	};
}

it("keeps a conversation and its notes with those who may read the mailbox", () =>
	associated(async (kit) => {
		const o = await office(kit);
		const ann = await o.member("Ann Lee", "view", "reply");
		const ben = await o.member("Ben Ortiz", "view", "reply");
		const sender = await o.member("Cleo Park", "send", "manage");
		const neighbor = await o.member("Dan Roy");
		const other = await o.mailbox("Pool");
		await o.allow(neighbor, ["view", "reply", "manage"], other.id);
		const message = await o.receive("Broken gate", { body: "The gate sticks" });
		const { threadId } = message;
		await o.run(ann, {
			kind: "note",
			threadId,
			version: 1,
			body: "Ask the locksmith",
		});
		const draft = await o.write(ann, message, { body: "Unfinished words" });

		expect((await o.open(ben, threadId))?.internal[0]).toMatchObject({
			name: "Ann Lee",
			body: "Ask the locksmith",
		});
		expect(await o.list(ben, "unassigned", "lock gate")).toEqual([]);
		for (const q of ["GATE", "stick", "locksmith", "sam.visitor", "visitor@"])
			expect(await o.list(ben, "all", q), q).toEqual(["Broken gate"]);
		// Somebody else's draft is known, not readable, and not found by its text.
		const shown = await o.open(ben, threadId);
		expect(shown?.drafting).toEqual(["Ann Lee"]);
		expect(JSON.stringify(shown)).not.toContain("Unfinished");
		expect(await o.list(ben, "all", "unfinished")).toEqual([]);
		expect(await o.list(ann, "all", "unfinished")).toEqual(["Broken gate"]);
		expect(await o.list(ben, "drafts")).toEqual([]);
		const discard = { kind: "discard", messageId: draft.id, version: 1 };
		await expect(o.post(ben, draft.id)).rejects.toThrow();
		await expect(o.run(ben, discard)).rejects.toThrow();

		const blocked = async (who: Actor) => {
			expect(await o.open(who, threadId)).toBeNull();
			expect(await o.list(who)).toEqual([]);
			for (const q of ["gate", "locksmith", "visitor"])
				expect(await o.list(who, "all", q)).toEqual([]);
			const all = await inbox(o.db, who, { view: "all", q: "", page: 0 });
			expect(Object.values(all.counts).every((n) => n === 0)).toBe(true);
			for (const input of [
				{ kind: "triage", threadIds: [threadId], state: "resolved" },
				{ kind: "triage", threadIds: [threadId], assignedTo: null },
				{ kind: "follow", threadId, following: true },
				{ kind: "note", threadId, version: 2, body: "x" },
			])
				await expect(o.run(who, input)).rejects.toThrow();
			await expect(
				visit(o.db, who, { threadId, doing: "reading" }),
			).rejects.toThrow();
		};
		await blocked(neighbor);
		await blocked(sender);

		// Whoever loses the right keeps their name in the history, and no more.
		await o.assign(ben, [threadId], ben.userId);
		await o.lose(ann, "view", "reply");
		await blocked(ann);
		o.told.length = 0;
		await o.receive("Re: Broken gate", { answers: message.headerId });
		expect(o.told.map((n) => n.to)).toEqual([ben.userId]);
		const after = await o.open(ben, threadId);
		expect(after?.internal[0].name).toBe("Ann Lee");
		expect(after?.drafting).toEqual([]);
	}));

it("throws away a draft, but not a message that was tried", () =>
	associated(async (kit) => {
		const o = await office(kit);
		const ann = await o.member("Ann Lee", "view", "reply");
		const message = await o.receive("Broken gate");
		const shown = async () =>
			(await o.open(ann, message.threadId))?.contents.map((m) => m.status);
		const first = await o.write(ann, message);
		await o.run(ann, { kind: "discard", messageId: first.id, version: 1 });
		expect(await shown()).toEqual(["received"]);
		const second = await o.write(ann, message);
		await o.post(ann, second.id, {}, async () => ({
			outcome: "uncertain",
			accepted: 0,
		}));
		await o.run(ann, {
			kind: "review",
			messageId: second.id,
			disposition: "retry",
		});
		await o.run(ann, { kind: "discard", messageId: second.id, version: 2 });
		expect((await shown())?.sort()).toEqual(["cancelled", "received"]);
	}));

it("tells others who is in a conversation, and nothing about it", () =>
	associated(async (kit) => {
		const o = await office(kit);
		const ann = await o.member("Ann Lee", "view", "reply");
		const ben = await o.member("Ben Ortiz", "view");
		const { threadId } = await o.receive("Broken gate");
		const events: unknown[] = [];
		const stop = applicationRealtime.subscribe(
			[recipientChannel(ann.userId)],
			(event) => events.push(JSON.parse(event.body).data),
		);
		const here = (who: Actor, doing: "reading" | "writing" | "gone", at = 0) =>
			visit(o.db, who, { threadId, doing }, at);
		try {
			expect(await here(ann, "reading")).toEqual([]);
			expect(await here(ben, "writing")).toEqual([
				{ name: "Ann Lee", writing: false },
			]);
			expect(events).toEqual([{ threadId }]);
			expect(await here(ann, "reading")).toEqual([
				{ name: "Ben Ortiz", writing: true },
			]);
			await here(ben, "gone");
			expect(events).toHaveLength(2);
			expect(await here(ann, "reading")).toEqual([]);
			// A browser that was closed without a word is forgotten.
			await here(ben, "reading");
			expect(await here(ann, "reading", forgetAfter + 1)).toEqual([]);
			await here(ben, "reading", forgetAfter + 2);
			await o.lose(ben, "view");
			await expect(here(ben, "reading", forgetAfter + 3)).rejects.toThrow();
			expect(await here(ann, "reading", forgetAfter + 4)).toEqual([]);
		} finally {
			stop();
		}
	}));

it("assigns only to people who may answer, and all chosen or none", () =>
	associated(async (kit) => {
		const o = await office(kit);
		const ann = await o.member("Ann Lee", "view", "reply");
		const ben = await o.member("Ben Ortiz", "view", "reply");
		const reader = await o.member("Cleo Park", "view");
		const pool = await o.mailbox("Pool");
		const neighbor = await o.member("Dan Roy");
		await o.allow(neighbor, ["view", "reply"], pool.id);
		const one = (await o.receive("One")).threadId;
		const two = (await o.receive("Two")).threadId;
		const far = (await o.receive("Far", { to: pool.id })).threadId;
		o.told.length = 0;
		for (const nobody of [reader, neighbor, { userId: "missing" }])
			await expect(o.assign(ann, [one], nobody.userId)).rejects.toThrow(
				"may read and answer",
			);
		await expect(o.assign(ann, [one, far], ben.userId)).rejects.toThrow();
		expect(await o.list(ann, "assigned")).toEqual([]);

		// Somebody who may only read can still hand out work.
		await o.assign(reader, [one, two], ben.userId);
		expect((await o.list(ann, "assigned")).sort()).toEqual(["One", "Two"]);
		expect(o.told).toMatchObject([
			{ to: ben.userId, type: "mail.assigned", channels: ["email"] },
		]);
		expect(o.told[0].text).toContain("2 conversations in Board are yours");
		await o.assign(ann, [one], ann.userId);
		expect(await o.list(ann, "mine")).toEqual(["One"]);
		expect(o.told).toHaveLength(1);
		await o.run(ann, {
			kind: "triage",
			threadIds: [one, two],
			state: "resolved",
		});
		expect(await o.list(ann, "mine")).toEqual([]);
		expect((await o.list(ann, "resolved")).sort()).toEqual(["One", "Two"]);
		expect(
			(await o.open(ann, one))?.log.map((e) => [
				e.name,
				e.kind,
				e.person ?? e.state,
			]),
		).toEqual([
			["Cleo Park", "assign", "Ben Ortiz"],
			["Ann Lee", "assign", "Ann Lee"],
			["Ann Lee", "state", "resolved"],
		]);

		// It goes back to everybody when the person may no longer answer.
		await o.run(ann, { kind: "triage", threadIds: [two], state: "open" });
		await o.lose(ben, "reply");
		expect(await o.list(ann, "unassigned")).toEqual(["Two"]);
		await expect(o.assign(ann, [one], ben.userId)).rejects.toThrow();
		await o.assign(ann, [two], null);
		expect((await o.open(ann, two))?.thread.assignedTo).toBeNull();
	}));

it("changes nothing in a retired mailbox", () =>
	associated(async (kit) => {
		const o = await office(kit);
		const ann = await o.member("Ann Lee", "view", "reply");
		const { threadId } = await o.receive("Broken gate");
		await o.db.update(s.mailboxes).set({ retiredAt: new Date() });
		for (const input of [
			{ kind: "triage", threadIds: [threadId], state: "resolved" },
			{ kind: "triage", threadIds: [threadId], assignedTo: ann.userId },
			{ kind: "note", threadId, version: 1, body: "x" },
		])
			await expect(o.run(ann, input)).rejects.toThrow();
		expect(await o.list(ann)).toEqual(["Broken gate"]);
	}));

it("signs as the person who presses send, in the office they act for", () =>
	associated(async (kit) => {
		const o = await office(kit);
		const ann: Actor = await o.member("Ann Lee");
		const ben = await o.member("Ben Ortiz", "view", "reply");
		const offices = await o.db
			.insert(s.offices)
			.values(
				["Secretary", "Treasurer"].map((title) => ({
					title,
					kind: "officer" as const,
				})),
			)
			.returning();
		for (const { id: officeId } of offices) {
			await o.db.insert(s.officeTerms).values({
				userId: ann.userId,
				officeId,
				startsAt: new Date(0),
			});
			for (const action of ["mailbox.view", "mailbox.reply"])
				await o.db.insert(s.accessGrants).values({
					officeId,
					role: "officer",
					action,
					mailboxId: o.box.id,
				});
		}
		const choose = async (officeId: string | null) => {
			await o.db
				.insert(s.sessionOffice)
				.values({ sessionId: ann.sessionId, officeId })
				.onConflictDoUpdate({
					target: s.sessionOffice.sessionId,
					set: { officeId },
				});
			return readActor(o.db, ann);
		};
		const treasurer = offices.find((x) => x.title === "Treasurer")?.id ?? "";

		// Without a signature of their own it is the name and the office.
		const first = await o.receive("First");
		const draft = await o.write(await choose(treasurer), first);
		const everyOffice = await choose(null);
		const preview = (await o.open(everyOffice, first.threadId))?.contents.at(
			-1,
		);
		await o.post(everyOffice, draft.id, { state: "waiting" });
		const block = "Ann Lee\nTreasurer\n\nMaple Hollow Homeowners Association";
		expect(preview?.signature).toBe(block);
		expect(o.sent[0].text?.trim()).toBe(`Thank you.\n\n${block}`);
		expect(o.sent[0].from?.value).toEqual([
			{ name: "Maple Hollow Board", address: o.box.address },
		]);
		expect(o.sent[0].inReplyTo).toBe(first.headerId);
		const thread = await o.open(ben, first.threadId);
		expect(thread?.contents.at(-1)).toMatchObject({
			author: "Ann Lee",
			office: "Treasurer",
			signature: block,
			status: "sent",
		});
		expect(thread?.thread.state).toBe("waiting");
		expect(thread?.history[0]).toMatchObject({
			author: "Ann Lee",
			office: "Treasurer",
		});

		// A message that failed for one person goes out under the next one's name.
		const sign = (signature: string) =>
			profile.parse({
				signature,
				notifyNew: true,
				notifyAssigned: true,
				notifyFollowed: true,
			});
		await saveProfile(o.db, everyOffice, sign("Ann\n**{office}**"));
		await saveProfile(
			o.db,
			ben,
			sign(
				"Ben <script>alert(1)</script>\n[Forms](https://example.test/forms)",
			),
		);
		const second = await o.receive("Second");
		const failed = await o.write(everyOffice, second);
		await o.post(everyOffice, failed.id, {}, async () => ({
			outcome: "failed",
			accepted: 0,
		}));
		await o.run(ben, {
			kind: "review",
			messageId: failed.id,
			disposition: "retry",
		});
		await expect(o.post(everyOffice, failed.id)).rejects.toThrow();
		await o.post(ben, failed.id, { version: 2 });
		const mail = o.sent[1];
		expect(mail.text).toContain(
			"Ben <script>alert(1)</script>\nForms (https://example.test/forms)",
		);
		expect(mail.text).not.toContain("Ann");
		expect(mail.html).toContain("&lt;script&gt;");
		expect(mail.html).not.toContain("<script");
		expect(mail.html).toContain('href="https://example.test/forms"');
		expect((await o.open(ben, second.threadId))?.contents.at(-1)).toMatchObject(
			{
				author: "Ben Ortiz",
				office: null,
			},
		);
		// What went out stays as it was.
		await saveProfile(o.db, ben, sign("Somebody new"));
		expect(
			(await o.open(ben, second.threadId))?.contents.at(-1)?.signature,
		).toContain("Ben <script>");

		const manager = await o.member("Cleo Park", "view", "manage");
		const sees = async (who: Actor) =>
			(
				await inbox(o.db, who, {
					view: "all",
					q: "",
					page: 0,
					mailboxId: o.box.id,
				})
			).signatures.find((x) => x.name === "Ben Ortiz")?.text;
		expect(await sees(manager)).toBe("Somebody new");
		expect(await sees(ben)).toBeUndefined();
		expect(await readProfile(o.db, await o.member("No Mail"))).toBeNull();
		expect(
			JSON.stringify(await o.db.select().from(s.auditEvents)),
		).not.toContain("Somebody new");
	}));

it("never sends an internal note", () =>
	associated(async (kit) => {
		const o = await office(kit);
		const ann = await o.member("Ann Lee", "view", "reply", "send");
		const message = await o.receive("Broken gate");
		await o.run(ann, {
			kind: "note",
			threadId: message.threadId,
			version: 1,
			body: "Internal words",
		});
		// A note changes nothing for a draft, because the other side wrote nothing.
		await o.post(ann, (await o.write(ann, message)).id);
		await o.post(
			ann,
			(
				await o.write(ann, message, {
					replyToId: undefined,
					forwardOfId: message.id,
					threadVersion: undefined,
				})
			).id,
		);
		const [note] = await o.db.select().from(s.mailNotes);
		await expect(
			act(o.db, ann, { kind: "send", messageId: note.id, version: 1 }),
		).rejects.toThrow();
		await expect(o.write(ann, { ...message, id: note.id })).rejects.toThrow();
		expect(o.sent).toHaveLength(2);
		for (const mail of o.sent)
			expect(`${mail.text}${mail.html}${mail.subject}`).not.toContain(
				"Internal",
			);
		expect(
			JSON.stringify(await o.db.select().from(s.auditEvents)),
		).not.toContain("Internal words");
	}));

it("holds a reply back until its author has read what came in", () =>
	associated(async (kit) => {
		const o = await office(kit);
		const ann = await o.member("Ann Lee", "view", "reply");
		const ben = await o.member("Ben Ortiz", "view", "reply");
		const message = await o.receive("Broken gate");
		const { threadId } = message;
		const mine = await o.write(ann, message, { body: "My answer" });
		const his = await o.write(ben, message, { body: "His answer" });
		await o.post(ben, his.id);
		const stale = "Somebody answered or a new message arrived";
		await expect(o.post(ann, mine.id)).rejects.toThrow(stale);
		// The text is still there, and saving it again does not hide the change.
		const draft = (await o.open(ann, threadId))?.contents.find((m) => m.mine);
		expect(draft).toMatchObject({ status: "draft", body: "My answer" });
		await o.write(ann, message, {
			messageId: mine.id,
			draftVersion: 1,
			body: "My better answer",
		});
		await expect(o.post(ann, mine.id, { version: 2 })).rejects.toThrow(stale);
		const seen = (await o.open(ann, threadId))?.thread.messageVersion;
		// One more arrives while she confirms.
		await o.receive("Re: Broken gate", { answers: message.headerId });
		await expect(o.post(ann, mine.id, { version: 2, seen })).rejects.toThrow(
			stale,
		);
		await o.post(ann, mine.id, { version: 2, seen: (seen ?? 0) + 1 });
		expect(o.sent.map((m) => m.text?.split("\n")[0])).toEqual([
			"His answer",
			"My better answer",
		]);
	}));

it("shows a held reply, and only who may release it can", () =>
	associated(async (kit) => {
		const o = await office(kit);
		const ann = await o.member("Ann Lee", "view", "reply");
		const message = await o.receive("Broken gate");
		const draft = await o.write(ann, message);
		// The way the application sends. Mail of a new installation is limited.
		const attempt = await o.post(ann, draft.id, { state: "waiting" }, deliver);
		const held = await o.open(ann, message.threadId);
		expect(held?.contents.at(-1)?.status).toBe("restricted");
		expect(held?.thread.state).toBe("open");
		expect(held?.log.at(-1)).toMatchObject({ name: null, reason: "unsent" });
		expect(held?.history[0]).toMatchObject({ id: attempt, heldId: null });
		const [grant] = await o.db
			.insert(s.accessGrants)
			.values({
				userId: ann.userId,
				role: "administrator",
				action: "access.manage",
			})
			.returning();
		const heldId = (await o.open(ann, message.threadId))?.history[0].heldId;
		if (!heldId) throw new Error("Nothing to release");
		const release = { action: "release" as const, ids: [heldId] };
		const stranger = await o.member("Dan Roy", "view", "reply");
		const jobs: unknown[] = [];
		const queue = async (_: unknown, ...job: unknown[]) => void jobs.push(job);
		await changeHeld(o.db, stranger, release, queue);
		expect(jobs).toEqual([]);
		await changeHeld(o.db, ann, release, queue);
		expect(jobs).toEqual([["mail.deliver", { attemptId: attempt }]]);
		await processDelivery(o.db, attempt, signal, async () => ({
			outcome: "sent",
			accepted: 1,
		}));
		expect((await o.open(ann, message.threadId))?.contents.at(-1)?.status).toBe(
			"sent",
		);
		expect(grant).toBeTruthy();
	}));

it("reopens a closed conversation and tells those who want to know", () =>
	associated(async (kit) => {
		const o = await office(kit);
		const ann = await o.member("Ann Lee", "view", "reply");
		const ben = await o.member("Ben Ortiz", "view", "reply");
		await o.member("Cleo Park", "view");
		const loop = await o.member("Dan Roy", "view", "reply");
		await o.db
			.update(s.user)
			.set({ email: o.box.address })
			.where(eq(s.user.id, loop.userId));
		const choices = {
			signature: "",
			notifyNew: true,
			notifyAssigned: true,
			notifyFollowed: true,
		};
		await saveProfile(o.db, ben, { ...choices, notifyNew: false });
		const message = await o.receive("Broken gate", { body: "Secret words" });
		// An account with the address of the mailbox gets no email to answer itself.
		expect(o.told.map((n) => [n.to, n.type, n.channels]).sort()).toEqual(
			[
				[ann.userId, "mail.new", ["email"]],
				[loop.userId, "mail.new", []],
			].sort(),
		);
		await o.receive("Another");
		expect(o.told).toHaveLength(2);

		const { threadId } = message;
		await o.assign(ann, [threadId], ben.userId);
		await o.post(ann, (await o.write(ann, message)).id);
		await o.run(ann, {
			kind: "triage",
			threadIds: [threadId],
			state: "resolved",
		});
		o.told.length = 0;
		await o.db.delete(s.notifications);
		await o.receive("Re: Broken gate", { answers: message.headerId });
		const thread = await o.open(ann, threadId);
		expect(thread?.thread.state).toBe("open");
		expect(thread?.log.at(-1)).toMatchObject({
			name: null,
			state: "open",
			reason: "message",
		});
		// Ben has it and Ann answered it.
		expect(o.told.map((n) => n.to).sort()).toEqual(
			[ann.userId, ben.userId].sort(),
		);
		expect(o.told.every((n) => n.type === "mail.followed")).toBe(true);

		await o.run(ann, { kind: "follow", threadId, following: false });
		await saveProfile(o.db, ben, { ...choices, notifyFollowed: false });
		o.told.length = 0;
		await o.db.delete(s.notifications);
		await o.receive("Re: Broken gate", { answers: message.headerId });
		expect(o.told).toEqual([]);
		// Notices leave for private addresses, so they quote nothing.
		const all = JSON.stringify(await o.db.select().from(s.notifications));
		for (const word of ["gate", "Secret", outside])
			expect(all).not.toContain(word);
	}));

it("does not lose a message when a notice cannot be made", () =>
	associated(async (kit) => {
		const o = await office(kit);
		const ann = await o.member("Ann Lee", "view", "reply");
		const error = vi.spyOn(console, "error").mockImplementation(() => {});
		await importMail(
			o.db,
			{
				box: o.box.id,
				raw: Buffer.from(
					`From: ${outside}\r\nSubject: Kept\r\nMessage-ID: <kept@example.test>\r\n\r\nText`,
				),
				uid: 99,
				validity: "1",
				receivedAt: new Date(),
				sent: false,
			},
			undefined,
			async (tx) => {
				await tx.insert(s.notifications).values({} as never);
			},
		);
		error.mockRestore();
		expect(await o.list(ann)).toEqual(["Kept"]);
	}));

it("brings drafts and held replies through the upgrade", () =>
	association(async ({ db, pool, upgrade }) => {
		const box = randomUUID();
		await pool.query(
			"insert into mailbox(id,title,kind,address,signature) values ($1,'Board','Board','board@example.test',E'Maple Hollow\\nBoard')",
			[box],
		);
		const thread = async (version: number, status: string, at: number) => {
			const id = randomUUID();
			await pool.query(
				"insert into mail_thread(id,mailbox_id,subject,version) values ($1,$2,'Subject',$3)",
				[id, box, version],
			);
			await pool.query(
				`insert into mail_message(thread_id,mailbox_id,status,sender,recipients,subject,body,header_id,thread_version,received_at)
 values ($1,$2,$3,'board@example.test','{a@example.test}','Subject',E'Text\\n\\nMaple Hollow\\nBoard',$4,$5,'2026-05-01')`,
				[id, box, status, `<${id}@example.test>`, at],
			);
			return id;
		};
		const fresh = await thread(4, "draft", 4);
		const held = await thread(6, "restricted", 5);
		const sent = await thread(3, "sent", 2);
		await upgrade();
		const rows = await db
			.select()
			.from(s.mailMessages)
			.innerJoin(s.mailThreads, eq(s.mailThreads.id, s.mailMessages.threadId));
		const of = (id: string) => {
			const row = rows.find((r) => r.mail_thread.id === id);
			if (!row) throw new Error();
			return { ...row.mail_message, thread: row.mail_thread };
		};
		expect(of(fresh).body).toBe("Text");
		expect(of(sent).body).toContain("Maple Hollow");
		for (const id of [fresh, held])
			expect(of(id).threadVersion).toBe(of(id).thread.messageVersion);
		expect(of(sent).thread.lastMessageAt.toISOString()).toContain("2026-05-01");
		expect(of(sent)).toMatchObject({ signature: null, formatted: false });
	}, "_team_inbox"));
