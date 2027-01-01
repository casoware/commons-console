import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { and, asc, eq, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { simpleParser } from "mailparser";
import pg from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import * as schema from "#/db/schema";
import { env } from "#/env";
import { dispatch, plan } from "../communications/delivery.server";
import { attachmentStore } from "./attachments.server";
import { noticeMessageId } from "./bounces.server";
import { configureMail, transportFor } from "./credentials.server";
import { mailHealth } from "./health.server";
import type { Connect, MailClient } from "./imap.server";
import { fetchFolders, syncBox } from "./inbound.server";
import { act, inbox } from "./inbox.server";
import type { Draft, Setup } from "./input";
import { processDelivery, saveDraft, sendDraft } from "./outbound.server";
import { composeMail } from "./outgoing.server";
import { resolveHeld } from "./quarantine.server";
import { fileNow } from "./sent-copies.server";
import { readSetup, saveSetup, testSetup } from "./setup.server";

type Stored = { raw: Buffer; date: Date; size?: number; refuse?: unknown };
type Mailbox = { validity: number; next: number; mail: Map<number, Stored> };
const failure = (props: object) => Object.assign(new Error("Provider"), props);

// Behaves like the parts of an IMAP server the sync uses, including numbered
// messages, renumbering and partial bodies.
class Provider {
	folders: Record<string, Mailbox> = {
		INBOX: { validity: 1, next: 1, mail: new Map() },
		Sent: { validity: 1, next: 1, mail: new Map() },
	};
	signInError?: unknown;
	bodyError?: unknown;
	appendError?: unknown;
	largestRequest = 0;
	appended = 0;
	fetched: string[] = [];
	add(raw: Buffer | string, extra: Partial<Stored> = {}, folder = "INBOX") {
		const box = this.folders[folder];
		const uid = box.next++;
		box.mail.set(uid, {
			raw: Buffer.from(raw as string),
			date: new Date(1700000000000 + uid * 1000),
			...extra,
		});
		return uid;
	}
	renumber(folder = "INBOX") {
		const box = this.folders[folder];
		const mail = [...box.mail.values()];
		box.validity++;
		box.mail = new Map(mail.map((m, n) => [n + 101, m]));
		box.next = 101 + mail.length;
	}
	connect: Connect = () => {
		let open = "";
		const find = (path: string) => {
			const box = this.folders[path];
			if (!box) throw failure({ responseStatus: "NO", mailboxMissing: true });
			return box;
		};
		return {
			usable: true,
			close() {},
			connect: async () => {
				if (this.signInError) throw this.signInError;
			},
			list: async () =>
				Object.keys(this.folders).map((path) => ({
					path,
					specialUse: path.startsWith("Sent") ? "\\Sent" : undefined,
				})),
			mailboxOpen: async (path: string) => {
				const box = find(path);
				open = path;
				return {
					uidValidity: BigInt(box.validity),
					uidNext: box.next,
					exists: box.mail.size,
				};
			},
			fetchAll: async (range: string) => {
				const [from, to] = range.split(":").map(Number);
				return [...find(open).mail]
					.filter(([uid]) => uid >= from && uid <= to)
					.map(([uid, m]) => ({ uid, size: m.size ?? m.raw.length }))
					.reverse();
			},
			fetchOne: async (
				uid: string,
				query: { source?: { maxLength: number } },
			) => {
				const found = find(open).mail.get(Number(uid));
				if (!found) return false;
				if (!query.source) return { uid: Number(uid) };
				if (this.bodyError) throw this.bodyError;
				if (found.refuse) throw found.refuse;
				this.largestRequest = Math.max(
					this.largestRequest,
					query.source.maxLength,
				);
				this.fetched.push(`${open}:${uid}`);
				return {
					uid: Number(uid),
					internalDate: found.date,
					source: found.raw.subarray(0, query.source.maxLength),
				};
			},
			search: async (query: { header: Record<string, string> }) =>
				[...find(open).mail]
					.filter(([, m]) =>
						m.raw.includes(`Message-ID: ${query.header["message-id"]}`),
					)
					.map(([uid]) => uid),
			append: async (path: string, raw: Buffer, _: string[], date: Date) => {
				if (this.appendError) throw this.appendError;
				this.appended++;
				return { destination: path, uid: this.add(raw, { date }, path) };
			},
		} as unknown as MailClient;
	};
}
const text = (
	id: string,
	{ subject = id, from = "outside@example.test", extra = [] as string[] } = {},
) =>
	[
		`From: ${from}`,
		"To: board@example.test",
		`Subject: ${subject}`,
		`Message-ID: <${id}@example.test>`,
		...extra,
		"",
		`Body of ${id}`,
	].join("\r\n");
const tooLong = () =>
	text("bad", { extra: [`X-Filler: ${"a".repeat(140000)}`] });
const tooMany = () =>
	`From: outside@example.test\r\nSubject: bad\r\nMIME-Version: 1.0\r\nContent-Type: multipart/mixed; boundary=b\r\n\r\n${"--b\r\nContent-Type: text/plain\r\n\r\nx\r\n".repeat(130)}--b--\r\n`;
const report = (
	original: string,
	recipient: string,
	status = "5.1.1",
	action = "failed",
) =>
	[
		"From: postmaster@example.test",
		"Subject: Undelivered mail",
		`Message-ID: <${randomUUID()}@example.test>`,
		"MIME-Version: 1.0",
		'Content-Type: multipart/report; report-type=delivery-status; boundary="r"',
		"",
		"--r",
		"Content-Type: text/plain",
		"",
		"Could not deliver.",
		"--r",
		"Content-Type: message/delivery-status",
		"",
		"Reporting-MTA: dns; example.test",
		"",
		`Final-Recipient: rfc822; ${recipient}`,
		`Action: ${action}`,
		`Status: ${status}`,
		"",
		"--r",
		"Content-Type: text/rfc822-headers",
		"",
		`Message-ID: ${original}`,
		"Subject: Original",
		"",
		"--r--",
		"",
	].join("\r\n");

const name = `mail_sync_${randomUUID().replaceAll("-", "")}`;
const admin = new pg.Pool({ connectionString: env.DATABASE_URL });
const url = new URL(env.DATABASE_URL);
url.pathname = `/${name}`;
const pool = new pg.Pool({ connectionString: url.toString() });
const db = drizzle(pool, { schema });
let directory: string;
let files: ReturnType<typeof attachmentStore>;
const signal = new AbortController().signal;
const password = "correct horse battery";
const login = {
	host: "mail.example.test",
	port: 993,
	security: "tls" as const,
	user: "board@example.test",
	password,
};
const person = async () => {
	const actor = { userId: randomUUID(), sessionId: randomUUID() };
	await db.insert(schema.user).values({
		id: actor.userId,
		name: "Fixture",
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
	return actor;
};
type Actor = Awaited<ReturnType<typeof person>>;
const draft = (subject: string, extra: Partial<Draft> = {}): Draft => ({
	mailboxId: box,
	sender: address,
	to: ["resident@example.test"],
	cc: [],
	subject,
	body: "Public text",
	attachments: [],
	...extra,
});
let box: string;
let address: string;
let officer: Actor;
let provider: Provider;
const allow = (actor: Actor, ...actions: string[]) =>
	db.insert(schema.accessGrants).values(
		actions.map((action) => ({
			role: "board",
			action: `mailbox.${action}`,
			userId: actor.userId,
			mailboxId: box,
		})),
	);
const revoke = (actor: Actor) =>
	db
		.update(schema.accessGrants)
		.set({ revokedAt: new Date() })
		.where(eq(schema.accessGrants.userId, actor.userId));
const pass = (by?: Actor) =>
	syncBox(db, box, signal, {
		by,
		fetcher: (d, c, s) =>
			fetchFolders(d, c, s, { connect: provider.connect, files }),
	});
const mail = (folder?: "received" | "sent") =>
	db
		.select()
		.from(schema.mailMessages)
		.where(
			and(
				eq(schema.mailMessages.mailboxId, box),
				folder ? eq(schema.mailMessages.status, folder) : undefined,
			),
		)
		.orderBy(asc(schema.mailMessages.receivedAt));
const held = () =>
	db
		.select()
		.from(schema.mailQuarantine)
		.where(eq(schema.mailQuarantine.mailboxId, box))
		.orderBy(asc(schema.mailQuarantine.uid));
const state = async () =>
	(
		await db.select().from(schema.mailboxes).where(eq(schema.mailboxes.id, box))
	)[0];
const cursor = async (folder = "inbox") =>
	(
		await db
			.select()
			.from(schema.mailCursors)
			.where(
				and(
					eq(schema.mailCursors.mailboxId, box),
					eq(schema.mailCursors.folder, folder),
				),
			)
	)[0]?.lastUid;
const view = (actor: Actor, threadId?: string) =>
	inbox(db, actor, { view: "all", page: 0, q: "", mailboxId: box, threadId });

beforeAll(async () => {
	await admin.query(`CREATE DATABASE "${name}"`);
	await migrate(db, { migrationsFolder: "drizzle" });
	directory = await mkdtemp(join(tmpdir(), "mail-sync-"));
	files = attachmentStore(directory);
}, 60000);
afterAll(async () => {
	await pool.end();
	await admin.query(`DROP DATABASE IF EXISTS "${name}"`);
	await admin.end();
	await rm(directory, { recursive: true, force: true });
});
beforeEach(async () => {
	provider = new Provider();
	officer = await person();
	address = `${randomUUID()}@example.test`;
	const [row] = await db
		.insert(schema.mailboxes)
		.values({ title: "Board", kind: "Board", address })
		.returning();
	box = row.id;
	await allow(officer, "view", "reply", "send", "manage");
	await configureMail(db, {
		mailboxId: box,
		displayName: "Maple Hollow Board",
		imap: login,
		smtp: { ...login, port: 465 },
		sentFolder: "Sent",
	});
});

describe("messages that cannot be imported", () => {
	it.each([
		["headers", tooLong],
		["parts", tooMany],
	])(
		"sets one with too many %s aside and imports the next",
		async (reason, raw) => {
			provider.add(raw());
			provider.add(text("next"));
			await pass();
			expect((await mail()).map((m) => m.subject)).toEqual(["next"]);
			const [item] = await held();
			expect(item).toMatchObject({
				uid: 1,
				validity: "1",
				folder: "inbox",
				reason,
				sender: "outside@example.test",
				subject: "bad",
				state: "waiting",
			});
			expect(item.bytes).toBeGreaterThan(1000);
			expect(item.receivedAt?.getTime()).toBe(1700000001000);
			expect(JSON.stringify(item)).not.toContain("Body of");
			expect(await cursor()).toBe(2);
			expect((await state()).syncState).toBe("ready");
			await pass();
			expect(await held()).toHaveLength(1);
		},
	);

	it("keeps a message whose headers hold characters the database rejects", async () => {
		const encoded = Buffer.from("Gate\0 code\u202e reversed").toString(
			"base64",
		);
		provider.add(
			text("nul", {
				subject: `=?utf-8?B?${encoded}?= raw\0end`,
				from: '"A\0B" <outside@example.test>',
				extra: ["Cc: c\0c@example.test", "References: <a\0b@example.test>"],
			}).replace("Body of nul", "Body\0 of nul"),
		);
		await pass();
		expect(await held()).toHaveLength(0);
		const [message] = await mail();
		expect(message.subject).toBe("Gate code reversed raw end");
		expect(message.body).toBe("Body of nul");
		expect(message.sender).toBe("outside@example.test");
	});

	it("stores an HTML message as plain text", async () => {
		provider.add(
			text("html", { extra: ["Content-Type: text/html"] }).replace(
				"Body of html",
				"<p>Hello <b>board</b></p><script>alert(1)</script><img src=x onerror=alert(2)>",
			),
		);
		await pass();
		const [message] = await mail();
		expect(message.body).toContain("Hello board");
		expect(message.body).not.toMatch(/<|alert/);
	});

	it("imports only the headers of an oversized message and never loads the rest", async () => {
		const mb = 1024 * 1024;
		// One announces its size, the other is larger than the provider says.
		provider.add(`${text("huge")}${"x".repeat(200000)}`, { size: 30 * mb });
		provider.add(`${text("liar")}${"x".repeat(17 * mb)}`, { size: 500 });
		provider.add(text("next"));
		await pass();
		const [huge, liar, next] = await mail();
		expect(provider.largestRequest).toBe(16 * mb + 1);
		for (const m of [huge, liar]) {
			expect(m.incomplete).toBe(true);
			expect(m.sender).toBe("outside@example.test");
			expect(m.body).toContain("Only its headers were imported");
			expect(m.body).not.toContain("xxx");
		}
		expect(huge.body).toContain("30 MB");
		expect([next.incomplete, next.subject]).toEqual([false, "next"]);
		await expect(
			saveDraft(
				db,
				officer,
				{ ...draft("Forward"), forwardOfId: huge.id },
				files,
			),
		).rejects.toThrow();
	});

	it("sets aside a message the provider refuses and skips one that is gone", async () => {
		const refused = provider.add(text("refused"), {
			refuse: failure({ responseStatus: "NO" }),
		});
		provider.add(text("next"));
		await pass();
		expect((await held())[0]).toMatchObject({
			uid: refused,
			reason: "unreadable",
		});
		// The provider recovers. The sync picks the message up by itself.
		const stored = provider.folders.INBOX.mail.get(refused);
		if (stored) stored.refuse = undefined;
		await pass();
		expect((await mail()).map((m) => m.subject)).toContain("refused");
		expect((await held())[0].state).toBe("imported");
	});

	it("stops when the provider refuses message after message", async () => {
		const refuse = failure({ responseStatus: "NO" });
		for (let n = 0; n < 6; n++) provider.add(text(`m-${n}`), { refuse });
		await pass();
		expect(await held()).toHaveLength(3);
		expect(await cursor()).toBe(3);
		expect(await state()).toMatchObject({
			syncState: "failed",
			syncProblem: "provider",
		});
		for (const m of provider.folders.INBOX.mail.values()) m.refuse = undefined;
		await pass();
		expect(await mail()).toHaveLength(6);
		expect((await state()).syncState).toBe("ready");
	});

	it("neither sets aside nor moves past a message when the connection or the provider fails", async () => {
		provider.add(text("first"));
		await pass();
		provider.add(text("second"));
		for (const [error, problem] of [
			[failure({ code: "ETIMEOUT" }), "timeout"],
			[failure({ code: "EConnectionClosed" }), "unreachable"],
			[
				failure({ responseStatus: "NO", serverResponseCode: "UNAVAILABLE" }),
				"provider",
			],
			[failure({ code: "ETHROTTLE", responseStatus: "BAD" }), "provider"],
		] as const) {
			provider.bodyError = error;
			await pass();
			expect(await state()).toMatchObject({
				syncState: "failed",
				syncProblem: problem,
			});
			expect(await held()).toHaveLength(0);
			expect(await cursor()).toBe(1);
		}
		provider.bodyError = undefined;
		provider.signInError = failure({
			authenticationFailed: true,
			responseText: `LOGIN ${password}`,
		});
		await pass();
		expect(JSON.stringify(await state())).not.toContain(password);
		const { syncProblem, failingSince } = await state();
		expect(syncProblem).toBe("signin");
		expect(failingSince).not.toBeNull();
		provider.signInError = undefined;
		await pass();
		expect(await state()).toMatchObject({
			syncState: "ready",
			syncProblem: null,
			failingSince: null,
		});
		expect((await mail()).map((m) => m.subject)).toEqual(["first", "second"]);
	});

	it("lets only a mailbox administrator retry or dismiss a message", async () => {
		const reader = await person();
		await allow(reader, "view");
		const manager = await person();
		await allow(manager, "manage");
		const uid = provider.add(tooLong());
		const other = provider.add(tooMany());
		await pass();
		expect((await view(reader)).held).toEqual([]);
		expect((await view(reader)).available[0].held).toBe(0);
		const visible = (await view(manager)).held;
		expect(visible).toHaveLength(2);
		// Managing a mailbox does not include reading it.
		expect(visible.map((x) => [x.sender, x.subject])).toEqual([
			[null, null],
			[null, null],
		]);
		expect((await view(officer)).held[0].sender).toBe("outside@example.test");
		const items = await held();
		const retry = {
			kind: "retryHeld" as const,
			mailboxId: box,
			itemId: items[0].id,
		};
		const again = (by = officer) =>
			db.transaction((tx) => resolveHeld(tx, by, retry));
		await expect(act(db, reader, retry)).rejects.toThrow();
		await expect(again(reader)).rejects.toThrow();
		const dismiss = {
			kind: "dismissHeld" as const,
			mailboxId: box,
			itemId: items[1].id,
			reason: "Spam",
		};
		await expect(act(db, reader, dismiss)).rejects.toThrow();
		await act(db, officer, dismiss);
		await again();
		await pass();
		expect((await held())[0]).toMatchObject({ state: "waiting", attempts: 2 });
		provider.folders.INBOX.mail.set(uid, {
			raw: Buffer.from(text("repaired")),
			date: new Date(),
		});
		await again();
		await pass();
		expect((await mail()).map((m) => m.subject)).toEqual(["repaired"]);
		expect(await held()).toMatchObject([
			{ uid, state: "imported" },
			{
				uid: other,
				state: "dismissed",
				note: "Spam",
				resolvedBy: officer.userId,
			},
		]);
		expect(await cursor()).toBe(other);
		await expect(act(db, officer, dismiss)).rejects.toThrow();
	});
});

describe("folder positions", () => {
	it("reads a folder again after renumbering without duplicates or losses", async () => {
		provider.add(text("one"));
		provider.add(tooLong());
		provider.add(text("two"));
		await pass();
		const [item] = await held();
		await act(db, officer, {
			kind: "dismissHeld",
			mailboxId: box,
			itemId: item.id,
			reason: "Known",
		});
		provider.renumber();
		provider.add(text("three"));
		await pass();
		expect((await mail()).map((m) => m.subject).sort()).toEqual([
			"one",
			"three",
			"two",
		]);
		expect(await held()).toMatchObject([
			{ id: item.id, state: "dismissed", validity: "2", uid: 102 },
		]);
		expect(await cursor()).toBe(104);
	});

	it("works through a backlog in both folders and across gaps in one pass", async () => {
		for (let n = 0; n < 60; n++) provider.add(text(`in-${n}`));
		provider.folders.INBOX.next = 4000;
		provider.add(text("after the gap"));
		for (let n = 0; n < 30; n++) provider.add(text(`out-${n}`), {}, "Sent");
		await pass();
		expect(await mail("received")).toHaveLength(61);
		expect(await mail("sent")).toHaveLength(30);
		// The second folder gets its turn before the first is finished.
		expect(provider.fetched.indexOf("Sent:1")).toBe(25);
		expect((await state()).syncState).toBe("ready");
	});

	it("keeps its progress when a pass runs out of time", async () => {
		for (let n = 0; n < 60; n++) provider.add(text(`in-${n}`));
		const c = await transportFor(db, box);
		const more = await fetchFolders(db, c, signal, {
			connect: provider.connect,
			files,
			deadline: 0,
		});
		expect(more).toBe(true);
		expect(await cursor()).toBe(1);
		await pass();
		expect(await mail("received")).toHaveLength(60);
	});

	it("starts over when the account behind the mailbox changes", async () => {
		provider.add(text("old account"));
		await pass();
		provider = new Provider();
		provider.add(text("new account"));
		await configureMail(db, {
			mailboxId: box,
			imap: { ...login, user: "new@example.test" },
			smtp: login,
			sentFolder: "Sent",
		});
		await pass();
		expect((await mail()).map((m) => m.subject).sort()).toEqual([
			"new account",
			"old account",
		]);
	});
});

describe("officer turnover", () => {
	it("continues the scheduled sync after the person who set it up has left", async () => {
		await act(db, officer, {
			kind: "settings",
			mailboxId: box,
			signature: "",
			templates: [],
			autoSync: true,
		});
		provider.add(text("before"));
		await pass();
		await revoke(officer);
		await db
			.update(schema.user)
			.set({ twoFactorEnabled: false })
			.where(eq(schema.user.id, officer.userId));
		provider.add(text("after"));
		await pass(officer);
		expect(await mail()).toHaveLength(1);
		await pass();
		expect(await mail()).toHaveLength(2);
		const events = await db
			.select()
			.from(schema.auditEvents)
			.where(eq(schema.auditEvents.action, "mail.receive"));
		expect(events.every((e) => e.actorType === "system")).toBe(true);
	});

	it("reports a stale or failing mailbox in the inbox and in Operations", async () => {
		const mine = async () =>
			(await view(officer)).available.find((b) => b.id === box);
		const status = () => mailHealth(db, eq(schema.mailboxes.id, box));
		await pass();
		expect(await mine()).toMatchObject({ stale: false, syncProblem: null });
		await db
			.update(schema.mailboxes)
			.set({ lastSync: sql`now()-interval '20 minutes'` })
			.where(eq(schema.mailboxes.id, box));
		expect((await mine())?.stale).toBe(true);
		provider.folders = { INBOX: provider.folders.INBOX };
		await pass();
		expect(await mine()).toMatchObject({
			stale: true,
			syncState: "failed",
			syncProblem: "folder",
		});
		expect(await status()).toMatchObject({
			configured: 1,
			stale: 1,
			failed: 1,
			problems: [{ title: "Board", problem: "folder" }],
		});
	});
});

// Saves, queues and delivers one message. The fake server accepts it.
async function send(input: Draft, by = officer) {
	const saved = await saveDraft(db, by, input, files);
	const attempt = await sendDraft(db, by, saved.id, 1, async () => {});
	await deliverNow(attempt);
	return { ...saved, attempt };
}
const deliverNow = (
	attempt: string,
	outcome: "sent" | "uncertain" = "sent",
	seen: (raw: string, to: string[]) => void = () => {},
) =>
	processDelivery(
		db,
		attempt,
		signal,
		async (c, message, parts) => {
			const { raw, envelope } = await composeMail(c, message, parts);
			seen(raw.toString(), envelope.to);
			return { outcome, accepted: outcome === "sent" ? 1 : 0 };
		},
		files,
		(d, c, s, f) => fileNow(d, c, s, f, provider.connect),
	);
const one = async (id: string) =>
	(
		await db
			.select()
			.from(schema.mailMessages)
			.where(eq(schema.mailMessages.id, id))
	)[0];
const attemptOf = async (id: string) =>
	(
		await db
			.select()
			.from(schema.mailAttempts)
			.where(eq(schema.mailAttempts.messageId, id))
	)[0];

describe("the provider's Sent folder", () => {
	it("receives one copy, which a later sync recognizes", async () => {
		const sent = await send(
			draft("Copied", {
				bcc: ["hidden@example.test"],
				attachments: [
					{ name: "notice.txt", content: Buffer.from("x").toString("base64") },
				],
			}),
		);
		expect((await one(sent.id)).sentCopy).toBe("stored");
		const [copy] = provider.folders.Sent.mail.values();
		const parsed = await simpleParser(copy.raw);
		expect(parsed.subject).toBe("Copied");
		expect(parsed.from?.value[0].name).toBe("Maple Hollow Board");
		expect(parsed.attachments[0].filename).toBe("notice.txt");
		expect(copy.raw.toString()).not.toContain("hidden@example.test");
		await pass();
		await pass();
		expect(provider.appended).toBe(1);
		expect(await mail()).toHaveLength(1);
	});

	it("keeps the delivery result when the copy fails and adds it with a later sync", async () => {
		provider.appendError = failure({ responseStatus: "NO" });
		const { id } = await send(draft("Later"));
		expect(await one(id)).toMatchObject({
			status: "sent",
			sentCopy: "pending",
		});
		expect((await attemptOf(id)).outcome).toBe("sent");
		await pass();
		expect((await state()).syncState).toBe("ready");
		expect(provider.appended).toBe(0);
		provider.appendError = undefined;
		await pass();
		expect((await one(id)).sentCopy).toBe("stored");
		// An interruption after the append leaves the mark behind.
		await db
			.update(schema.mailMessages)
			.set({ sentCopy: "pending" })
			.where(eq(schema.mailMessages.id, id));
		await pass();
		expect(provider.appended).toBe(1);
		expect((await one(id)).sentCopy).toBe("stored");
		expect(await mail()).toHaveLength(1);
		expect(
			await db
				.select()
				.from(schema.mailAttempts)
				.where(eq(schema.mailAttempts.messageId, id)),
		).toHaveLength(1);
	});

	it("makes no copy of a message whose delivery is uncertain", async () => {
		const saved = await saveDraft(db, officer, draft("Unclear"), files);
		const attempt = await sendDraft(db, officer, saved.id, 1, async () => {});
		await deliverNow(attempt, "uncertain");
		await pass();
		expect(provider.appended).toBe(0);
		expect((await one(saved.id)).sentCopy).toBeNull();
	});
});

describe("bounces", () => {
	const contact = async (email: string) => {
		const [row] = await db
			.insert(schema.people)
			.values({
				id: randomUUID(),
				name: "Resident",
				kind: "individual",
				email,
				createdBy: officer.userId,
			})
			.returning();
		return row;
	};
	const problems = (personId: string) =>
		db
			.select()
			.from(schema.contactIssues)
			.where(eq(schema.contactIssues.personId, personId));

	it("records a returned message on the delivery and on the contact", async () => {
		const email = `${randomUUID()}@example.test`;
		const resident = await contact(email);
		const sent = await send(draft("Returned", { to: [email] }));
		const { headerId } = await one(sent.id);
		provider.add(report(headerId, email, "4.4.1", "delayed"));
		provider.add(report("<unrelated@example.test>", email));
		provider.add(report(headerId, "stranger@example.test", "5.7.1"));
		await pass();
		expect(await problems(resident.id)).toEqual([]);
		// One recipient only, so the report can name a forwarding address.
		expect((await one(sent.id)).bounced).toEqual([email]);
		provider.add(report(headerId, email));
		await pass();
		expect(await problems(resident.id)).toMatchObject([
			{ channel: "email", address: email, resolvedAt: null },
		]);
		expect((await attemptOf(sent.id)).outcome).toBe("bounced");
		expect((await one(sent.id)).status).toBe("sent");
		const { detail } = await view(officer, sent.threadId);
		expect(detail?.contents).toHaveLength(4);
		expect(detail?.contents.filter((m) => m.bounce)).toHaveLength(2);
		expect(detail?.contents.find((m) => m.id === sent.id)?.bounced).toEqual([
			email,
		]);
		provider.add(report(headerId, email));
		await pass();
		expect(await problems(resident.id)).toHaveLength(1);
	});

	it("ignores a report that arrives in another mailbox or names someone else", async () => {
		const [a, b] = [randomUUID(), randomUUID()].map(
			(id) => `${id}@example.test`,
		);
		const resident = await contact(a);
		const sent = await send(draft("Two people", { to: [a, b] }));
		const { headerId } = await one(sent.id);
		provider.add(report(headerId, "other@example.test"));
		await pass();
		expect((await one(sent.id)).bounced).toEqual([]);
		const first = box;
		const [second] = await db
			.insert(schema.mailboxes)
			.values({
				title: "Treasurer",
				kind: "Treasurer",
				address: `${randomUUID()}@example.test`,
			})
			.returning();
		box = second.id;
		await configureMail(db, {
			mailboxId: box,
			imap: login,
			smtp: login,
			sentFolder: "Sent",
		});
		provider.add(report(headerId, a));
		await pass();
		box = first;
		expect((await one(sent.id)).bounced).toEqual([]);
		expect(await problems(resident.id)).toEqual([]);
	});

	it("holds announcements while the mailbox is stopped and records their bounces", async () => {
		const resident = await contact(`${randomUUID()}@example.test`);
		if (!resident.email) throw new Error();
		for (const action of ["announcements.publish", "announcements.send"])
			await db
				.insert(schema.accessGrants)
				.values({ role: "board", action, userId: officer.userId });
		const propertyId = randomUUID();
		const createdBy = officer.userId;
		await db.insert(schema.properties).values({
			id: propertyId,
			lotId: randomUUID().slice(0, 8),
			streetAddress: "1 Maple Road",
			status: "active",
			createdBy,
		});
		await db.insert(schema.propertyRelationships).values({
			id: randomUUID(),
			propertyId,
			personId: resident.id,
			role: "owner",
			residence: "resident",
			startsOn: "2020-01-01",
			createdBy,
		});
		await db.insert(schema.contactChoices).values({
			personId: resident.id,
			revision: resident.revision,
			emailNotice: true,
			postal: false,
			optionalNews: false,
			shareEmail: false,
			shareName: false,
			sharePhone: false,
			shareAddress: false,
			createdBy,
		});
		const channels = ["Email"];
		await db
			.insert(schema.association)
			.values({ administratorId: createdBy, noticeChannels: channels })
			.onConflictDoUpdate({
				target: schema.association.singleton,
				set: { noticeChannels: channels },
			});
		const [rule] = await db
			.insert(schema.noticeRules)
			.values({
				kind: "official",
				description: "Notices",
				email: true,
				postal: false,
				createdBy,
			})
			.returning();
		await db.insert(schema.notices).values({
			kind: "official",
			title: "Water shutoff",
			body: "Tuesday",
			audience: "owners",
			pinned: false,
			urgent: false,
			startsAt: new Date(Date.now() - 60000),
			expiresAt: new Date(Date.now() + 3600000),
			mailboxId: box,
			ruleId: rule.id,
			createdBy,
			approvedBy: createdBy,
			approvedAt: new Date(),
		});
		const delivery = async () =>
			(
				await db
					.select()
					.from(schema.noticeDeliveries)
					.where(eq(schema.noticeDeliveries.personId, resident.id))
			)[0];
		const sent: string[] = [];
		const run = () =>
			dispatch(db, async (_, message) => {
				sent.push(message.headerId);
				return { outcome: "sent", accepted: 1 };
			});
		// The mailbox has not synced. Nobody would see the answers.
		await plan(db);
		expect(await run()).toBeUndefined();
		await plan(db);
		expect(await delivery()).toMatchObject({
			status: "queued",
			reason: "Waiting for the mailbox to sync",
		});
		await pass();
		expect(await run()).toBe("sent");
		const row = await delivery();
		expect(sent).toEqual([noticeMessageId(row.id, 1, address)]);
		provider.add(report(sent[0], resident.email));
		await pass();
		expect(await delivery()).toMatchObject({
			status: "failed",
			reason: "Returned by the recipient's mail server",
		});
		expect(await problems(resident.id)).toHaveLength(1);
		// The sender is still checked when the message goes out.
		await db
			.update(schema.noticeDeliveries)
			.set({ status: "queued" })
			.where(eq(schema.noticeDeliveries.id, row.id));
		await revoke(officer);
		expect(await run()).toBe("held");
		expect(sent).toHaveLength(1);
	});
});

describe("connection settings", () => {
	const form = (extra: Partial<Setup> = {}): Setup => ({
		mailboxId: box,
		displayName: "Maple Hollow Board",
		imap: { ...login, password: "" },
		smtp: { ...login, port: 465, password: "" },
		inboxFolder: "INBOX",
		sentFolder: "Sent",
		...extra,
	});
	const verifySmtp = async () => {};

	it("reports each part of a connection test in plain words", async () => {
		const run = (input = form(), smtp: () => Promise<unknown> = verifySmtp) =>
			testSetup(db, officer, input, {
				connect: provider.connect,
				verifySmtp: smtp,
			});
		expect(await run()).toMatchObject({
			ok: true,
			checks: [
				{ name: "Receiving mail", ok: true },
				{ name: "Inbox folder", ok: true },
				{ name: "Sent folder", ok: true },
				{ name: "Sending mail", ok: true },
			],
		});
		provider.folders["Sent Items"] = provider.folders.Sent;
		const { Sent: _, ...rest } = provider.folders;
		provider.folders = rest;
		const missing = await run();
		expect(missing.ok).toBe(false);
		expect(missing.checks[2]).toMatchObject({ name: "Sent folder", ok: false });
		expect(missing.checks[2].message).toContain("“Sent Items”");
		provider.signInError = failure({
			authenticationFailed: true,
			responseText: `bad ${password}`,
		});
		const refused = await run(form(), async () => {
			throw failure({ code: "ESOCKET", originalCode: "ECONNREFUSED" });
		});
		expect(refused.checks).toEqual([
			{
				name: "Receiving mail",
				ok: false,
				message: "The mail provider refused the user name or password.",
			},
			{
				name: "Sending mail",
				ok: false,
				message:
					"The mail server could not be reached. Check the host and port.",
			},
		]);
		expect(provider.appended).toBe(0);
	});

	it("never returns the password or hands it to another server", async () => {
		const shown = await readSetup(db, officer, box);
		expect(shown).toMatchObject({ imap: { user: login.user } });
		expect(JSON.stringify(shown)).not.toContain(password);
		const elsewhere = form({
			imap: { ...login, password: "", host: "elsewhere.example.test" },
		});
		let connected = false;
		const test = await testSetup(db, officer, elsewhere, {
			connect: (l) => {
				connected = true;
				return provider.connect(l);
			},
			verifySmtp,
		});
		expect(connected).toBe(false);
		expect(test.message).toContain("Enter the password for receiving mail");
		expect((await saveSetup(db, officer, elsewhere)).saved).toBe(false);
		expect(
			(await saveSetup(db, officer, form({ sentFolder: "Archive/Sent" })))
				.saved,
		).toBe(true);
		const saved = await transportFor(db, box);
		expect(saved.sentFolder).toBe("Archive/Sent");
		expect(saved.imap.password === password).toBe(true);
		expect(
			JSON.stringify(await db.select().from(schema.auditEvents)),
		).not.toContain(password);
	});

	it("is limited to administrators of that mailbox", async () => {
		const reader = await person();
		await allow(reader, "view", "reply", "send");
		await expect(readSetup(db, reader, box)).rejects.toThrow();
		await expect(saveSetup(db, reader, form())).rejects.toThrow();
		await expect(
			testSetup(db, reader, form(), { connect: provider.connect, verifySmtp }),
		).rejects.toThrow();
	});
});

describe("composing", () => {
	it("never lets a private note reach an outgoing message, also when forwarding", async () => {
		provider.add(
			[
				"From: outside@example.test",
				"Subject: Plan",
				"Message-ID: <plan@example.test>",
				"MIME-Version: 1.0",
				'Content-Type: multipart/mixed; boundary="p"',
				"",
				"--p",
				"Content-Type: text/plain",
				"",
				"Please review",
				"--p",
				"Content-Disposition: attachment; filename=plan.txt",
				"Content-Type: text/plain",
				"",
				"drawing",
				"--p--",
				"",
			].join("\r\n"),
		);
		await pass();
		const [original] = await mail();
		await act(db, officer, {
			kind: "note",
			threadId: original.threadId,
			version: 1,
			body: "Secret remark",
		});
		const { detail } = await view(officer, original.threadId);
		const [file] = detail?.attachments ?? [];
		const sent: string[] = [];
		for (const input of [
			draft("Fwd", { forwardOfId: original.id, forwardFiles: [file.id] }),
			draft("Re", {
				to: ["outside@example.test"],
				replyToId: original.id,
				threadVersion: 2,
			}),
		]) {
			const saved = await saveDraft(db, officer, input, files);
			const attempt = await sendDraft(db, officer, saved.id, 1, async () => {});
			await deliverNow(attempt, "sent", (raw) => sent.push(raw));
		}
		expect(sent).toHaveLength(2);
		expect(sent.join()).not.toContain("Secret remark");
		const forwarded = await simpleParser(sent[0]);
		expect(forwarded.attachments[0].content.toString().trim()).toBe("drawing");
		expect(forwarded.inReplyTo).toBeUndefined();
	});

	it("asks for the send right to add someone to a reply, up to the delivery", async () => {
		provider.add(text("question"));
		await pass();
		const [original] = await mail();
		const helper = await person();
		await allow(helper, "view", "reply");
		const reply = draft("Re: question", {
			to: ["outside@example.test"],
			replyToId: original.id,
			threadVersion: 1,
		});
		const wider = { ...reply, bcc: ["manager@example.test"] };
		await expect(saveDraft(db, helper, wider, files)).rejects.toThrow();
		await saveDraft(db, helper, reply, files);
		const [sendGrant] = await db
			.insert(schema.accessGrants)
			.values({
				role: "board",
				action: "mailbox.send",
				userId: helper.userId,
				mailboxId: box,
			})
			.returning();
		const saved = await saveDraft(db, helper, wider, files);
		const attempt = await sendDraft(db, helper, saved.id, 1, async () => {});
		await db
			.update(schema.accessGrants)
			.set({ revokedAt: new Date() })
			.where(eq(schema.accessGrants.id, sendGrant.id));
		let sent = 0;
		await deliverNow(attempt, "sent", () => sent++);
		expect(sent).toBe(0);
		expect((await attemptOf(saved.id)).outcome).toBe("held");
	});

	it("adds and removes attachments on a saved draft", async () => {
		const file = (name: string) => ({
			name,
			content: Buffer.from(name).toString("base64"),
		});
		const saved = await saveDraft(
			db,
			officer,
			draft("Files", { attachments: [file("a.txt"), file("b.txt")] }),
			files,
		);
		const names = async () =>
			((await view(officer, saved.threadId)).detail?.attachments ?? [])
				.map((f) => f.name)
				.sort();
		const before = (await view(officer, saved.threadId)).detail?.attachments;
		await saveDraft(
			db,
			officer,
			draft("Files", {
				messageId: saved.id,
				draftVersion: 1,
				threadVersion: 1,
				attachments: [file("c.txt")],
				removeFiles: [before?.find((f) => f.name === "a.txt")?.id ?? ""],
			}),
			files,
		);
		expect(await names()).toEqual(["b.txt", "c.txt"]);
		let to: string[] = [];
		const attempt = await sendDraft(db, officer, saved.id, 2, async () => {});
		await deliverNow(attempt, "sent", (_, envelope) => {
			to = envelope;
		});
		expect(to).toEqual(["resident@example.test"]);
	});
});
