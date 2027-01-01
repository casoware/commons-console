import { randomUUID as uid } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import pg from "pg";
import { afterAll, beforeAll, expect, it } from "vitest";
import * as s from "#/db/schema";
import { env } from "#/env";
import {
	type EmailMessage,
	emailError,
} from "#/integrations/email/email.server";
import {
	changeCollections,
	follow,
	readCollections,
} from "../payments/collections.server";
import { plusDays, type Rule } from "../payments/model";
import type { Tx } from "./context.server";
import { deliver, sendInvoices, sendQueued } from "./delivery.server";
import {
	createDraft,
	discardDraft,
	editDraft,
	issueInvoice,
	issueRun,
	preview,
	saveRun,
} from "./invoices.server";
import type { Draft, Run } from "./model";
import { originals } from "./paper.server";
import { allocateReceipt } from "./settlement.server";

const name = `billing_${uid().replaceAll("-", "")}`;
const admin = new pg.Pool({ connectionString: env.DATABASE_URL });
const url = new URL(env.DATABASE_URL);
url.pathname = `/${name}`;
const pool = new pg.Pool({ connectionString: url.href });
const db = drizzle({ client: pool, schema: s });
const actor = { userId: uid(), sessionId: uid() };
const reader = { userId: uid(), sessionId: uid() };
const fundId = uid();
const accountId = uid();
let day = "";

const write = <T>(work: (tx: Tx) => Promise<T>) => db.transaction(work);

async function home(
	lotId: string,
	contact: { email: boolean; postal?: boolean } | null = { email: true },
) {
	const id = uid();
	await db.insert(s.properties).values({
		id,
		createdBy: actor.userId,
		lotId,
		streetAddress: `${lotId} Maple Hollow`,
		status: "active",
	});
	const person = contact ? await recipient(id, lotId, contact) : null;
	return { id, person };
}
async function recipient(
	propertyId: string,
	label: string,
	contact: { email: boolean; postal?: boolean },
) {
	const personId = uid(),
		relationshipId = uid(),
		createdBy = actor.userId;
	await db.insert(s.people).values({
		id: personId,
		createdBy,
		name: `Owner ${label}`,
		kind: "individual",
		email: contact.email ? `${personId}@example.test` : null,
		mailingAddress: `${label} Maple Hollow`,
	});
	await db.insert(s.contactChoices).values({
		personId,
		createdBy,
		revision: 1,
		emailNotice: contact.email,
		postal: contact.postal ?? false,
		shareName: false,
		shareEmail: false,
		sharePhone: false,
		shareAddress: false,
	});
	await db.insert(s.propertyRelationships).values({
		id: relationshipId,
		createdBy,
		propertyId,
		personId,
		role: "owner",
		residence: "unknown",
		startsOn: "2020-01-01",
	});
	await db
		.insert(s.deliveryContacts)
		.values({ relationshipId, propertyId, primary: true, createdBy });
	return personId;
}
function draftFor(
	at: { id: string; person: string | null },
	values: Partial<Draft> = {},
): Draft {
	return {
		payerId: at.person ?? "",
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
		...values,
	};
}
async function issued(at: Parameters<typeof draftFor>[0], values = {}) {
	const id = uid();
	await write(async (tx) => {
		await createDraft(tx, actor, id, draftFor(at, values));
		await issueInvoice(tx, actor, id);
	});
	return id;
}
const pay = (
	at: { id: string; person: string | null },
	id: string,
	n: number,
) =>
	write((tx) =>
		allocateReceipt(tx, actor, {
			kind: "check",
			id: uid(),
			payerId: at.person ?? "",
			propertyId: at.id,
			invoiceIds: [id],
			fundId,
			amount: n,
			receivedOn: day,
			reference: uid().slice(0, 8),
		}),
	);
const rule = (values: Partial<Rule> = {}) =>
	changeCollections(
		actor,
		{
			action: "rule",
			scope: "association",
			reason: "Adopted",
			rule: {
				authority: "Adopted resolution",
				dueDays: 4,
				grace: 0,
				flat: 500,
				bps: null,
				base: "outstanding",
				repeatDays: null,
				cap: 5000,
				accountId,
				reminder: 1,
				escalate: null,
				...values,
			},
		},
		db,
	);
const collected = async (id: string) => {
	const row = (await readCollections(actor, db)).list.find((r) => r.id === id);
	if (!row) throw new Error("missing");
	return row;
};
const deliveries = (id: string) =>
	db
		.select()
		.from(s.billingDeliveries)
		.where(eq(s.billingDeliveries.invoiceId, id));

beforeAll(async () => {
	await admin.query(`CREATE DATABASE "${name}"`);
	await migrate(db, { migrationsFolder: "drizzle" });
	for (const { userId, sessionId } of [actor, reader]) {
		await db.insert(s.user).values({
			id: userId,
			name: "Treasurer",
			email: `${userId}@example.test`,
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
		administratorId: actor.userId,
		displayName: "Maple Hollow Homeowners Association",
		remittanceAddress: "1 Maple Hollow",
	});
	const grant = (userId: string, actions: string[]) =>
		db.insert(s.accessGrants).values(
			actions.map((action) => ({
				role: "administrator",
				userId,
				action: `accounting.${action}`,
			})),
		);
	await grant(actor.userId, ["view", "post", "correct", "approve", "send"]);
	await grant(reader.userId, ["view"]);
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
		actorId: actor.userId,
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
}, 60000);
afterAll(async () => {
	const files = await db
		.select({ key: s.invoices.pdfKey })
		.from(s.invoices)
		.catch(() => []);
	for (const { key } of files) if (key) await originals.deleteObject(key);
	await pool.end();
	await admin.query(`DROP DATABASE IF EXISTS "${name}"`);
	await admin.end();
});

it("states the open balance in a reminder and never logs a failed send as sent", async () => {
	const at = await home("R1");
	const id = await issued(at);
	await rule();
	await pay(at, id, 7000);
	const sent: EmailMessage[] = [];
	const remind = (
		outcome: () => Promise<{ outcome: string }>,
		automatic = false,
	) =>
		follow(
			actor,
			id,
			"email",
			undefined,
			automatic,
			(who, input, options) =>
				deliver(who, input, {
					...options,
					send: (message) => {
						sent.push(message);
						return outcome();
					},
				}),
			db,
		);
	const accept = async () => ({ outcome: "accepted" });

	expect(
		await remind(async () => {
			throw emailError({ code: "ECONNREFUSED" });
		}),
	).toBe(false);
	expect((await deliveries(id)).map((r) => r.state)).toEqual(["rejected"]);
	expect((await collected(id)).log[0]).toMatchObject({
		kind: "reminder",
		delivery: "rejected",
	});

	expect(await remind(accept)).toBe(true);
	const text = sent[1].text ?? "";
	expect(text).toContain(`Balance as of ${day} · $30.00`);
	expect(text).toContain(`Past due · $30.00`);
	expect(text).toContain("payments and credits $70.00");
	expect(text).not.toContain("Total due");
	expect((await collected(id)).log[0].delivery).toBe("accepted");
	// An accepted reminder starts the interval.
	expect(await remind(accept, true)).toBe(false);

	// Contact permission is gone: nothing is sent, so nothing is logged.
	const before = (await collected(id)).log.length;
	await db
		.update(s.people)
		.set({ revision: 2 })
		.where(eq(s.people.id, at.person ?? ""));
	await expect(remind(accept)).rejects.toThrow("consent");
	expect((await collected(id)).log).toHaveLength(before);
	expect(sent).toHaveLength(2);
}, 30000);

it("repeats the current balance above a resent original invoice", async () => {
	const at = await home("R2");
	const id = await issued(at);
	const texts: string[] = [];
	const send = () =>
		deliver(
			actor,
			{
				id: uid(),
				target: "invoice",
				targetId: id,
				method: "email",
				reviewed: false,
			},
			{
				database: db,
				send: async (message) => {
					texts.push(message.text ?? "");
					return { outcome: "accepted" };
				},
			},
		);
	await send();
	await pay(at, id, 2500);
	await send();
	expect(texts[0]).not.toContain("Balance as of");
	expect(texts[1]).toContain(`Balance as of ${day} · $75.00`);
}, 30000);

it("ages and penalizes from the invoice due date, with grace added to it", async () => {
	const at = await home("C1");
	// Due two days ago. The policy's four days from issue would make it six.
	const id = await issued(at);
	const split = await issued(at, {
		dueDates: [plusDays(day, -5), plusDays(day, 20)],
	});
	const current = await issued(at, { dueDates: [day] });

	await rule({ grace: 0 });
	expect(await collected(id)).toMatchObject({
		age: 2,
		fee: 500,
		parts: [{ dueOn: plusDays(day, -2), bucket: "1–29" }],
	});
	expect((await collected(split)).parts.map((p) => p.age)).toEqual([5, -20]);
	expect(await collected(current)).toMatchObject({ age: 0, fee: 0 });
	const stale = (await collected(id)).preview;

	await rule({ grace: 2 });
	const graced = await collected(id);
	expect(graced).toMatchObject({ age: 2, fee: 0 });
	expect((await collected(split)).fee).toBe(500);
	for (const preview of [stale, graced.preview])
		await expect(
			changeCollections(actor, { action: "assess", id, preview }, db),
		).rejects.toThrow("Review the current balance");

	await rule({ grace: 1 });
	const late = await collected(id);
	expect(late.fee).toBe(500);
	await changeCollections(
		actor,
		{ action: "assess", id, preview: late.preview },
		db,
	);
	expect((await collected(id)).fee).toBe(0);
}, 30000);

const run = (values: Partial<Run> = {}): Run => ({
	kind: "annual",
	year: 2040,
	description: "Annual assessment",
	expected: 4,
	amount: 12000,
	issueDate: day,
	dueDates: [plusDays(day, 30)],
	fundId,
	accountId,
	delivery: "preference",
	reminders: "policy",
	exclusions: {},
	...values,
});
it("sends a run once, then bills only the home it missed", async () => {
	// Homes from other tests stay out of this roster.
	await db.update(s.properties).set({ status: "inactive" });
	const one = await home("S1");
	const two = await home("S2");
	const paper = await home("S3", { email: true, postal: true });
	const missed = await home("S4", null);
	const first = uid();
	const issue = async (id: string, settings: Run) => {
		await write((tx) => saveRun(tx, actor, id, settings));
		const plan = await write((tx) => preview(tx, actor, settings));
		await write((tx) => issueRun(tx, actor, id, plan.fingerprint));
		return plan;
	};
	await issue(first, run({ exclusions: { [missed.id]: "No owner on file" } }));
	const bills = () =>
		db.select().from(s.invoices).where(eq(s.invoices.annualYear, 2040));
	const ids = (await bills()).map((row) => row.id);
	expect(ids).toHaveLength(3);

	const queued: string[] = [];
	const queue = async (_tx: Tx, id: string) => queued.push(id);
	const sendAll = (who = actor) =>
		write((tx) =>
			sendInvoices(tx, who, { action: "send", ids, method: "email" }, queue),
		);
	await expect(sendAll(reader)).rejects.toThrow();
	// Two clicks at once still queue each invoice once.
	const replies = await Promise.all([sendAll(), sendAll()]);
	expect(replies.some((r) => r.startsWith("2 waiting to send"))).toBe(true);
	expect(queued).toHaveLength(2);

	const to: string[] = [];
	const accept = async (message: EmailMessage) => {
		to.push(message.to[0].address);
		return { outcome: "accepted" };
	};
	await sendQueued(
		queued[0],
		async () => {
			throw emailError({ responseCode: 451 });
		},
		db,
	);
	await Promise.all([1, 2].map(() => sendQueued(queued[1], accept, db)));
	await sendQueued(queued[0], accept, db);
	expect(to).toHaveLength(1);
	// Only the failed one goes out again.
	expect(await sendAll()).toContain("1 waiting to send");
	await sendQueued(queued[2], accept, db);
	expect(to.sort()).toEqual(
		[one, two].map((h) => `${h.person}@example.test`).sort(),
	);
	const mail = () =>
		write((tx) =>
			sendInvoices(
				tx,
				actor,
				{ action: "send", ids, method: "postal", sentOn: day },
				queue,
			),
		);
	expect(await mail()).toContain("1 recorded as mailed");
	expect(await mail()).toContain("0 recorded as mailed");
	expect(await sendAll()).toContain("0 waiting to send");
	expect(queued).toHaveLength(3);
	const log = await db
		.select()
		.from(s.billingDeliveries)
		.innerJoin(s.invoices, eq(s.invoices.id, s.billingDeliveries.invoiceId))
		.where(eq(s.invoices.runId, first));
	expect(log.map((row) => row.billing_delivery.state).sort()).toEqual([
		"accepted",
		"accepted",
		"recorded",
		"rejected",
	]);

	await recipient(missed.id, "S4", { email: true });
	const second = uid();
	const plan = await issue(second, run());
	expect(plan).toMatchObject({ count: 1, total: 12000 });
	expect(
		plan.rows
			.filter((row) => row.billed)
			.map((row) => row.propertyId)
			.sort(),
	).toEqual([one.id, two.id, paper.id].sort());
	const all = await bills();
	expect(all).toHaveLength(4);
	expect(all.filter((row) => row.runId === second)).toMatchObject([
		{ propertyId: missed.id },
	]);

	await expect(
		write((tx) =>
			createDraft(
				tx,
				actor,
				uid(),
				draftFor(one, {
					issueDate: day,
					dueDates: [plusDays(day, 30)],
				}),
				{ id: second, settings: run(), delivery: "email" },
			),
		),
	).rejects.toThrow("already been billed");
	const [copy] = all;
	const { number: _number, ...values } = copy;
	await expect(
		db.insert(s.invoices).values({
			...values,
			id: uid(),
			runId: null,
			entryId: null,
			issuedAt: null,
			pdfKey: null,
			pdfHash: null,
		}),
	).rejects.toMatchObject({ cause: { constraint: "annual_obligation" } });
}, 60000);

it("marks a queued email as not sent when the invoice can no longer go out", async () => {
	const at = await home("Q1");
	const id = await issued(at);
	const queued: string[] = [];
	await write((tx) =>
		sendInvoices(
			tx,
			actor,
			{ action: "send", ids: [id], method: "email" },
			async (_tx, key) => queued.push(key),
		),
	);
	const revoke = (revokedAt: Date | null) =>
		db
			.update(s.accessGrants)
			.set({ revokedAt })
			.where(
				and(
					eq(s.accessGrants.userId, actor.userId),
					eq(s.accessGrants.action, "accounting.send"),
				),
			);
	await revoke(new Date());
	let sends = 0;
	try {
		await sendQueued(
			queued[0],
			async () => {
				sends++;
				return { outcome: "accepted" };
			},
			db,
		);
	} finally {
		await revoke(null);
	}
	expect(sends).toBe(0);
	expect((await deliveries(id)).map((row) => row.state)).toEqual(["rejected"]);
}, 30000);

it("edits and discards drafts but never an issued invoice", async () => {
	const at = await home("D1");
	const other = await home("D2");
	const id = uid();
	const draft = await write((tx) => createDraft(tx, actor, id, draftFor(at)));
	const next = draftFor(other, {
		dueDates: [plusDays(day, 5), plusDays(day, 35)],
		terms: "Changed terms",
	});
	next.items = [{ ...next.items[0], unitCents: 2501 }];
	const edit = (revision: string, who = actor) =>
		write((tx) =>
			editDraft(tx, who, { action: "edit", id, revision, draft: next }),
		);
	await expect(edit(draft.fingerprint, reader)).rejects.toThrow();
	await edit(draft.fingerprint);
	const read = async () =>
		(await db.select().from(s.invoices).where(eq(s.invoices.id, id)))[0];
	const edited = await read();
	expect(edited).toMatchObject({
		number: draft.number,
		propertyId: other.id,
		payerId: other.person,
		totalCents: 2501,
		installments: [{ cents: 1251 }, { cents: 1250 }],
		snapshot: { terms: "Changed terms", recipient: { id: other.person } },
		entryId: null,
	});
	// A stale editor or issuer must look at the new version first.
	await expect(edit(draft.fingerprint)).rejects.toThrow("changed");
	await expect(
		write((tx) => issueInvoice(tx, actor, id, draft.fingerprint)),
	).rejects.toThrow("changed");

	await write((tx) => issueInvoice(tx, actor, id, edited.fingerprint));
	const final = await read();
	await expect(edit(final.fingerprint)).rejects.toThrow("issued");
	const discard = (key: string, revision: string, who = actor) =>
		write((tx) =>
			discardDraft(tx, who, { action: "discard", id: key, revision }),
		);
	await expect(discard(id, final.fingerprint)).rejects.toThrow("issued");
	expect(await read()).toEqual(final);

	const spare = await write((tx) =>
		createDraft(tx, actor, uid(), draftFor(at)),
	);
	await expect(discard(spare.id, spare.fingerprint, reader)).rejects.toThrow();
	await discard(spare.id, spare.fingerprint);
	expect(
		await db.select().from(s.invoices).where(eq(s.invoices.id, spare.id)),
	).toHaveLength(0);
	const { rows } = await pool.query(
		"select metadata->>'number' as number from audit_event where action='accounting.invoice.discard'",
	);
	expect(rows).toEqual([
		{ number: `INV-${String(spare.number).padStart(5, "0")}` },
	]);
}, 30000);
