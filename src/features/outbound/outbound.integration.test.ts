import { randomUUID as uid } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { and, eq, inArray, like, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { simpleParser } from "mailparser";
import nodemailer from "nodemailer";
import { afterAll, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { db as shared } from "#/db";
import * as s from "#/db/schema";
import { scratchDatabase } from "#/db/testing";
import { env } from "#/env";
import { notificationValues } from "#/integrations/notifications/notifications.server";
import { closeApplicationEmail, getApplicationEmail } from "#/lib/email.server";
import {
	notificationEmailAdapter,
	signed,
} from "#/lib/notification-email.server";
import { invitation } from "../access/invite.server";
import {
	type AccountMail,
	changeMail,
	codeMail,
	deliverMail,
	MailHeld,
	openMail,
	passwordMail,
	signInLink,
} from "../account/mail.server";
import { deliver as sendRecovery } from "../account/recovery.server";
import {
	deliver as deliverBilling,
	sendInvoices,
	sendQueued,
} from "../billing/delivery.server";
import { createDraft, issueInvoice } from "../billing/invoices.server";
import { originals } from "../billing/paper.server";
import { allocateReceipt } from "../billing/settlement.server";
import { dispatch, plan } from "../communications/delivery.server";
import { desk, update } from "../communications/notices.server";
import { deliverAlert, deliverNotice } from "../forms/notice.server";
import { attachmentStore } from "../mail/attachments.server";
import { configureMail } from "../mail/credentials.server";
import { importMail } from "../mail/inbound.server";
import {
	deliver,
	processDelivery,
	review,
	saveDraft,
	sendDraft,
} from "../mail/outbound.server";
import { command as matterCommand } from "../matters/input";
import { changeMatter } from "../matters/matters.server";
import { follow } from "../payments/collections.server";
import { sendReminder } from "../payments/mandate.server";
import { plusDays } from "../payments/model";
import { sendInvitation } from "../properties/residents.server";
import { captureMail } from "./capture.fixture";
import { changeHeld, listHeld, type Queue } from "./held.server";
import {
	confirmLimits,
	limitStatus,
	readLimits,
	readShared,
	saveLimits,
	saveShared,
} from "./limits.server";
import type { HeldKind } from "./model";

const scratch = scratchDatabase("outbound");
const { pool } = scratch;
const db = drizzle({ client: pool, schema: s });
const person = () => ({ userId: uid(), sessionId: uid() });
// The administrator also does the work here. The treasurer has an office's
// rights and may not touch the restriction. The owner only has a home.
const admin = person(),
	treasurer = person(),
	owner = person();
const mail = (label: string) => `${label}-${scratch.name}@example.test`;
const allowed = mail("allowed"),
	second = mail("second"),
	outside = mail("outside");
const fundId = uid(),
	accountId = uid(),
	mailboxId = uid(),
	policies = { from: "office@example.test" };
const signal = new AbortController().signal;
let day = "";
let server: Awaited<ReturnType<typeof captureMail>>;
let directory: string;
let files: ReturnType<typeof attachmentStore>;
let original: typeof s.mailRestriction.$inferSelect | undefined;

// The gate runs with its own rules. Only the encryption is left out, because
// the capture server has no certificate.
const plain = () =>
	nodemailer.createTransport({
		host: "127.0.0.1",
		port: server.port,
		ignoreTLS: true,
	}) as unknown as ReturnType<NonNullable<Parameters<typeof deliver>[4]>>;
const throughServer: typeof deliver = (c, message, parts, item) =>
	deliver(c, message, parts, item, plain);
const limit = async (
	values: Partial<typeof s.mailRestriction.$inferInsert>,
) => {
	for (const each of [db, shared])
		await each.update(s.mailRestriction).set({
			limited: true,
			addresses: [allowed, second],
			domains: [],
			officeHolders: false,
			...values,
		});
};
const heldRows = async () =>
	(
		await Promise.all(
			[db, shared].map((each) =>
				each
					.select()
					.from(s.heldMail)
					.where(
						sql`array_to_string(${s.heldMail.recipients},' ') like ${`%${scratch.name}%`}`,
					),
			),
		)
	).flat();
const waiting = async () =>
	(await heldRows()).filter((row) => row.state === "held");

const homes = new Map<string, { id: string; person: string }>();
async function home(email: string) {
	const known = homes.get(email);
	if (known) return known;
	const id = uid(),
		personId = uid(),
		relationshipId = uid(),
		createdBy = admin.userId;
	await db.insert(s.properties).values({
		id,
		createdBy,
		lotId: `L${homes.size}`,
		streetAddress: `${homes.size} Maple Hollow`,
		status: "active",
		section: email,
	});
	await db.insert(s.people).values({
		id: personId,
		createdBy,
		name: "Owner",
		kind: "individual",
		email,
		mailingAddress: "1 Maple Hollow",
	});
	await db.insert(s.contactChoices).values({
		personId,
		createdBy,
		revision: 1,
		emailNotice: true,
		optionalNews: true,
		postal: false,
		shareName: false,
		shareEmail: false,
		sharePhone: false,
		shareAddress: false,
	});
	await db.insert(s.propertyRelationships).values({
		id: relationshipId,
		createdBy,
		propertyId: id,
		personId,
		role: "owner",
		residence: "unknown",
		startsOn: "2020-01-01",
	});
	await db
		.insert(s.deliveryContacts)
		.values({ relationshipId, propertyId: id, primary: true, createdBy });
	const made = { id, person: personId };
	homes.set(email, made);
	return made;
}
async function invoice(email: string) {
	const at = await home(email);
	const id = uid();
	await db.transaction(async (tx) => {
		await createDraft(tx, admin, id, {
			payerId: at.person,
			propertyId: at.id,
			fundId,
			issueDate: plusDays(day, -10),
			dueDates: [plusDays(day, -2)],
			items: [
				{
					kind: "other",
					description: "Gate remote",
					quantity: 1000,
					unitCents: 10000,
					accountId,
				},
			],
		});
		await issueInvoice(tx, admin, id);
	});
	return id;
}
const bill = (target: "invoice" | "receipt", targetId: string, id = uid()) =>
	deliverBilling(
		admin,
		{ id, target, targetId, method: "email", reviewed: false },
		{ database: db },
	);
async function announce(email: string, kind: "official" | "news") {
	await home(email);
	const title = uid();
	await update(db, admin, {
		action: "draft",
		kind,
		title,
		body: "Message",
		audience: "owners",
		section: email,
		pinned: false,
		urgent: false,
		startsAt: new Date(Date.now() - 60000).toISOString(),
		expiresAt: new Date(Date.now() + 3600000).toISOString(),
		mailboxId,
		meetingId: "",
	});
	const row = (await desk(db, admin)).drafts.find((d) => d.title === title);
	await update(db, admin, { action: "approve", id: row?.id });
	await plan(db);
	return dispatch(db, throughServer);
}
let arrivals = 0;
async function received(from: string) {
	arrivals++;
	await importMail(
		db,
		{
			box: mailboxId,
			raw: Buffer.from(
				[
					`From: ${from}`,
					"To: office@example.test",
					`Subject: Question ${arrivals}`,
					`Message-ID: <${uid()}@example.test>`,
					"",
					"Question",
				].join("\r\n"),
			),
			uid: arrivals,
			validity: "1",
			receivedAt: new Date(),
			sent: false,
		},
		files,
	);
	const [message] = await db
		.select()
		.from(s.mailMessages)
		.where(eq(s.mailMessages.subject, `Question ${arrivals}`));
	return message;
}
async function write(
	to: string[],
	cc: string[] = [],
	bcc: string[] = [],
	more: object = {},
) {
	const saved = await saveDraft(
		db,
		admin,
		{
			mailboxId,
			sender: policies.from,
			subject: "From the office",
			body: "Body",
			to,
			cc,
			bcc,
			attachments: [],
			...more,
		},
		files,
	);
	const attempt = await sendDraft(db, admin, saved.id, 1, async () => {});
	await processDelivery(db, attempt, signal, throughServer, files);
	return { id: saved.id, attempt };
}
const messageState = async (id: string) =>
	(
		await db
			.select({ status: s.mailMessages.status })
			.from(s.mailMessages)
			.where(eq(s.mailMessages.id, id))
	)[0].status;
async function submitted(email: string, reviewerId?: string, receipt = email) {
	const [form] = await db
		.insert(s.publications)
		.values({
			reviewerId,
			familyId: uid(),
			revision: 1,
			section: "form",
			title: "Request",
			body: "",
			email: "",
			audience: "public",
			fields: [],
			createdBy: admin.userId,
		})
		.returning();
	const [submission] = await db
		.insert(s.submissions)
		.values({
			nonce: uid(),
			revisionId: form.id,
			receiptEmail: receipt,
			reviewerId,
			answers: [],
		})
		.returning();
	return submission;
}
async function formAlert(email: string) {
	const usable = { emailVerified: true, twoFactorEnabled: true };
	const [{ id: userId }] = await db
		.insert(s.user)
		.values({ id: uid(), name: "Reviewer", email, ...usable })
		.onConflictDoUpdate({ target: s.user.email, set: usable })
		.returning();
	await db
		.insert(s.accessGrants)
		.values({ userId, role: "board", action: "forms.review" });
	const { id: submissionId } = await submitted(email, userId, mail("visitor"));
	const [alert] = await db
		.insert(s.formAlerts)
		.values({ submissionId, userId })
		.returning();
	await deliverAlert(db, alert.id);
	return alert.id;
}
async function formReceipt(email: string) {
	const submission = await submitted(email);
	const [notice] = await db
		.insert(s.formNotices)
		.values({ submissionId: submission.id, version: 1 })
		.returning();
	await deliverNotice(db, notice.id);
	return notice.id;
}
// Adds somebody outside the board to a matter, and delivers what it queued.
async function addToMatter(email: string) {
	const counsel = uid();
	await db
		.insert(s.user)
		.values({ id: counsel, name: "Counsel", email, emailVerified: true });
	await db.insert(s.accessGrants).values({
		userId: counsel,
		role: "accountant",
		action: "accounting.view",
	});
	const queue: AccountMail[] = [];
	const run = (input: unknown) =>
		changeMatter(db, admin, matterCommand.parse(input), async (message) => {
			queue.push(
				typeof message === "function" ? message("Maple Hollow") : message,
			);
		});
	const id = await run({
		action: "open",
		details: {
			title: secret,
			kind: "legal",
			sensitivity: "board",
			officeId: "",
			summary: secret,
		},
	});
	expect(queue).toEqual([]);
	await run({
		action: "invite",
		id,
		userId: counsel,
		role: "Counsel",
		write: true,
		endsOn: "",
	});
	expect(queue.map((message) => message.to)).toEqual([email]);
	// The message says nothing about the matter.
	expect(JSON.stringify(queue)).not.toContain(secret);
	for (const message of queue) await deliverMail(message);
}
const quietly = (work: Promise<unknown>) => work.catch(() => {});

beforeAll(async () => {
	server = await captureMail();
	directory = await mkdtemp(join(tmpdir(), "outbound-"));
	files = attachmentStore(directory);
	vi.stubEnv("SMTP_HOST", "127.0.0.1");
	vi.stubEnv("SMTP_PORT", String(server.port));
	vi.stubEnv("SMTP_SECURITY", "opportunistic");
	vi.stubEnv("SMTP_USER", "");
	vi.stubEnv("SMTP_PASSWORD", "");
	vi.stubEnv("EMAIL_FROM_ADDRESS", "office@example.test");
	closeApplicationEmail();
	[original] = await shared.select().from(s.mailRestriction);
	await scratch.create();
	await migrate(db, { migrationsFolder: "drizzle" });
	for (const { userId, sessionId } of [admin, treasurer, owner]) {
		await db.insert(s.user).values({
			id: userId,
			name: "Fixture",
			email: mail(userId),
			emailVerified: true,
			twoFactorEnabled: true,
		});
		await db.insert(s.session).values({
			id: sessionId,
			userId,
			token: uid(),
			expiresAt: new Date(Date.now() + 600000),
			factorVerified: true,
		});
	}
	await db.insert(s.association).values({
		administratorId: admin.userId,
		acceptedAt: new Date(),
		displayName: "Maple Hollow Homeowners Association",
		remittanceAddress: "1 Maple Hollow",
		noticeChannels: ["Portal", "Email"],
	});
	const work = [
		...["view", "post", "correct", "approve", "send"].map(
			(action) => `accounting.${action}`,
		),
		...["manage", "policy", "publish", "send"].map(
			(action) => `announcements.${action}`,
		),
		"properties.view",
	];
	const running = ["access.manage", "matters.view", "matters.manage"];
	await db.insert(s.accessGrants).values([
		...[...work, ...running].map((action) => ({
			role: "administrator" as const,
			userId: admin.userId,
			action,
		})),
		...work.map((action) => ({
			role: "board" as const,
			userId: treasurer.userId,
			action,
		})),
	]);
	await db.insert(s.mailboxes).values({
		id: mailboxId,
		kind: "shared",
		title: "Office",
		address: policies.from,
		actorId: admin.userId,
	});
	await db.insert(s.accessGrants).values(
		["view", "send", "reply", "manage"].map((action) => ({
			userId: admin.userId,
			role: "board" as const,
			action: `mailbox.${action}`,
			mailboxId,
		})),
	);
	const login = {
		host: "example.test",
		user: uid(),
		password: uid(),
		port: 993,
		security: "tls" as const,
	};
	await configureMail(db, {
		mailboxId,
		imap: login,
		smtp: login,
		sentFolder: "Sent",
	});
	// Keeps a sent message from being filed in a Sent folder that is not there.
	await db
		.update(s.mailboxes)
		.set({ autoSync: true, lastSync: new Date(), syncState: "ready" });
	const {
		rows: [now],
	} = await pool.query<{ day: string; year: number }>(
		`select d::text as day,extract(year from d)::int as year from (select (now() at time zone 'America/New_York')::date as d) today`,
	);
	day = now.day;
	for (const year of [now.year - 1, now.year, now.year + 1])
		await db.insert(s.fiscalPeriods).values({
			startsOn: `${year}-01-01`,
			endsOn: `${year}-12-31`,
			yearEnd: `${year}-12-31`,
		});
	await db
		.insert(s.funds)
		.values({ id: fundId, name: "Operating", code: "OP", kind: "operating" });
	await db.insert(s.billingPolicies).values({
		revision: 1,
		actorId: admin.userId,
		settings: {
			prefix: "INV-",
			title: "Invoice",
			terms: "Terms",
			instructions: "Mail a check",
			partial: true,
			order: "oldest",
		},
	});
	await db
		.insert(s.ledgerAccounts)
		.values({ id: accountId, name: "Dues", code: "400", kind: "income" });
	for (const purpose of ["receivables", "unapplied", "undeposited"] as const) {
		const id = uid();
		await db.insert(s.ledgerAccounts).values({
			id,
			name: purpose,
			code: purpose,
			kind: purpose === "unapplied" ? "liability" : "asset",
		});
		await db
			.insert(s.postingMappings)
			.values({ purpose, fundId, accountId: id });
	}
	for (const kind of ["official", "news"] as const)
		await update(db, admin, {
			action: "rule",
			kind,
			description: "Confirmed",
			email: true,
			postal: false,
		});
}, 60000);
beforeEach(async () => {
	server.envelopes.length = 0;
	for (const each of [db, shared])
		await each
			.delete(s.heldMail)
			.where(
				sql`array_to_string(${s.heldMail.recipients},' ') like ${`%${scratch.name}%`}`,
			);
	await limit({});
});
afterAll(async () => {
	closeApplicationEmail();
	vi.unstubAllEnvs();
	if (original) await shared.update(s.mailRestriction).set(original);
	await shared
		.delete(s.heldMail)
		.where(
			sql`array_to_string(${s.heldMail.recipients},' ') like ${`%${scratch.name}%`}`,
		);
	for (const { key } of await db
		.select({ key: s.invoices.pdfKey })
		.from(s.invoices)
		.catch(() => []))
		if (key) await originals.deleteObject(key);
	await rm(directory, { recursive: true, force: true });
	await server.close();
	await scratch.drop();
});

// Every kind of message, sent the way the application sends it.
const secret = "secret-credential-1234567890";
const senders: [string, HeldKind, (to: string) => Promise<unknown>][] = [
	[
		"sign-in link",
		"account.link",
		(to) =>
			deliverMail(signInLink(to, `https://example.test/${secret}`, "/app")),
	],
	[
		"sign-in code",
		"account.code",
		(to) => deliverMail(codeMail(to, secret, "sign-in")),
	],
	[
		"second factor",
		"account.code",
		(to) => deliverMail(codeMail(to, secret, "factor")),
	],
	[
		"email change code",
		"account.code",
		(to) => deliverMail(codeMail(to, secret, "address")),
	],
	[
		"password reset",
		"account.password",
		(to) => deliverMail(passwordMail(to, secret)),
	],
	[
		"account change notice",
		"account.change",
		(to) => deliverMail(changeMail(to, "password")),
	],
	[
		"administrator restore notice",
		"account.change",
		(to) => deliverMail(changeMail(to, "restored")),
	],
	["custodian recovery", "account.recovery", (to) => sendRecovery(to, secret)],
	[
		"invitation",
		"account.invitation",
		(to) => deliverMail(invitation({ name: "Sam Rivera", email: to })),
	],
	[
		"invitation for a home",
		"account.invitation",
		(to) =>
			sendInvitation(
				{
					email: to,
					setup: true,
					homes: [{ name: "12 Alder Lane", expiresOn: "2099-01-01" }],
					documents: [uid()],
				},
				deliverMail,
			),
	],
	["notice about a matter", "account.invitation", addToMatter],
	[
		"invoice",
		"billing.invoice",
		async (to) => bill("invoice", await invoice(to)),
	],
	[
		"invoice run",
		"billing.invoice",
		async (to) => {
			const queue: string[] = [];
			const ids = [await invoice(to)];
			await db.transaction((tx) =>
				sendInvoices(
					tx,
					admin,
					{ action: "send", method: "email", ids },
					async (_, id) => queue.push(id),
				),
			);
			for (const id of queue) await sendQueued(id, undefined, db);
		},
	],
	[
		"receipt",
		"billing.receipt",
		async (to) => {
			const at = await home(to);
			const id = uid();
			await db.transaction(async (tx) =>
				allocateReceipt(tx, admin, {
					kind: "check",
					id,
					payerId: at.person,
					propertyId: at.id,
					invoiceIds: [],
					fundId,
					amount: 100,
					receivedOn: day,
					reference: "1",
				}),
			);
			await bill("receipt", id);
		},
	],
	[
		"payment reminder",
		"billing.reminder",
		async (to) =>
			follow(
				admin,
				await invoice(to),
				"email",
				undefined,
				false,
				undefined,
				db,
			),
	],
	[
		"automatic payment notice",
		"billing.payment",
		(to) => sendReminder(to, "Text", uid()),
	],
	["official notice", "announcement", (to) => announce(to, "official")],
	["news", "announcement", (to) => announce(to, "news")],
	["form receipt", "form.receipt", formReceipt],
	["submission to review", "form.review", formAlert],
	["new message", "mailbox", (to) => write([to])],
	["copy", "mailbox", (to) => write([allowed], [to])],
	["blind copy", "mailbox", (to) => write([allowed], [], [to])],
	[
		"reply with copies",
		"mailbox",
		async (to) => {
			const message = await received(allowed);
			return write([allowed], [second], [to], {
				replyToId: message.id,
				threadVersion: 1,
			});
		},
	],
	[
		"forward",
		"mailbox",
		async (to) =>
			write([to], [allowed], [second], {
				forwardOfId: (await received(allowed)).id,
			}),
	],
	[
		"notification",
		"notification",
		(to) =>
			notificationEmailAdapter({
				resolveEmail: async () => to,
				compose: (notification) => signed(db, notification),
				email: getApplicationEmail,
			})(
				{
					...notificationValues({
						recipientId: "x",
						type: "fixture.created",
						title: "Title",
						body: "Body",
					}),
				},
				{ signal },
			),
	],
];
// What a person sees in their mailbox, and on a phone before they unlock it.
async function readsWell(source: string) {
	const { subject = "", text = "", html } = await simpleParser(source);
	const page = html || "";
	const shown = page
		.replace(/<[^>]+>/g, " ")
		.replace(/\s+/g, " ")
		.trim();
	for (const part of [subject, text, page]) {
		expect(part).not.toContain("Commons Console");
		expect(part).not.toContain("undefined");
	}
	const footer =
		/Sent by (Maple Hollow|Maple Hollow Homeowners Association|your association), because \w.+\./;
	expect(text).toMatch(footer);
	if (page) expect(shown).toMatch(footer);
	// A code or a link works for whoever reads it over a shoulder.
	expect(subject).not.toContain(secret);
	expect(subject).not.toMatch(/https?:/);
	for (const preview of [text, shown]) {
		const start = preview.slice(0, 110);
		expect(start).not.toContain(secret);
		if (text.includes(secret)) expect(start).not.toMatch(/https?:/);
	}
	// Links lead to the main public address and say how long they work.
	for (const [link] of text.matchAll(/https?:\S+/g))
		expect(new URL(link).origin).toBe(new URL(env.APP_BASE_URL).origin);
	if (text.includes(secret))
		expect(text).toMatch(/(10|15|30) minutes|24 hours/);
}
it.each(senders)(
	"sends a %s only to allowed addresses",
	async (_, kind, send) => {
		await quietly(send(outside));
		expect(server.envelopes).toEqual([]);
		const [row, ...others] = await waiting();
		expect(others).toEqual([]);
		expect(row).toMatchObject({ kind, blocked: 1, state: "held" });
		expect(row.recipients).toContain(outside);
		// Nothing that a reader of the list, or of the database, could use.
		expect(JSON.stringify(row)).not.toContain(secret);
		expect(row.sealed !== null).toBe(kind === "account.invitation");

		const first = server.messages.length;
		await send(allowed);
		expect(server.envelopes).toHaveLength(1);
		if (kind !== "mailbox") await readsWell(server.messages[first]);
		expect(server.envelopes[0]).toContain(allowed);
		expect(server.envelopes.flat()).not.toContain(outside);
		expect(await waiting()).toHaveLength(1);

		// The same message goes out once mail is not limited.
		await limit({ limited: false });
		await send(mail("anyone"));
		expect(server.envelopes).toHaveLength(2);
		expect(server.envelopes[1]).toContain(mail("anyone"));
		expect(await waiting()).toHaveLength(1);
	},
	20000,
);

it("shows a held message as such in the record of its own feature", async () => {
	const id = uid();
	expect(await bill("invoice", await invoice(outside), id)).toBe("restricted");
	const [delivery] = await db
		.select()
		.from(s.billingDeliveries)
		.where(eq(s.billingDeliveries.id, id));
	expect(delivery.state).toBe("restricted");
	// A second email for the same record would only add to the pile.
	await expect(bill("invoice", delivery.invoiceId ?? "")).rejects.toThrow(
		"held",
	);
	expect(await announce(outside, "official")).toBe("restricted");
	expect(await messageState((await write([allowed], [], [outside])).id)).toBe(
		"restricted",
	);
	const notice = await formReceipt(outside);
	const [receipt] = await db
		.select()
		.from(s.formNotices)
		.where(eq(s.formNotices.id, notice));
	// The link in the held text works for nobody.
	expect(receipt).toMatchObject({
		state: "restricted",
		followupDigest: null,
		expiresAt: null,
	});
	expect(server.envelopes).toEqual([]);
});

it("counts who would be held before anything is sent", async () => {
	await home(outside);
	const ids = [await invoice(outside), await invoice(allowed)];
	const result = await db.transaction((tx) =>
		sendInvoices(
			tx,
			admin,
			{ action: "send", method: "email", ids },
			async () => {},
		),
	);
	expect(result).toContain("1 will be held");
	await update(db, admin, {
		action: "draft",
		kind: "news",
		title: "Everyone",
		body: "Message",
		audience: "homes",
		section: "",
		pinned: false,
		urgent: false,
		startsAt: new Date().toISOString(),
		expiresAt: new Date(Date.now() + 3600000).toISOString(),
		mailboxId,
		meetingId: "",
	});
	const view = await desk(db, admin);
	const draft = view.drafts.find((d) => d.title === "Everyone");
	const reach = view.reach.find((r) => r.id === draft?.id);
	expect(reach?.people).toBe(homes.size);
	expect(reach?.held).toBe(
		[...homes.keys()].filter((x) => x !== allowed && x !== second).length,
	);
});

it("allows exact addresses, exact domains, administrators and, if asked, office holders", async () => {
	const { withheld } = await import("./gate.server");
	const passes = async (address: string) => {
		const [row] = await db
			.select({ held: withheld(sql`${address}::text`) })
			.from(sql`(values(1)) as one`);
		return !row.held;
	};
	await limit({ addresses: [allowed], domains: ["board.test"] });
	expect(await passes(allowed.toUpperCase())).toBe(true);
	expect(await passes("chair@board.test")).toBe(true);
	expect(await passes(mail(admin.userId))).toBe(true);
	for (const address of [
		outside,
		"chair@sub.board.test",
		"chair@notboard.test",
		`${outside}, ${allowed}`,
		`${outside}@board.test`,
		"chair@board.test\nother@example.test",
		"Chair <chair@board.test>",
		"",
		mail(treasurer.userId),
	])
		expect(await passes(address)).toBe(false);
	const [office] = await db
		.insert(s.offices)
		.values({ title: "Treasurer", kind: "officer" })
		.returning();
	const term = {
		officeId: office.id,
		userId: treasurer.userId,
		startsAt: new Date(Date.now() - 2000),
		endsAt: new Date(Date.now() + 60000),
	} as typeof s.officeTerms.$inferInsert;
	await db.insert(s.officeTerms).values(term);
	expect(await passes(mail(treasurer.userId))).toBe(false);
	await limit({ officeHolders: true });
	expect(await passes(mail(treasurer.userId))).toBe(true);
	// Nobody knows who else reads a shared address, so the office is not enough.
	const list = (addresses: string[], before: string[] = [], actor = admin) =>
		saveShared(db, actor, { before, addresses });
	const role = mail(treasurer.userId);
	for (const actor of [treasurer, owner]) {
		expect((await list([role], [], actor)).ok).toBe(false);
		expect(await readShared(db, actor)).toEqual([]);
	}
	expect((await list(["not an address"])).ok).toBe(false);
	expect((await list([role.toUpperCase(), outside])).ok).toBe(true);
	expect(await passes(role)).toBe(false);
	expect(await readShared(db, admin)).toContainEqual({
		address: role,
		account: expect.any(String),
	});
	// A form filled before somebody else saved changes nothing.
	expect((await list([])).ok).toBe(false);
	// An address on the list itself was allowed on purpose.
	await limit({ officeHolders: true, addresses: [role] });
	expect(await passes(role)).toBe(true);
	await limit({ officeHolders: true });
	expect((await list([outside], [role, outside].sort())).ok).toBe(true);
	expect(await passes(role)).toBe(true);
	const changes = await db
		.select({ metadata: s.auditEvents.metadata })
		.from(s.auditEvents)
		.where(eq(s.auditEvents.action, "mail.shared.update"));
	expect(changes).toHaveLength(2);
	for (const metadata of [
		{ officeId: null, added: 2, removed: 0 },
		{ officeId: null, added: 0, removed: 1 },
	])
		expect(changes).toContainEqual({ metadata });
	await db.update(s.officeTerms).set({ endsAt: new Date(Date.now() - 1000) });
	expect(await passes(mail(treasurer.userId))).toBe(false);
	// The first administrator needs the setup mail before accepting the role.
	const nominate = (administratorId: string, acceptedAt: Date | null) =>
		db.update(s.association).set({ administratorId, acceptedAt });
	await nominate(treasurer.userId, null);
	expect(await passes(mail(treasurer.userId))).toBe(true);
	await nominate(treasurer.userId, new Date());
	expect(await passes(mail(treasurer.userId))).toBe(false);
	await nominate(admin.userId, new Date());
	// Without its row the installation is limited, not open.
	await db.delete(s.mailRestriction);
	expect(await passes(allowed)).toBe(false);
	expect(await passes(mail(admin.userId))).toBe(true);
	await db.insert(s.mailRestriction).values({});
});

it("lets only an administrator see, release or discard, and sends what is released once", async () => {
	const jobs: [string, unknown][] = [];
	const queue: Queue = async (_, job, payload) => jobs.push([job, payload]);
	const messages = [
		await write([allowed], [], [outside]),
		await write([outside]),
	];
	const billed = uid();
	await bill("invoice", await invoice(outside), billed);
	const late = await invoice(outside);
	await follow(admin, late, "email", undefined, false, undefined, db);
	expect(await announce(outside, "official")).toBe("restricted");
	const form = await formReceipt(outside);
	const alert = await formAlert(outside);
	const held = await waiting();
	expect(held).toHaveLength(7);
	const ids = held.map((row) => row.id);

	for (const actor of [treasurer, owner]) {
		expect(await listHeld(db, actor, {})).toMatchObject({
			allowed: false,
			matching: 0,
			rows: [],
			kinds: [],
		});
		for (const action of ["release", "discard"])
			expect(await changeHeld(db, actor, { action, ids }, queue)).toEqual({
				done: 0,
				left: 7,
			});
	}
	expect(jobs).toEqual([]);

	const list = await listHeld(db, admin, { kind: "mailbox" });
	expect(list).toMatchObject({ allowed: true, matching: 2 });
	expect((await listHeld(db, admin, { q: "REMINDER" })).matching).toBe(1);
	const drop = held.find((row) => row.ref === messages[1].attempt);
	expect(
		await changeHeld(db, admin, { action: "discard", ids: [drop?.id] }, queue),
	).toEqual({ done: 1, left: 0 });
	expect(await messageState(messages[1].id)).toBe("cancelled");
	expect(jobs).toEqual([]);

	expect(
		await changeHeld(db, admin, { action: "release", ids }, queue),
	).toEqual({
		done: 6,
		left: 1,
	});
	for (let round = 0; round < 2; round++) {
		for (const [job, payload] of jobs) {
			const { id, attemptId } = payload as Record<string, string>;
			if (job === "billing.send") await sendQueued(id, undefined, db);
			if (job === "mail.deliver")
				await processDelivery(db, attemptId, signal, throughServer, files);
			if (job === "forms.notify")
				await ("reviewer" in (payload as object)
					? deliverAlert(db, id)
					: deliverNotice(db, id));
		}
		await dispatch(db, throughServer);
	}
	expect(server.envelopes.map((to) => to.sort())).toHaveLength(6);
	expect(server.envelopes.every((to) => to.includes(outside))).toBe(true);
	expect(await messageState(messages[0].id)).toBe("sent");
	const [reminder] = await db
		.select()
		.from(s.billingDeliveries)
		.where(eq(s.billingDeliveries.invoiceId, late));
	expect(reminder.state).toBe("accepted");
	expect(
		(await db.select().from(s.formNotices).where(eq(s.formNotices.id, form)))[0]
			.state,
	).toBe("accepted");
	expect((await heldRows()).map((row) => row.state).sort()).toEqual([
		"discarded",
		...Array(6).fill("sent"),
	]);
	// A release covers one message. The next one to the same person is held.
	await write([outside]);
	expect(server.envelopes).toHaveLength(6);
	expect(
		(await db.select().from(s.formAlerts).where(eq(s.formAlerts.id, alert)))[0]
			.state,
	).toBe("accepted");

	const audit = await db
		.select()
		.from(s.auditEvents)
		.where(like(s.auditEvents.action, "mail.held.%"));
	expect(audit.map((row) => row.action).sort()).toEqual([
		"mail.held.discard",
		...Array(6).fill("mail.held.release"),
	]);
	expect(JSON.stringify(audit)).not.toContain("@");
}, 30000);

it("checks rights, recipients and the conversation again after a release", async () => {
	const queue: Queue = async () => {};
	const release = async () =>
		changeHeld(
			db,
			admin,
			{ action: "release", ids: (await waiting()).map((row) => row.id) },
			queue,
		);
	const sent = await write([outside]);
	await release();
	const revoked = and(
		eq(s.accessGrants.userId, admin.userId),
		eq(s.accessGrants.action, "mailbox.send"),
	);
	await db.update(s.accessGrants).set({ revokedAt: new Date() }).where(revoked);
	await processDelivery(db, sent.attempt, signal, throughServer, files);
	expect(await messageState(sent.id)).toBe("held");
	await db.update(s.accessGrants).set({ revokedAt: null }).where(revoked);

	// Taken back by its sender: nothing is left to release.
	const taken = await write([outside]);
	await expect(review(db, admin, taken.id, "sent")).rejects.toThrow();
	await review(db, admin, taken.id, "retry");
	expect(await messageState(taken.id)).toBe("draft");
	expect(await waiting()).toEqual([]);

	// A release names its recipients. Another list of them is another message.
	const { admit } = await import("./gate.server");
	const item = { kind: "mailbox" as const, ref: uid(), database: db };
	expect(await admit([outside], "Subject", item)).toBe(false);
	await db
		.update(s.heldMail)
		.set({ state: "released" })
		.where(eq(s.heldMail.ref, item.ref));
	expect(await admit([outside, mail("other")], "Subject", item)).toBe(false);
	expect(await admit([outside], "Subject", item)).toBe(true);
	expect(await admit([outside], "Subject", item)).toBe(false);
	expect(server.envelopes).toEqual([]);
});

it("keeps an invitation encrypted, sends it on release, and never offers a sign-in secret", async () => {
	const userId = uid();
	const invitee = mail("invitee");
	await shared
		.insert(s.user)
		.values({ id: userId, name: "Invitee", email: invitee });
	const administrator = person();
	try {
		await shared.insert(s.user).values({
			id: administrator.userId,
			name: "Administrator",
			email: mail("administrator"),
			emailVerified: true,
			twoFactorEnabled: true,
		});
		await shared.insert(s.session).values({
			id: administrator.sessionId,
			userId: administrator.userId,
			token: uid(),
			expiresAt: new Date(Date.now() + 600000),
			factorVerified: true,
		});
		await shared.insert(s.accessGrants).values([
			{
				role: "administrator",
				action: "access.manage",
				userId: administrator.userId,
			},
			{ role: "accountant", action: "accounting.view", userId },
		]);
		const invitation = {
			to: invitee,
			subject: "Invitation",
			text: "Private words",
		};
		await expect(deliverMail(invitation)).rejects.toBeInstanceOf(MailHeld);
		await expect(deliverMail(invitation)).rejects.toBeInstanceOf(MailHeld);
		await expect(
			deliverMail(codeMail(invitee, secret, "sign-in")),
		).rejects.toBeInstanceOf(MailHeld);
		const rows = await waiting();
		expect(rows).toHaveLength(2);
		expect(
			rows.find((row) => row.kind === "account.invitation")?.attempts,
		).toBe(2);
		expect(JSON.stringify(rows)).not.toContain("Private words");
		const jobs: unknown[] = [];
		const queue: Queue = async (_, job, payload) => jobs.push([job, payload]);
		const ids = rows.map((row) => row.id);
		expect(
			await changeHeld(
				shared,
				administrator,
				{ action: "release", ids },
				queue,
			),
		).toEqual({ done: 1, left: 1 });
		const [[job, payload]] = jobs as [[string, { sealed: string }]];
		expect(job).toBe("account.email");
		expect(await openMail(payload.sealed)).toEqual({ accepted: true });
		expect(server.envelopes).toEqual([[invitee]]);
		// The queue repeats nothing and the sealed text is gone.
		expect(await openMail(payload.sealed)).toEqual({ held: true });
		const after = await heldRows();
		expect(
			after.find(
				(row) =>
					row.id === rows.find((r) => r.kind === "account.invitation")?.id,
			)?.sealed,
		).toBeNull();

		// An invitation that was withdrawn in the meantime stays unsent.
		await shared
			.update(s.accessGrants)
			.set({ revokedAt: new Date() })
			.where(eq(s.accessGrants.userId, userId));
		const again = (await waiting()).filter(
			(row) => row.kind === "account.invitation",
		);
		expect(
			await changeHeld(
				shared,
				administrator,
				{ action: "release", ids: again.map((row) => row.id) },
				queue,
			),
		).toEqual({ done: 0, left: 1 });
	} finally {
		const users = [userId, administrator.userId];
		await shared
			.delete(s.heldMail)
			.where(inArray(s.heldMail.resolvedBy, users));
		await shared
			.delete(s.accessGrants)
			.where(inArray(s.accessGrants.userId, users));
		await shared.delete(s.user).where(inArray(s.user.id, users));
	}
});

it("lets only an administrator change the restriction, and asks before turning it off", async () => {
	const settings = await readLimits(db, admin);
	if (!settings) throw new Error("Missing settings");
	const values = {
		revision: settings.revision,
		limited: true,
		addresses: [allowed.toUpperCase(), allowed],
		domains: ["Board.test"],
		officeHolders: true,
	};
	for (const actor of [treasurer, owner]) {
		expect(await readLimits(db, actor)).toBeNull();
		expect((await saveLimits(db, actor, values)).ok).toBe(false);
	}
	// Offices see the banner. A person with only a home learns nothing.
	expect(await limitStatus(db, treasurer)).toEqual({
		limited: true,
		manage: false,
		ask: null,
	});
	expect(await limitStatus(db, owner)).toEqual({
		limited: false,
		manage: false,
		ask: null,
	});
	// An administrator confirms the state once, and only as it stands.
	const asked = (await limitStatus(db, admin)).ask;
	expect(asked).toBe(settings.revision);
	expect(await confirmLimits(db, treasurer, settings.revision)).toBe(false);
	expect(await confirmLimits(db, admin, settings.revision + 1)).toBe(false);
	expect(await confirmLimits(db, admin, settings.revision)).toBe(true);
	expect(await confirmLimits(db, admin, settings.revision)).toBe(false);
	expect(await limitStatus(db, admin)).toMatchObject({
		limited: true,
		ask: null,
	});

	expect((await saveLimits(db, admin, { ...values, domains: ["*"] })).ok).toBe(
		false,
	);
	expect((await saveLimits(db, admin, values)).ok).toBe(true);
	expect((await saveLimits(db, admin, values)).ok).toBe(false);
	const saved = await readLimits(db, admin);
	expect(saved).toMatchObject({
		addresses: [allowed],
		domains: ["board.test"],
		limited: true,
	});

	await write([outside]);
	expect((await readLimits(db, admin))?.held).toBe(1);
	const off = { ...values, revision: values.revision + 1, limited: false };
	expect((await saveLimits(db, admin, off)).ok).toBe(false);
	expect(
		(await saveLimits(db, admin, { ...off, confirmation: "yes" })).ok,
	).toBe(false);
	expect(
		(await saveLimits(db, admin, { ...off, confirmation: "Send to everyone" }))
			.ok,
	).toBe(true);
	// Going live sends nothing that was held.
	expect(server.envelopes).toEqual([]);
	expect(await waiting()).toHaveLength(1);
	const audit = await db
		.select()
		.from(s.auditEvents)
		.where(eq(s.auditEvents.action, "mail.limits.update"));
	expect(audit).toHaveLength(2);
	expect(JSON.stringify(audit)).not.toContain("@");
});

it("sends nothing when the restriction cannot be read", async () => {
	await pool.query("ALTER TABLE mail_restriction RENAME TO unavailable");
	try {
		const { id } = await write([allowed]);
		expect(await messageState(id)).toBe("failed");
		await expect(
			getApplicationEmail().sendEmail(
				{ to: [{ address: allowed }], subject: "Subject", text: "Text" },
				{ kind: "form.receipt", ref: uid(), database: db },
			),
		).rejects.toThrow();
		expect(server.envelopes).toEqual([]);
	} finally {
		await pool.query("ALTER TABLE unavailable RENAME TO mail_restriction");
	}
});
