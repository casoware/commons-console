import { randomUUID } from "node:crypto";
import { and, eq, inArray, like } from "drizzle-orm";
import { expect, it } from "vitest";
import * as s from "#/db/schema";
import { internalId } from "#/features/references/testing";
import type { NotificationInput } from "#/integrations/notifications/notifications.server";
import { createNotification } from "#/integrations/notifications/notifications.server";
import { type Actor, readActor } from "../access/access.server";
import { inviteAgain } from "../access/invite.server";
import type { Notify } from "../access/review.server";
import type { AccountMail, NamedMail } from "../account/mail.server";
import { associations } from "../migration/testing";
import { waiting } from "../overview/overview.server";
import { readSettings } from "../personal/personal.server";
import { decideRequests, readRequests } from "./approvals.server";
import { resident } from "./households.server";
import { requestDecision } from "./input";
import { ownRequest } from "./requests";
import { askApprovers, lockRequests, requestCounts } from "./requests.server";
import { sendInvitation, updateHousehold } from "./residents.server";

const association = associations();
type Kit = Parameters<Parameters<typeof association>[0]>[0];
type Told = NotificationInput & { email: boolean };

async function town({ db, a, operator }: Kit) {
	const told: Told[] = [];
	// Writes the notice, and remembers it instead of queueing the email.
	const tell: Notify = async (tx, input, channels) => {
		told.push({ ...input, email: channels.includes("email") });
		await createNotification(tx, input);
	};
	const take = () => told.splice(0);
	const board = ["properties.view", "properties.approve", "properties.correct"];
	const [office] = await db
		.insert(s.offices)
		.values({ title: "Board", kind: "committee" })
		.returning();
	await db.insert(s.accessGrants).values(
		board.map((action) => ({
			officeId: office.id,
			role: "committee",
			action,
		})),
	);
	async function director() {
		const who = await operator([]);
		await db.insert(s.officeTerms).values({
			officeId: office.id,
			userId: who.userId,
			startsAt: new Date(0),
		});
		return who;
	}
	/** As board member. Without this, the same person acts as homeowner. */
	async function acting(who: Actor) {
		await db
			.insert(s.sessionOffice)
			.values({ sessionId: who.sessionId })
			.onConflictDoNothing();
		return readActor(db, who);
	}
	const personal = (who: Actor) =>
		db
			.delete(s.sessionOffice)
			.where(eq(s.sessionOffice.sessionId, who.sessionId));
	let lots = 0;
	async function home(streetAddress: string) {
		const id = randomUUID();
		await db.insert(s.properties).values({
			id,
			lotId: `LOT-${++lots}`,
			streetAddress,
			status: "active",
			createdBy: a.userId,
		});
		return id;
	}
	async function person(who: Actor, name: string) {
		const id = randomUUID();
		await db.insert(s.people).values({
			id,
			name,
			kind: "individual",
			email: `${who.userId}@example.test`,
			createdBy: a.userId,
		});
		return id;
	}
	async function invite(
		who: Actor,
		personId: string,
		propertyId: string,
		role: "owner" | "tenant" = "owner",
	) {
		const relationshipId = randomUUID();
		await db.insert(s.propertyRelationships).values({
			id: relationshipId,
			propertyId,
			personId,
			role,
			residence: "unknown",
			startsOn: "2020-01-05",
			createdBy: a.userId,
		});
		const [row] = await db
			.insert(s.invitations)
			.values({
				relationshipId,
				userId: who.userId,
				email: `${who.userId}@example.test`,
				expiresOn: "2099-01-01",
				createdBy: a.userId,
			})
			.returning();
		return row.id;
	}
	const change = (who: Actor, input: unknown) =>
		updateHousehold(db, who, input, async () => {}, tell);
	const claim = (who: Actor, invitationId: string) =>
		change(who, { action: "claim", invitationId });
	const decide = (who: Actor, ids: string[], reason?: string) =>
		decideRequests(
			db,
			who,
			requestDecision.parse({
				requests: ids.map((id) => ({ kind: "home", id })),
				decision: reason ? "refuse" : "approve",
				reason,
			}),
			tell,
		);
	const rights = (who: Actor) =>
		db
			.select({ action: s.accessGrants.action })
			.from(s.accessGrants)
			.where(eq(s.accessGrants.userId, who.userId));
	return {
		acting,
		change,
		claim,
		decide,
		director,
		home,
		invite,
		person,
		personal,
		rights,
		take,
		tell,
		told,
	};
}

it("names the home from the claim to the decision, and grants nothing when refused", () =>
	association(async (kit) => {
		const { db, operator } = kit;
		const t = await town(kit);
		const ada = await t.acting(await t.director());
		const olive = await operator([]),
			other = await operator([]);
		const person = await t.person(olive, "Olive Reed");
		const unit = await t.home("12 Alder Lane, Unit 3\nMapleton 12345");
		const parcel = await t.home("Birch Court");
		const first = await t.invite(olive, person, unit),
			second = await t.invite(olive, person, parcel, "tenant");
		expect((await resident(db, olive)).invitations).toMatchObject([
			{ home: "12 Alder Lane, Unit 3", capacity: "Owner", claimedAt: null },
			{ home: "Birch Court", capacity: "Tenant", claimedAt: null },
		]);
		// An invitation of somebody else says nothing, not even that it exists.
		expect((await t.claim(other, first)).ok).toBe(false);
		expect((await resident(db, other)).invitations).toEqual([]);

		const asked = await t.claim(olive, first);
		expect(asked.message).toContain("12 Alder Lane, Unit 3");
		await t.claim(olive, second);
		expect((await resident(db, olive)).invitations[0].claimedAt).toBeTruthy();
		const list = await readRequests(db, ada);
		expect(list).toMatchObject([
			{
				asker: "Operator",
				home: "12 Alder Lane, Unit 3",
				asks: "Access as owner",
				own: false,
			},
			{ home: "Birch Court", asks: "Access as tenant", own: false },
		]);
		expect(list[0].facts.join(" ")).toContain(
			"The roster lists Olive Reed as owner since Jan 5, 2020",
		);
		t.take();

		// Both at once, and each on its own.
		expect(await t.decide(ada, [first])).toEqual({ done: 1, failed: [] });
		expect(
			requestDecision.safeParse({
				requests: [{ kind: "home", id: second }],
				decision: "refuse",
				reason: " \n ",
			}).success,
		).toBe(false);
		const before = (await t.rights(olive)).length;
		expect(before).toBeGreaterThan(0);
		expect(
			await t.decide(ada, [second], "The lease <b>ended</b>\nin May"),
		).toEqual({ done: 1, failed: [] });
		expect(await t.rights(olive)).toHaveLength(before);
		const view = await resident(db, olive);
		expect(view.homes.map((h) => h.name)).toEqual(["12 Alder Lane, Unit 3"]);
		expect(view.invitations).toEqual([]);
		// A refused claim cannot be approved afterwards, or claimed again.
		expect(await t.decide(ada, [second])).toMatchObject({ done: 0 });
		expect(
			(
				await t.change(ada, {
					action: "decide",
					decision: "approve",
					propertyId: parcel,
					invitationId: second,
				})
			).ok,
		).toBe(false);
		expect((await t.claim(olive, second)).ok).toBe(false);

		const answers = t.take();
		expect(answers.map((n) => n.recipientId)).toEqual([
			olive.userId,
			olive.userId,
		]);
		expect(answers[0].body).toContain(
			"12 Alder Lane, Unit 3 (owner): approved.",
		);
		expect(answers[1].body).toContain("Birch Court (tenant): not approved.");
		expect(answers[1].body).toContain("Reason: The lease b ended /b in May");
		for (const { title, body } of answers) {
			expect(title).not.toMatch(/Alder|Birch|Olive/);
			expect(body).not.toMatch(internalId);
		}

		// The person reads the same in the account history, without the name of
		// whoever decided. The audit record has it.
		const history = (await readSettings(db, olive, {}))?.history ?? [];
		expect(history.map((h) => [h.text, h.by, h.self])).toEqual([
			["Access to Birch Court not approved", null, false],
			["Access to 12 Alder Lane, Unit 3 approved", null, false],
			["Access to Birch Court asked for", null, true],
			["Access to 12 Alder Lane, Unit 3 asked for", null, true],
		]);
		// Somebody who only helps with accounts does not read homes there.
		for (const [who, seen] of [
			[await operator(["accounts.view", "accounts.settings"]), 0],
			[
				await operator([
					"accounts.view",
					"accounts.settings",
					"properties.view",
				]),
				4,
			],
		] as const)
			expect(
				(await readSettings(db, who, { userId: olive.userId }))?.history,
			).toHaveLength(seen);
		const events = await db
			.select()
			.from(s.auditEvents)
			.where(
				and(
					eq(s.auditEvents.subjectType, "invitation"),
					inArray(s.auditEvents.action, [
						"household.approve",
						"household.refuse",
					]),
				),
			)
			.orderBy(s.auditEvents.createdAt);
		expect(events.map((e) => [e.action, e.actorId, e.metadata.reason])).toEqual(
			[
				["household.approve", ada.userId, undefined],
				["household.refuse", ada.userId, "The lease b ended /b in May"],
			],
		);
	}));

it("lets nobody decide their own request, in any context", () =>
	association(async (kit) => {
		const { db } = kit;
		const t = await town(kit);
		const ada = await t.director(),
			bea = await t.acting(await t.director());
		const house = await t.home("5 Alder Lane");
		const id = await t.invite(ada, await t.person(ada, "Ada Vale"), house);
		expect((await t.claim(ada, id)).ok).toBe(true);
		const acting = await t.acting(ada);
		expect(await readRequests(db, acting)).toMatchObject([
			{ home: "5 Alder Lane", own: true },
		]);
		expect(await requestCounts(db, acting)).toEqual({ open: 0, own: 1 });
		for (const reason of [undefined, "Not me"])
			expect(await t.decide(acting, [id], reason)).toMatchObject({
				done: 0,
				failed: [{ message: ownRequest }],
			});
		// A right granted to the person does not help either.
		await t.personal(ada);
		await db.insert(s.accessGrants).values(
			["properties.view", "properties.approve"].map((action) => ({
				userId: ada.userId,
				role: "administrator",
				action,
			})),
		);
		expect(await t.decide(ada, [id])).toMatchObject({ done: 0 });
		expect((await resident(db, ada)).homes).toEqual([]);

		expect(await requestCounts(db, bea)).toEqual({ open: 1, own: 0 });
		expect(await t.decide(bea, [id])).toEqual({ done: 1, failed: [] });
		expect((await resident(db, ada)).homes).toHaveLength(1);
	}));

it("shows and counts only what somebody may decide", () =>
	association(async (kit) => {
		const { db, operator } = kit;
		const t = await town(kit);
		const ada = await t.director();
		const olive = await operator([]);
		const person = await t.person(olive, "Olive Reed");
		const here = await t.home("1 Alder Lane"),
			there = await t.home("2 Alder Lane");
		const ids = [
			await t.invite(olive, person, here),
			await t.invite(olive, person, there),
		];
		// Nothing waits before the person asks.
		expect(await readRequests(db, await t.acting(ada))).toEqual([]);
		for (const id of ids) await t.claim(olive, id);

		const one = await operator([]);
		await db.insert(s.accessGrants).values(
			["properties.view", "properties.approve"].map((action) => ({
				userId: one.userId,
				role: "administrator",
				action,
				propertyId: here,
			})),
		);
		const clerk = await operator(["properties.view", "properties.correct"]),
			reader = await operator(["properties.view"]),
			blind = await operator(["properties.approve"]);
		const same = async (who: Actor, homes: string[]) => {
			const list = await readRequests(db, who);
			expect(list.map((row) => row.home || row.asks).sort()).toEqual(homes);
			const { requests, ownRequests } = await waiting(db, who);
			expect(requests).toBe(list.filter((row) => !row.own).length);
			expect(ownRequests).toBe(list.filter((row) => row.own).length);
		};
		await same(await t.acting(ada), ["1 Alder Lane", "2 Alder Lane"]);
		await same(one, ["1 Alder Lane"]);
		for (const who of [clerk, reader, blind, olive, await operator([])])
			await same(who, []);
		// The same director as homeowner.
		await t.personal(ada);
		await same(ada, []);

		// What somebody does not see, they cannot decide.
		expect(await t.decide(one, [ids[1]])).toMatchObject({ done: 0 });
		for (const who of [clerk, reader, blind, olive])
			expect(
				(
					await t.change(who, {
						action: "decide",
						decision: "approve",
						propertyId: here,
						invitationId: ids[0],
					})
				).ok,
			).toBe(false);
		expect(await t.rights(olive)).toEqual([]);

		// Somebody already waits for an answer, so it is not withdrawn silently.
		const revoke = (who: Actor) =>
			t.change(who, {
				action: "decide",
				decision: "revoke",
				propertyId: here,
				invitationId: ids[0],
			});
		expect((await revoke(one)).message).toContain("Refuse the request");

		// A change of contact details is for those who correct the roster.
		expect(await t.decide(one, [ids[0]])).toMatchObject({ done: 1 });
		const ask = { action: "request", personId: person, revision: 1 };
		const fields = { email: "", phone: "555-0100", mailingAddress: "" };
		expect((await t.change(olive, { ...ask, ...fields })).ok).toBe(true);
		await same(clerk, ["1 Alder Lane · Owner; 2 Alder Lane · Owner"]);
		await same(one, []);
		const [row] = await readRequests(db, clerk);
		expect(row.facts).toContain("Phone: none → 555-0100");
		t.take();
		expect(
			await decideRequests(
				db,
				clerk,
				{ requests: [row], decision: "refuse", reason: "Wrong number" },
				t.tell,
			),
		).toEqual({ done: 1, failed: [] });
		expect(t.take()).toMatchObject([
			{
				recipientId: olive.userId,
				title: "Your change of contact details was not approved",
				body: expect.stringContaining("Reason: Wrong number"),
			},
		]);
	}));

it("tells those who may decide, at most once an hour, without naming anybody", () =>
	association(async (kit) => {
		const { db, operator } = kit;
		const t = await town(kit);
		const ada = await t.director(),
			bea = await t.director(),
			cleo = await t.director();
		await operator(["properties.view"]);
		await db.insert(s.noticeChoices).values([
			{ userId: bea.userId, notice: "homes.request", app: true, email: false },
			{
				userId: cleo.userId,
				notice: "homes.request",
				app: false,
				email: false,
			},
		]);
		const olive = await operator([]);
		const person = await t.person(olive, "Olive Reed");
		const ids: string[] = [];
		for (const street of ["1 Alder Lane", "2 Alder Lane", "3 Alder Lane"])
			ids.push(await t.invite(olive, person, await t.home(street)));
		const own = await t.invite(
			ada,
			await t.person(ada, "Ada Vale"),
			await t.home("4 Alder Lane"),
		);
		await t.claim(olive, ids[0]);
		const first = t.take();
		expect(first.map((n) => [n.recipientId, n.email]).sort()).toEqual(
			[
				[ada.userId, true],
				[bea.userId, false],
			].sort(),
		);
		for (const { title, body } of first) {
			expect(title).toBe("A request about a home waits for approval");
			expect(body).toContain("1 Alder Lane (owner)");
			expect(title + body).not.toMatch(/Olive|Operator|@example|LOT-/);
			expect(title + body).not.toMatch(internalId);
		}

		// Within the hour nothing more goes out. The next notice has all of it,
		// and nobody is told about a request of their own.
		await t.claim(olive, ids[1]);
		await t.claim(olive, ids[2]);
		await t.claim(ada, own);
		const digest = () =>
			db.transaction(async (tx) => {
				await lockRequests(tx);
				return askApprovers(tx, t.tell);
			});
		expect(await digest()).toBe(0);
		expect(t.take()).toEqual([]);
		await db
			.update(s.notifications)
			.set({ createdAt: new Date(Date.now() - 3600_000 - 1000) })
			.where(like(s.notifications.type, "homes.%"));
		expect(await digest()).toBe(2);
		const later = t.take();
		const of = (who: Actor) =>
			later.find((n) => n.recipientId === who.userId)?.body.split("\n\n")[0];
		expect(of(ada)).toBe("2 Alder Lane (owner)\n3 Alder Lane (owner)");
		expect(of(bea)).toBe(
			"2 Alder Lane (owner)\n3 Alder Lane (owner)\n4 Alder Lane (owner)",
		);
		expect(later[0].title).toMatch(/^[23] requests about homes wait/);
		// Nothing new, so nothing to say after another hour.
		await db
			.update(s.notifications)
			.set({ createdAt: new Date(Date.now() - 3600_000 - 1000) });
		expect(await digest()).toBe(0);
	}));

it("writes the address in the text of an invitation and never in its subject", () =>
	association(async (kit) => {
		const { db, operator } = kit;
		const t = await town(kit);
		const sent: AccountMail[] = [];
		const queue = async (mail: AccountMail | NamedMail) => {
			sent.push(
				typeof mail === "function" ? mail("Maple Hollow Homeowners") : mail,
			);
		};
		await sendInvitation(
			{
				email: "olive@example.test",
				setup: true,
				homes: [{ name: "Alder Lane", expiresOn: "2099-01-01" }],
			},
			queue,
		);
		const olive = await operator([]);
		await db
			.update(s.user)
			.set({ emailVerified: false })
			.where(eq(s.user.id, olive.userId));
		const person = await t.person(olive, "Olive Reed");
		for (const street of ["Birch Court", "12 Alder Lane", "Birch Court"])
			await t.invite(olive, person, await t.home(street));
		await db.transaction((tx) =>
			inviteAgain(
				tx,
				{
					id: olive.userId,
					name: "Olive Reed",
					email: `${olive.userId}@example.test`,
					emailVerified: false,
				},
				queue,
			),
		);
		expect(sent.map((mail) => mail.subject)).toEqual([
			"Your invitation to Maple Hollow Homeowners",
			"Your invitation to Maple Hollow Homeowners",
		]);
		expect(sent[0].text).toContain("is for your home, Alder Lane.");
		// Two parcels without a house number keep apart by a number.
		for (const line of [
			"- 12 Alder Lane, before Jan 1, 2099",
			"- Birch Court (1), before Jan 1, 2099",
			"- Birch Court (2), before Jan 1, 2099",
		])
			expect(sent[1].text).toContain(line);
		expect(sent[1].text).not.toMatch(/LOT-/);
		for (const { text } of sent) expect(text).not.toMatch(internalId);
	}));
