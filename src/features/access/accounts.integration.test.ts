import { randomUUID } from "node:crypto";
import { and, eq, inArray, or, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { db } from "#/db";
import * as s from "#/db/schema";
import { createJobsBoss } from "#/integrations/jobs/boss.server";
import { stopJobsClient } from "#/integrations/jobs/client.server";
import { auth, handleAuth, verifiedSession } from "#/lib/auth";
import { closeApplicationEmail } from "#/lib/email.server";
import { savePassword } from "../account/account.server";
import { confirmAddress } from "../account/address.server";
import { type AccountMail, openMail } from "../account/mail.server";
import { confirmFirst } from "../account/step-up";
import { heldAmong } from "../outbound/limits.server";
import { readSettings } from "../personal/personal.server";
import { rules } from "../protection/model";
import { stillClock } from "../protection/testing";
import { type Actor, requireActor } from "./access.server";
import {
	type AccountChange,
	changeAccount,
	listAccounts,
} from "./accounts.server";
import { createRegister } from "./register.server";
import { SharedAddress } from "./shared.server";

const base = new URL(auth.options.baseURL).origin;
const made: string[] = [];
const { pace, waits } = stillClock();
const reason = "The address belongs to a shared mailbox.";

function browser() {
	const jar = new Map<string, string>();
	const headers = () =>
		new Headers({
			"content-type": "application/json",
			origin: base,
			cookie: [...jar].map(([name, value]) => `${name}=${value}`).join("; "),
		});
	return {
		headers,
		async post(path: string, body: object) {
			const response = await handleAuth(
				new Request(`${base}/api/auth/${path}`, {
					method: "POST",
					headers: headers(),
					body: JSON.stringify(body),
				}),
				undefined,
				pace,
			);
			for (const cookie of response.headers.getSetCookie()) {
				const [name, value] = cookie.split(";")[0].split("=");
				if (value) jar.set(name, value);
				else jar.delete(name);
			}
			return response;
		},
		verified: async () => !!(await verifiedSession(headers())),
	};
}
let started: string;
/** What was queued for an address since this file began. */
async function mailFor(address: string) {
	const { rows } = await db.execute<{ sealed: string }>(
		sql`select data->>'sealed' sealed from pgboss.job where name='account.email' and created_on>=${started}::timestamptz order by created_on`,
	);
	const found: AccountMail[] = [];
	for (const { sealed } of rows)
		await openMail(sealed, async (mail) => {
			if (mail.to === address) found.push(mail);
		});
	return found;
}
const lastMail = async (address: string) => {
	const text = (await mailFor(address)).at(-1)?.text ?? "";
	const link = text.match(/https?:\S+/)?.[0];
	return {
		text,
		code: text.match(/\b\d{6}\b/)?.[0] ?? "",
		fragment: new URLSearchParams(link ? new URL(link).hash.slice(1) : ""),
	};
};
const fresh = () => `${randomUUID()}@example.test`;
async function person() {
	const id = randomUUID(),
		email = `${id}@example.test`;
	made.push(id);
	await db.insert(s.user).values({ id, email, name: "Fixture" });
	return { id, email };
}
async function administrator() {
	const { id } = await person();
	const actor: Actor = { userId: id, sessionId: randomUUID() };
	await db
		.update(s.user)
		.set({ emailVerified: true, twoFactorEnabled: true })
		.where(eq(s.user.id, id));
	await db.insert(s.session).values({
		id: actor.sessionId,
		userId: id,
		token: randomUUID(),
		expiresAt: new Date(Date.now() + 3600_000),
		factorVerified: true,
		verifiedAt: new Date(),
	});
	await db
		.insert(s.accessGrants)
		.values({ userId: id, role: "administrator", action: "access.manage" });
	return actor;
}
/** An Administrator, made one by this superuser. */
async function helperOf(admin: Actor) {
	const helper = await administrator();
	await db
		.delete(s.accessGrants)
		.where(eq(s.accessGrants.userId, helper.userId));
	await db
		.update(s.user)
		.set({ name: "Hal Helper" })
		.where(eq(s.user.id, helper.userId));
	await createRegister(db).apply(admin, {
		kind: "level",
		userId: helper.userId,
		administrator: true,
	});
	return helper;
}
const change = (actor: Actor, input: AccountChange) =>
	changeAccount(db, actor, input);
const close = (actor: Actor, userId: string) =>
	change(actor, { action: "close", userId, reason });
const open = (actor: Actor, userId: string) =>
	change(actor, { action: "reopen", userId, reason });
const move = (actor: Actor, userId: string, email: string) =>
	change(actor, { action: "address", userId, email, reason });
async function byCode(email: string, client = browser()) {
	await client.post("email-otp/send-verification-otp", {
		email,
		type: "sign-in",
	});
	const { code } = await lastMail(email);
	expect(
		(await client.post("sign-in/email-otp", { email, otp: code })).status,
	).toBe(200);
	return client;
}
const stored = async (id: string) =>
	(await db.select().from(s.user).where(eq(s.user.id, id)))[0];
const recorded = (action: string, id: string) =>
	db
		.select()
		.from(s.auditEvents)
		.where(
			and(eq(s.auditEvents.action, action), eq(s.auditEvents.subjectId, id)),
		);

describe("account administration", () => {
	let admin: Actor;
	beforeAll(async () => {
		// Nothing here is delivered, but a message needs a configured sender.
		vi.stubEnv("SMTP_HOST", "127.0.0.1");
		vi.stubEnv("SMTP_PORT", "1");
		vi.stubEnv("SMTP_SECURITY", "opportunistic");
		vi.stubEnv("EMAIL_FROM_ADDRESS", "office@example.test");
		const boss = createJobsBoss("migration");
		await boss.start();
		await boss.stop({ graceful: true });
		// Opening every message that other files left behind takes time.
		const { rows } = await db.execute<{ now: string }>(
			sql`select clock_timestamp()::text now`,
		);
		started = rows[0].now;
		admin = await administrator();
	});
	afterAll(async () => {
		vi.unstubAllEnvs();
		closeApplicationEmail();
		const { addressChanges: c, accessGrants: g, officeTerms: t } = s;
		await db.delete(s.accountAttempts);
		await db
			.delete(c)
			.where(or(inArray(c.userId, made), inArray(c.requestedBy, made)));
		await db.delete(s.delegations).where(inArray(s.delegations.userId, made));
		const held = await db
			.delete(t)
			.where(inArray(t.userId, made))
			.returning({ id: t.officeId });
		await db.delete(s.offices).where(
			inArray(
				s.offices.id,
				held.map((term) => term.id),
			),
		);
		await db.delete(g).where(inArray(g.userId, made));
		await db.delete(s.user).where(inArray(s.user.id, made));
		await stopJobsClient();
	});

	it("closes every way to sign in at once and answers like an unknown address", async () => {
		const { id, email } = await person();
		const client = await byCode(email);
		const password = randomUUID();
		await savePassword(await requireActor(client.headers()), password);
		// Under way when the account closes: a code, a link and a new password.
		const waiting = browser();
		await waiting.post("email-otp/send-verification-otp", {
			email,
			type: "sign-in",
		});
		const { code } = await lastMail(email);
		await waiting.post("sign-in/magic-link", { email, callbackURL: "/app" });
		const link = (await lastMail(email)).fragment.get("link") ?? "";
		await waiting.post("request-password-reset", { email });
		const reset = (await lastMail(email)).fragment.get("reset") ?? "";
		expect([code.length, link.length > 20, reset.length > 20]).toEqual([
			6,
			true,
			true,
		]);
		await move(admin, id, fresh());

		expect(await client.verified()).toBe(true);
		await close(admin, id);
		expect(await client.verified()).toBe(false);
		await expect(requireActor(client.headers())).rejects.toThrow();
		expect(await stored(id)).toMatchObject({
			closedAddress: email,
			closedReason: reason,
			email: `closed-${id}@closed.invalid`,
		});
		expect((await lastMail(email)).text).toContain("closed your account");
		const [pending] = await db
			.select()
			.from(s.addressChanges)
			.where(eq(s.addressChanges.userId, id));
		expect(pending.cancelledAt).not.toBeNull();

		const sent = (await mailFor(email)).length;
		const answers = async (address: string) => {
			await db.delete(s.accountAttempts);
			const list = [];
			for (const [path, body] of [
				["sign-in/email", { email: address, password }],
				["sign-in/email-otp", { email: address, otp: code }],
				["sign-in/magic-link", { email: address, callbackURL: "/app" }],
				[
					"email-otp/send-verification-otp",
					{ email: address, type: "sign-in" },
				],
				["request-password-reset", { email: address }],
				["reset-password", { token: reset, newPassword: password }],
				["magic-link/verify", { token: link }],
			] as const) {
				waits.length = 0;
				const response = await browser().post(path, body);
				list.push({
					path,
					status: response.status,
					body: await response.text(),
					cookies: response.headers.getSetCookie().length,
					// How long the answer waited, which hides the work behind it.
					held: [...waits],
				});
			}
			return list;
		};
		const closed = await answers(email);
		expect(closed).toEqual(await answers(fresh()));
		for (const refused of [0, 1, 5, 6])
			expect(closed[refused].status).toBeGreaterThan(399);
		// Opening a link asks for no address, so it has nothing to hide.
		expect(closed.map(({ held }) => held)).toEqual([
			...Array.from({ length: 6 }, () => [250]),
			[],
		]);
		expect(await mailFor(email)).toHaveLength(sent);
		expect(
			await db.select().from(s.session).where(eq(s.session.userId, id)),
		).toEqual([]);

		// A provider sign-in finds the account by its own ID and not by address.
		const { internalAdapter } = await auth.$context;
		await internalAdapter.createSession(id).catch(() => null);
		expect(
			await db.select().from(s.session).where(eq(s.session.userId, id)),
		).toEqual([]);
		const callback = async (error: string) =>
			(
				await handleAuth(
					new Request(`${base}/api/auth/callback/google?code=x&state=y`),
					async () =>
						new Response(null, {
							status: 302,
							headers: {
								location: `${base}/sign-in?error=${error}&error_description=${error}`,
							},
						}),
				)
			).headers.get("location");
		expect(await callback("unable_to_create_session")).toBe(
			await callback("signup_disabled"),
		);

		const [event] = await recorded("account.close", id);
		expect(event).toMatchObject({
			actorId: admin.userId,
			metadata: { reason, sessions: 1 },
		});
		expect(JSON.stringify(event)).not.toContain(email);

		await open(admin, id);
		expect(await stored(id)).toMatchObject({ email, closedAt: null });
		expect(
			(await browser().post("sign-in/email", { email, password })).status,
		).toBe(200);
		expect(await recorded("account.reopen", id)).toHaveLength(1);
	});

	it("refuses to close what still holds authority, oneself, or without the right to", async () => {
		const target = await person();
		const [office] = await db
			.insert(s.offices)
			.values({ title: `Treasurer ${target.id}`, kind: "officer" })
			.returning();
		const later = new Date(Date.now() + 86400_000);
		const [term] = await db
			.insert(s.officeTerms)
			.values({
				officeId: office.id,
				userId: target.id,
				startsAt: new Date(Date.now() - 1000),
				endsAt: new Date("2100-01-01T12:00:00Z"),
			})
			.returning();
		const [grant] = await db
			.insert(s.accessGrants)
			.values({
				userId: target.id,
				role: "administrator",
				action: "access.manage",
				startsAt: later,
			})
			.returning();
		await expect(close(admin, target.id)).rejects.toThrow(
			`End or reassign these first: ${office.title} until Jan 1, 2100; Superuser. `,
		);
		const end = { revokedAt: new Date() };
		await db
			.update(s.accessGrants)
			.set(end)
			.where(eq(s.accessGrants.id, grant.id));
		await expect(close(admin, target.id)).rejects.toThrow(office.title);
		expect((await stored(target.id)).closedAt).toBeNull();

		// The last administrator is always the one who would have to do it.
		await expect(close(admin, admin.userId)).rejects.toThrow("your own");
		await expect(move(admin, admin.userId, fresh())).rejects.toThrow(
			"Account security",
		);
		const second = await administrator();
		await expect(close(second, admin.userId)).rejects.toThrow("Superuser");

		await db
			.update(s.officeTerms)
			.set(end)
			.where(eq(s.officeTerms.id, term.id));
		const outsider: Actor = { userId: target.id, sessionId: randomUUID() };
		await db.insert(s.session).values({
			id: outsider.sessionId,
			userId: target.id,
			token: randomUUID(),
			expiresAt: later,
			factorVerified: true,
			verifiedAt: new Date(),
		});
		await db
			.update(s.user)
			.set({ emailVerified: true, twoFactorEnabled: true })
			.where(eq(s.user.id, target.id));
		const victim = await person();
		for (const input of [
			{ action: "close", userId: victim.id, reason },
			{ action: "address", userId: victim.id, email: fresh(), reason },
			{ action: "sign out", userId: admin.userId },
		] as const)
			await expect(change(outsider, input)).rejects.toThrow();
		expect(await listAccounts(db, outsider)).toBeNull();
		expect((await stored(victim.id)).closedAt).toBeNull();

		await db
			.update(s.session)
			.set({ verifiedAt: new Date(Date.now() - 3600_000) })
			.where(eq(s.session.id, second.sessionId));
		for (const input of [
			{ action: "close", userId: victim.id, reason },
			{ action: "address", userId: victim.id, email: fresh(), reason },
		] as const)
			await expect(change(second, input)).rejects.toThrow(confirmFirst);
		await expect(
			change(admin, { action: "close", userId: victim.id, reason: " no " }),
		).rejects.toThrow("reason");

		// The past term stays. A closed account takes nothing new, whoever asks.
		await close(admin, target.id);
		expect(
			await db
				.select()
				.from(s.officeTerms)
				.where(eq(s.officeTerms.userId, target.id)),
		).toHaveLength(1);
		await expect(
			db
				.insert(s.accessGrants)
				.values({
					userId: target.id,
					role: "accountant",
					action: "accounting.view",
				})
				.execute(),
		).rejects.toThrow();
		await open(admin, target.id);
		const list = await listAccounts(db, admin);
		expect(list?.accounts.find((a) => a.id === target.id)?.holds).toEqual([]);
	});

	it("lets a grant and a close for one account wait for each other", async () => {
		const target = await person();
		const results = await Promise.allSettled([
			close(admin, target.id),
			db
				.insert(s.accessGrants)
				.values({
					userId: target.id,
					role: "accountant",
					action: "accounting.view",
				})
				.execute(),
		]);
		expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
		const held = await db
			.select()
			.from(s.accessGrants)
			.where(eq(s.accessGrants.userId, target.id));
		expect(held).toHaveLength((await stored(target.id)).closedAt ? 0 : 1);
	});

	it("moves an account only after the new address confirms it", async () => {
		const { id, email } = await person();
		const taken = await person();
		const client = await byCode(email);
		const next = fresh();
		await expect(move(admin, id, taken.email.toUpperCase())).rejects.toThrow(
			"Another account uses that address",
		);
		await move(admin, id, next);
		const first = (await lastMail(next)).fragment.get("address") ?? "";
		// A second request replaces the first.
		await move(admin, id, next);
		const token = (await lastMail(next)).fragment.get("address") ?? "";
		expect(token).not.toBe(first);
		expect(await stored(id)).toMatchObject({ email });
		expect(await client.verified()).toBe(true);
		const rows = await db
			.select()
			.from(s.addressChanges)
			.where(eq(s.addressChanges.userId, id));
		expect(JSON.stringify(rows)).not.toContain(token);
		for (const wrong of [first, randomUUID()])
			expect(await confirmAddress(wrong)).toBe(false);

		// The code sent to the old address must not outlive the change.
		const waiting = browser();
		await waiting.post("email-otp/send-verification-otp", {
			email,
			type: "sign-in",
		});
		const { code } = await lastMail(email);
		expect(await confirmAddress(token)).toBe(true);
		expect(await confirmAddress(token)).toBe(false);
		expect(await stored(id)).toMatchObject({
			email: next,
			emailVerified: true,
		});
		expect(await client.verified()).toBe(false);
		expect(
			(await waiting.post("sign-in/email-otp", { email, otp: code })).ok,
		).toBe(false);
		expect((await lastMail(email)).text).toContain(
			"An administrator of the association changed the email address",
		);
		expect(await (await byCode(next)).verified()).toBe(true);
		for (const action of ["request", "confirm"])
			expect(await recorded(`account.address.${action}`, id)).not.toEqual([]);
	});

	it("asks before an account gets a shared address", async () => {
		const register = createRegister(db);
		const [address, another] = [fresh(), fresh()];
		await db.insert(s.sharedAddresses).values(
			[address, another].map((each) => ({
				address: each,
				createdBy: admin.userId,
			})),
		);
		try {
			const { id } = await person();
			const request = { action: "address" as const, userId: id, reason };
			await expect(
				change(admin, { ...request, email: address.toUpperCase() }),
			).rejects.toThrow(SharedAddress);
			expect(await mailFor(address)).toEqual([]);
			await change(admin, { ...request, email: address, shared: "on" });
			expect(await mailFor(address)).toHaveLength(1);

			const invite = {
				kind: "invite" as const,
				name: "Lee Park",
				email: another,
				actions: ["accounting.view" as const],
				endsAt: "2099-01-01T00:00:00.000Z",
			};
			await expect(register.apply(admin, invite)).rejects.toThrow(
				"marked as a shared address",
			);
			const account = async () =>
				(await db.select().from(s.user).where(eq(s.user.email, another)))[0];
			expect(await account()).toBeUndefined();
			expect(await register.apply(admin, { ...invite, shared: "on" })).toBe(
				true,
			);
			const invited = (await account()).id;
			made.push(invited);
			const remind = { kind: "remind" as const, userId: invited };
			await expect(register.apply(admin, remind)).rejects.toThrow(
				SharedAddress,
			);
			expect(await mailFor(another)).toHaveLength(1);
			const list = await listAccounts(db, admin);
			expect(list?.accounts.find((a) => a.id === invited)?.warnings).toEqual([
				"Marked as a shared address in Settings",
			]);
		} finally {
			await db
				.delete(s.sharedAddresses)
				.where(inArray(s.sharedAddresses.address, [address, another]));
		}
	});

	it("checks a change of address again when it is confirmed", async () => {
		const tokenFor = async (actor: Actor, id: string) => {
			const email = fresh();
			await move(actor, id, email);
			return {
				email,
				token: (await lastMail(email)).fragment.get("address") ?? "",
			};
		};
		const refused = async (
			spoil: (id: string, email: string) => Promise<unknown>,
			actor = admin,
		) => {
			const { id, email } = await person();
			const wanted = await tokenFor(actor, id);
			await spoil(id, wanted.email);
			expect(await confirmAddress(wanted.token)).toBe(false);
			expect((await stored(id)).email).not.toBe(wanted.email);
			return { id, email };
		};
		await refused((id) =>
			change(admin, { action: "cancel address", userId: id }),
		);
		await refused((id) => close(admin, id));
		await refused((id) =>
			db
				.update(s.addressChanges)
				.set({ expiresAt: new Date(Date.now() - 1000) })
				.where(eq(s.addressChanges.userId, id)),
		);
		await refused(async (_, email) => {
			const other = randomUUID();
			made.push(other);
			await db.insert(s.user).values({ id: other, email, name: "Fixture" });
		});
		const former = await administrator();
		await refused(
			() =>
				db
					.update(s.accessGrants)
					.set({ revokedAt: new Date() })
					.where(eq(s.accessGrants.userId, former.userId)),
			former,
		);
	});

	it("lets an Administrator send a message to sign in with, and keeps the link from them", async () => {
		const helper = await helperOf(admin);
		const { id, email } = await person();
		await byCode(email);
		const send = (action: "link" | "reset" | "invite", userId = id) =>
			change(helper, { action, userId });
		for (const [action, key] of [
			["link", "link"],
			["reset", "reset"],
		] as const) {
			const sent = (await mailFor(email)).length;
			const everywhere = async () =>
				(
					await db.execute<{ n: number }>(
						sql`select count(*)::int n from pgboss.job where name='account.email' and created_on>=${started}::timestamptz`,
					)
				).rows[0].n;
			const all = await everywhere();
			// Nothing of the message comes back.
			expect(await send(action)).toBeUndefined();
			// One message, for the person. None for whoever asked.
			expect(await everywhere()).toBe(all + 1);
			expect(await mailFor(email)).toHaveLength(sent + 1);
			const { text, fragment } = await lastMail(email);
			expect(text).toContain("an administrator of the association sent it");
			const secret = fragment.get(key) ?? "";
			expect(secret.length).toBeGreaterThan(20);
			const [event, ...more] = await recorded(`account.help.${action}`, id);
			expect(more).toEqual([]);
			expect(event).toMatchObject({
				actorId: helper.userId,
				metadata: { as: "administrator" },
			});
			const seen = JSON.stringify([
				event,
				await listAccounts(db, helper),
				await readSettings(db, helper, { userId: id }),
			]);
			expect(seen).not.toContain(secret);
			expect(seen).toContain("Hal Helper");
			if (key === "link") {
				const client = browser();
				expect(
					(await client.post("magic-link/verify", { token: secret })).status,
				).toBeLessThan(400);
				expect(await client.verified()).toBe(true);
			} else {
				const password = randomUUID();
				await browser().post("reset-password", {
					token: secret,
					newPassword: password,
				});
				expect(
					(await browser().post("sign-in/email", { email, password })).status,
				).toBe(200);
			}
		}
		await expect(send("invite")).rejects.toThrow("already signed in");

		// Somebody who never signed in gets the invitation instead.
		const [guest] = [await person()];
		await db.insert(s.accessGrants).values({
			userId: guest.id,
			role: "accountant",
			action: "accounting.view",
		});
		for (const action of ["link", "reset"] as const)
			await expect(send(action, guest.id)).rejects.toThrow("never signed in");
		expect(await mailFor(guest.email)).toEqual([]);
		await send("invite", guest.id);
		expect((await lastMail(guest.email)).text).toContain("invited to sign in");
		expect(await recorded("account.help.invite", guest.id)).toHaveLength(1);

		// As many as the person could ask for, and no more.
		await db.delete(s.accountAttempts);
		let accepted = 0;
		for (let n = 0; n < 12; n++)
			await send("link").then(
				() => accepted++,
				(error) => expect(String(error)).toMatch(/Too many requests/),
			);
		expect(accepted).toBe(rules.inbox.start);
		expect(await recorded("account.help.link", id)).toHaveLength(1 + accepted);
		await db.delete(s.accountAttempts);
	});

	it("sends nothing to sign in with to a mailbox that the helper can read", async () => {
		const helper = await helperOf(admin);
		const { id, email } = await person();
		await db
			.update(s.user)
			.set({ emailVerified: true })
			.where(eq(s.user.id, id));
		const box = randomUUID();
		await db.insert(s.mailboxes).values({
			id: box,
			kind: "shared",
			title: `Office ${id}`,
			address: fresh(),
			aliases: [email.toUpperCase()],
			actorId: admin.userId,
		});
		try {
			for (const action of ["link", "reset"] as const)
				await expect(change(helper, { action, userId: id })).rejects.toThrow(
					"shared mailbox",
				);
			expect(await mailFor(email)).toEqual([]);
			expect(await recorded("account.help.link", id)).toEqual([]);
			await change(admin, { action: "link", userId: id });
			expect(await mailFor(email)).toHaveLength(1);
		} finally {
			await db.delete(s.mailboxes).where(eq(s.mailboxes.id, box));
		}
	});

	it("holds the message while mail is limited, like every other", async () => {
		const helper = await helperOf(admin);
		const { id, email } = await person();
		await db
			.update(s.user)
			.set({ emailVerified: true })
			.where(eq(s.user.id, id));
		const [before] = await db.select().from(s.mailRestriction);
		await db
			.update(s.mailRestriction)
			.set({ limited: true, addresses: [], domains: [], officeHolders: false });
		try {
			// What the screen asks before it offers to send.
			expect(await heldAmong(db, helper, [email])).toEqual([email]);
			await change(helper, { action: "reset", userId: id });
			const { rows } = await db.execute<{ sealed: string }>(
				sql`select data->>'sealed' sealed from pgboss.job where name='account.email' and created_on>=${started}::timestamptz order by created_on desc limit 1`,
			);
			expect(await openMail(rows[0].sealed)).toEqual({ held: true });
			const held = await db
				.select()
				.from(s.heldMail)
				.where(sql`${email}=any(${s.heldMail.recipients})`);
			expect(held).toHaveLength(1);
			expect(JSON.stringify(held)).not.toContain("reset=");
		} finally {
			await db
				.delete(s.heldMail)
				.where(sql`${email}=any(${s.heldMail.recipients})`);
			await db.update(s.mailRestriction).set(before);
		}
	});

	it("moves an account for an Administrator, unless it gained a level since", async () => {
		const helper = await helperOf(admin);
		const ask = async () => {
			const { id, email } = await person();
			const next = fresh();
			await move(helper, id, next);
			const { text, fragment } = await lastMail(next);
			expect(text).toContain("administrator");
			return { id, email, next, token: fragment.get("address") ?? "" };
		};
		const moved = await ask();
		expect(await confirmAddress(moved.token)).toBe(true);
		expect((await stored(moved.id)).email).toBe(moved.next);
		expect((await lastMail(moved.email)).text).toContain(
			"changed the email address",
		);
		for (const role of [
			{ role: "administrator", action: "access.manage" },
			{ role: "administrator", action: "accounts.view" },
			// An office or a right, and no authenticator to protect it yet.
			{ role: "accountant", action: "accounting.view" },
		]) {
			const { id, email, token } = await ask();
			await db.insert(s.accessGrants).values({ userId: id, ...role });
			expect(await confirmAddress(token), role.action).toBe(false);
			expect((await stored(id)).email).toBe(email);
		}
		// Ended since.
		const late = await ask();
		await db
			.update(s.accessGrants)
			.set({ revokedAt: new Date() })
			.where(eq(s.accessGrants.userId, helper.userId));
		expect(await confirmAddress(late.token)).toBe(false);
	});

	it("does not reopen an account whose address somebody else uses now", async () => {
		const { id, email } = await person();
		await close(admin, id);
		const other = randomUUID();
		made.push(other);
		await db.insert(s.user).values({ id: other, email, name: "Fixture" });
		await expect(open(admin, id)).rejects.toThrow("Another account uses");
		expect((await stored(id)).closedAt).not.toBeNull();
	});

	it("lists accounts with what needs a look, and ends sessions", async () => {
		const { id, email } = await person();
		const client = await byCode(email);
		const box = randomUUID();
		await db.insert(s.mailboxes).values({
			id: box,
			kind: "shared",
			title: `Office ${id}`,
			address: fresh(),
			aliases: [email],
			actorId: admin.userId,
		});
		const roster = [1, 2].map(() => ({
			id: randomUUID(),
			name: `Resident ${randomUUID()}`,
			kind: "individual" as const,
			email: email.toUpperCase(),
			createdBy: admin.userId,
		}));
		await db.insert(s.people).values(roster);
		try {
			const row = async () =>
				(await listAccounts(db, admin))?.accounts.find((a) => a.id === id);
			const found = await row();
			expect(found).toMatchObject({
				address: email,
				self: false,
				verified: true,
				sessions: 1,
				methods: [],
				people: [],
				holds: [],
				closedAt: null,
				pending: null,
			});
			expect(found?.lastSignInAt).toBeInstanceOf(Date);
			expect(found?.namesakes).toHaveLength(2);
			expect(found?.warnings).toEqual([
				`Also the shared mailbox Office ${id}`,
				expect.stringContaining("Given for a home"),
			]);
			await change(admin, { action: "sign out", userId: id });
			expect(await client.verified()).toBe(false);
			expect(await row()).toMatchObject({ sessions: 0 });
			expect(await recorded("account.sessions.revoke", id)).toHaveLength(1);
		} finally {
			await db.delete(s.mailboxes).where(eq(s.mailboxes.id, box));
			await db.delete(s.people).where(
				inArray(
					s.people.id,
					roster.map((p) => p.id),
				),
			);
		}
	});
});
