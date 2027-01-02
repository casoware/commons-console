import { randomUUID as uid } from "node:crypto";
import { asc, eq } from "drizzle-orm";
import { expect, it } from "vitest";
import * as s from "#/db/schema";
import { internalId } from "#/features/references/testing";
import { changeAccount, listAccounts } from "../access/accounts.server";
import { createRegister as accessRegister } from "../access/register.server";
import { dispatch, plan } from "../communications/delivery.server";
import {
	desk,
	update as publish,
	unsubscribe,
} from "../communications/notices.server";
import { configureMail } from "../mail/credentials.server";
import { associations } from "../migration/testing";
import { currentPerson } from "./access.server";
import {
	chooseCommunication,
	latestChoice,
	readCommunication,
} from "./communication.server";
import { invitePersons, listInvitable } from "./invitations.server";
import { changeMerge, previewMerge } from "./merge.server";
import { shows, standing } from "./people";
import { createRegister } from "./register.server";
import { sendInvitation, updateHousehold } from "./residents.server";

const association = associations(undefined, ["access.manage"]);
type Kit = Parameters<Parameters<typeof association>[0]>[0];

// Two homes in use and one that is not, with the people a roster has.
async function town({ db, a }: Kit) {
	const createdBy = a.userId;
	const homes = { alder: uid(), birch: uid(), gone: uid() };
	await db.insert(s.properties).values(
		Object.entries(homes).map(([name, id], i) => ({
			id,
			lotId: String(i + 1),
			streetAddress: `${i + 1} ${name} Lane`,
			status: name === "gone" ? ("inactive" as const) : ("active" as const),
			createdBy,
		})),
	);
	const join = async (
		name: string,
		home: keyof typeof homes | null,
		rest: Partial<typeof s.people.$inferInsert> = {},
		tie: Partial<typeof s.propertyRelationships.$inferInsert> = {},
	) => {
		const id = uid();
		await db.insert(s.people).values({
			id,
			name,
			kind: "individual",
			email: `${name.toLowerCase()}@example.test`,
			mailingAddress: `${name} at home`,
			createdBy,
			...rest,
		});
		if (home)
			await db.insert(s.propertyRelationships).values({
				id: uid(),
				propertyId: homes[home],
				personId: id,
				role: "owner",
				residence: "unknown",
				startsOn: "2015-01-01",
				createdBy,
				...tie,
			});
		return id;
	};
	const over = { endsOn: "2020-06-01" };
	const ids = {
		ada: await join("Ada", "alder"),
		tess: await join(
			"Tess",
			"birch",
			{},
			{ role: "tenant", residence: "unknown" },
		),
		blank: await join("Blank", "birch", { email: null }),
		trust: await join("Trust", "birch", { kind: "trust" }),
		past: await join("Past", "alder", {}, over),
		closed: await join("Closed", "gone"),
		unseen: await join("Unseen", null),
		later: await join("Later", "birch", {}, { startsOn: "2090-01-01" }),
	};
	const sent: Parameters<typeof sendInvitation>[0][] = [];
	const send = async (mail: (typeof sent)[number]) => {
		sent.push(mail);
	};
	return { homes, ids, join, sent, send };
}
const expiresOn = "2090-01-01";

it("counts and lists as current whom the server takes for current", () =>
	association(async (kit) => {
		const { db, a } = kit;
		const { ids } = await town(kit);
		const data = await createRegister(db).read(a);
		const rows = await db
			.select({ id: s.people.id })
			.from(s.people)
			.where(currentPerson(s.people.id));
		const shown = (who: "current" | "former") =>
			data.parties
				.filter((row) => shows(who, standing(data, row.id, data.today)))
				.map((row) => row.id)
				.sort();
		expect(shown("current")).toEqual(rows.map((row) => row.id).sort());
		expect(shown("current")).toEqual(
			[ids.ada, ids.tess, ids.blank, ids.trust].sort(),
		);
		expect(shown("former")).toEqual([ids.past, ids.closed].sort());
		// The screen can look back. The server cannot be asked to.
		expect(shows("current", standing(data, ids.past, "2019-01-01"))).toBe(true);
	}));

it("invites current people with an address in one batch, and nobody else even when asked", () =>
	association(async (kit) => {
		const { db, a, operator } = kit;
		const { homes, ids, sent, send } = await town(kit);
		// Ada owns both homes and gets one message.
		await db.insert(s.propertyRelationships).values({
			id: uid(),
			propertyId: homes.birch,
			personId: ids.ada,
			role: "owner",
			residence: "unknown",
			startsOn: "2016-01-01",
			createdBy: a.userId,
		});
		const list = await listInvitable(db, a);
		expect(
			list?.people.map((row) => [row.name, row.state, row.obstacle]),
		).toEqual([
			["Ada", "ready", null],
			["Blank", "blocked", "address"],
			["Tess", "ready", null],
			["Trust", "blocked", "entity"],
		]);
		const other = await operator(["properties.view", "properties.correct"]);
		expect(await listInvitable(db, other)).toBeNull();
		await expect(
			invitePersons(db, other, { ids: [ids.ada], expiresOn }, send),
		).rejects.toThrow();
		await expect(
			invitePersons(db, a, { ids: [ids.ada], expiresOn: "2020-01-01" }, send),
		).rejects.toThrow("future");

		const result = await invitePersons(
			db,
			a,
			{ ids: Object.values(ids), expiresOn },
			send,
		);
		// Mail is limited on a new installation, so both wait and are counted.
		expect([result.sent + result.held, result.unconfirmed]).toEqual([2, 0]);
		expect(result.refused.map((row) => row.name).sort()).toEqual([
			"Blank",
			"Closed",
			"Later",
			"Past",
			"Trust",
			"Unseen",
		]);
		expect(result.refused.find((row) => row.name === "Past")?.reason).toContain(
			"Only a current owner or occupant",
		);
		expect(sent.map((mail) => [mail.email, mail.homes.length])).toEqual([
			["ada@example.test", 2],
			["tess@example.test", 1],
		]);
		expect(
			(await db.select({ email: s.user.email }).from(s.user))
				.map((row) => row.email)
				.filter((email) => !email.includes("-"))
				.sort(),
		).toEqual(["ada@example.test", "tess@example.test"]);
		// Nobody is invited twice.
		const again = await invitePersons(
			db,
			a,
			{ ids: [ids.ada], expiresOn },
			send,
		);
		expect(again.refused[0].reason).toContain("Already invited");
		expect((await listInvitable(db, a))?.people[0].state).toBe("invited");
	}));

it("invites nobody again after they moved out, and lists the account to look at", () =>
	association(async (kit) => {
		const { db, a } = kit;
		const { homes, ids, sent, send } = await town(kit);
		await invitePersons(db, a, { ids: [ids.tess], expiresOn }, send);
		const [tie] = await db
			.select()
			.from(s.propertyRelationships)
			.where(eq(s.propertyRelationships.personId, ids.tess));
		const account = async () =>
			(await listAccounts(db, a))?.accounts.find(
				(row) => row.address === "tess@example.test",
			);
		const before = await account();
		expect(before?.former).toBe(false);
		// Only the date, without what the application ends along with it.
		await db
			.update(s.propertyRelationships)
			.set({ endsOn: "2024-01-01" })
			.where(eq(s.propertyRelationships.id, tie.id));
		const after = await account();
		expect(after).toMatchObject({ former: true, closedAt: null });
		const invite = { userId: after?.id ?? "" };
		const queued: unknown[] = [];
		const mail = (async (message: unknown) => {
			queued.push(message);
		}) as never;
		await expect(
			changeAccount(db, a, { action: "invite", ...invite }, mail, mail),
		).rejects.toThrow("Only a current owner or occupant");
		await expect(
			accessRegister(db, mail).apply(a, { kind: "remind", ...invite }),
		).rejects.toThrow("Only a current owner or occupant");
		const manager = await kit.operator([
			"properties.view",
			"properties.correct",
			"properties.invite",
		]);
		expect(
			await updateHousehold(
				db,
				manager,
				{
					action: "invite",
					propertyId: homes.birch,
					relationshipId: tie.id,
					expiresOn,
				},
				send,
			),
		).toMatchObject({ ok: false });
		expect([queued.length, sent.length]).toEqual([0, 1]);
	}));

// Ada, signed in from an invitation that nobody approved yet.
async function signedIn(kit: Kit, personId: string, email: string) {
	const actor = await kit.operator([]);
	await kit.db.update(s.user).set({ email }).where(eq(s.user.id, actor.userId));
	const [tie] = await kit.db
		.select()
		.from(s.propertyRelationships)
		.where(eq(s.propertyRelationships.personId, personId));
	await kit.db.insert(s.invitations).values({
		relationshipId: tie.id,
		userId: actor.userId,
		email,
		expiresOn,
		createdBy: kit.a.userId,
	});
	return actor;
}
// A mailbox that answers, a rule for each kind, and every announcement sent.
async function newsroom(kit: Kit) {
	const { db, a } = kit;
	const mailboxId = uid();
	await db.insert(s.mailboxes).values({
		id: mailboxId,
		kind: "shared",
		title: "Office",
		address: "office@example.test",
		actorId: a.userId,
	});
	await db.insert(s.accessGrants).values([
		...["manage", "policy", "publish", "send"].map((action) => ({
			userId: a.userId,
			role: "board" as const,
			action: `announcements.${action}`,
		})),
		...["view", "send", "manage"].map((action) => ({
			userId: a.userId,
			role: "board" as const,
			action: `mailbox.${action}`,
			mailboxId,
		})),
	]);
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
	await db.update(s.mailboxes).set({ autoSync: true, lastSync: new Date() });
	await db
		.update(s.association)
		.set({ noticeChannels: ["Portal", "Email", "Postal mail"] });
	for (const kind of ["official", "news"] as const)
		await publish(db, a, {
			action: "rule",
			kind,
			description: "Confirmed",
			email: true,
			postal: kind === "official",
		});
	const mails: { to: string; body: string }[] = [];
	return {
		mails,
		async announce(kind: "official" | "news", title: string) {
			await publish(db, a, {
				action: "draft",
				kind,
				title,
				body: "Message",
				audience: "homes",
				section: "",
				pinned: false,
				urgent: false,
				startsAt: new Date(Date.now() - 60000).toISOString(),
				expiresAt: new Date(Date.now() + 3600000).toISOString(),
				mailboxId,
				meetingId: "",
			});
			const view = await desk(db, a);
			const id = view.drafts.find((row) => row.title === title)?.id;
			const reach = view.reach.find((row) => row.id === id);
			await publish(db, a, { action: "approve", id });
			await plan(db);
			for (let i = 0; i < 8; i++)
				await dispatch(db, async (_, message) => {
					mails.push({ to: message.recipients[0], body: message.body });
					return { outcome: "sent", accepted: 1 };
				});
			const { deliveries } = await desk(db, a);
			return {
				reach: [reach?.email, reach?.rest],
				outcome: Object.fromEntries(
					deliveries
						.filter((row) => row.noticeId === id)
						.map((row) => [row.name, row.status]),
				),
			};
		},
	};
}

it("asks once, sends all or nothing by that answer, and lists the others for post", () =>
	association(async (kit) => {
		const { db } = kit;
		const { ids, join, sent, send } = await town(kit);
		const eva = await join("Eva", "alder");
		const room = await newsroom(kit);
		const ada = await signedIn(kit, ids.ada, "ada@example.test");
		const tess = await signedIn(kit, ids.tess, "tess@example.test");
		const asked = async (actor: typeof ada) =>
			(await accessRegister(db).context(actor)).asksCommunication;
		expect([await asked(ada), await asked(tess)]).toEqual([true, true]);
		expect((await readCommunication(db, ada))?.text).toMatch(
			/^Maple Hollow Homeowners Association keeps/,
		);
		await chooseCommunication(db, ada, false);
		await chooseCommunication(db, tess, true);
		expect([await asked(ada), await asked(tess)]).toEqual([false, false]);
		// Somebody without a home here is asked nothing and decides nothing.
		expect(await asked(kit.a)).toBe(false);
		expect(await readCommunication(db, kit.a)).toBeNull();
		await expect(chooseCommunication(db, kit.a, true)).rejects.toThrow();

		// Eva and the others were never asked. A former person gets nothing.
		const post = { Ada: "postal", Eva: "postal", Blank: "postal" };
		const official = await room.announce("official", "Annual meeting");
		expect(official).toEqual({
			reach: [1, 4],
			outcome: { ...post, Trust: "postal", Tess: "sent" },
		});
		const news = await room.announce("news", "Picnic");
		expect(news.reach).toEqual([1, 4]);
		expect(news.outcome).toMatchObject({ Ada: "skipped", Tess: "sent" });
		expect(new Set(room.mails.map((mail) => mail.to))).toEqual(
			new Set(["tess@example.test"]),
		);

		// An invitation is mail about the account and goes to Ada all the same.
		await db
			.update(s.invitations)
			.set({ revokedAt: new Date() })
			.where(eq(s.invitations.userId, ada.userId));
		await invitePersons(db, kit.a, { ids: [ids.ada, eva], expiresOn }, send);
		expect(sent.map((mail) => mail.email)).toEqual([
			"ada@example.test",
			"eva@example.test",
		]);
		let text = "";
		await sendInvitation(sent[0], async (mail) => {
			text = (typeof mail === "function" ? mail("Maple Hollow") : mail).text;
		});
		expect(text).toContain("how you want to receive communication");
		expect(text).not.toMatch(internalId);
	}));

it("asks nothing before the second factor of somebody whose office needs one", () =>
	association(async (kit) => {
		const { db } = kit;
		const { ids } = await town(kit);
		const ada = await signedIn(kit, ids.ada, "ada@example.test");
		await db.insert(s.accessGrants).values({
			userId: ada.userId,
			role: "administrator",
			action: "vendors.view",
		});
		const stand = async (authenticator: boolean, shown: boolean) => {
			await db
				.update(s.user)
				.set({ twoFactorEnabled: authenticator })
				.where(eq(s.user.id, ada.userId));
			await db
				.update(s.session)
				.set({ factorVerified: shown })
				.where(eq(s.session.id, ada.sessionId));
			return (await accessRegister(db).context(ada)).asksCommunication;
		};
		// The setup is still owed, and then the code of the new authenticator.
		for (const authenticator of [false, true]) {
			expect(await stand(authenticator, false)).toBe(false);
			await expect(chooseCommunication(db, ada, true)).rejects.toThrow();
		}
		expect(await stand(true, true)).toBe(true);
	}));

it("ends all of it with the link in a message, and lists the next notice for post", () =>
	association(async (kit) => {
		const { db } = kit;
		const { ids } = await town(kit);
		const room = await newsroom(kit);
		const tess = await signedIn(kit, ids.tess, "tess@example.test");
		await chooseCommunication(db, tess, true);
		expect((await room.announce("news", "Picnic")).outcome.Tess).toBe("sent");
		// It also works when it is pressed again after a new yes.
		const token = room.mails.at(-1)?.body.split("#")[1] ?? "";
		expect(await unsubscribe(db, token)).toBe(true);
		expect(await readCommunication(db, tess)).toMatchObject({
			electronic: false,
		});
		await chooseCommunication(db, tess, true);
		expect(await unsubscribe(db, token)).toBe(true);
		const rows = await db
			.select({ electronic: s.contactChoices.electronic })
			.from(s.contactChoices)
			.where(eq(s.contactChoices.personId, ids.tess))
			.orderBy(asc(s.contactChoices.id));
		expect(rows.map((row) => row.electronic)).toEqual([
			true,
			false,
			true,
			false,
		]);
		expect(
			(await room.announce("official", "Roof work")).outcome,
		).toMatchObject({ Tess: "postal" });
	}));

it("asks again for a new address, never after a refusal, and keeps a refusal in a merge", () =>
	association(async (kit) => {
		const { db, a } = kit;
		const { ids, join } = await town(kit);
		const ada = await signedIn(kit, ids.ada, "ada@example.test");
		await chooseCommunication(db, ada, true);
		// The consent was for the address of its time.
		await db
			.update(s.people)
			.set({ revision: 2 })
			.where(eq(s.people.id, ids.ada));
		expect((await readCommunication(db, ada))?.electronic).toBeNull();
		await chooseCommunication(db, ada, false);
		await db
			.update(s.people)
			.set({ revision: 3 })
			.where(eq(s.people.id, ids.ada));
		expect((await readCommunication(db, ada))?.electronic).toBe(false);

		// The record that goes had refused, and the one that stays had agreed.
		const twin = await join("Ada", "alder", { email: null });
		const row = (personId: string, electronic: boolean) => ({
			personId,
			revision: 1,
			electronic,
			emailNotice: electronic,
			optionalNews: electronic,
			postal: !electronic,
			shareName: false,
			shareEmail: false,
			sharePhone: false,
			shareAddress: false,
			createdBy: a.userId,
		});
		await db.insert(s.contactChoices).values(row(twin, true));
		const choices = () =>
			db.select().from(s.contactChoices).orderBy(asc(s.contactChoices.id));
		const before = await choices();
		const pair = { survivorId: twin, mergedId: ids.ada };
		const { digest, refusals } = await previewMerge(db, a, pair);
		expect(refusals).toEqual([]);
		const { id } = await changeMerge(db, a, {
			action: "merge",
			...pair,
			digest,
			reason: "Entered twice",
		});
		const latest = (personId: string) =>
			db.transaction((tx) => latestChoice(tx, personId));
		expect(await latest(twin)).toMatchObject({
			electronic: false,
			emailNotice: false,
		});
		await changeMerge(db, a, { action: "undo", id, reason: "Two people" });
		expect(
			(await choices()).filter((one) => before.some((b) => b.id === one.id)),
		).toEqual(before);
		expect(await latest(ids.ada)).toMatchObject({ electronic: false });
	}));
