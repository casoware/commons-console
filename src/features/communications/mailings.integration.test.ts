import { randomUUID as uid } from "node:crypto";
import { eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import * as s from "#/db/schema";
import { closeApplicationEmail } from "#/lib/email.server";
import { createPrivateFiles } from "#/lib/private-files.server";
import { postEntry } from "../accounting/journal.server";
import { associations } from "../migration/testing";
import { captureMail } from "../outbound/capture.fixture";
import { plusDays } from "../payments/model";
import { dispatch, plan } from "./delivery.server";
import { mailing } from "./mailing.server";
import { type MailingSettings, mailingAction, noMailing } from "./mailings";
import {
	changeMailing,
	mailingFile,
	readMailings,
	runMailings,
} from "./mailings.server";
import { desk } from "./notices.server";

const association = associations();
let server: Awaited<ReturnType<typeof captureMail>>;
beforeAll(async () => {
	server = await captureMail();
	for (const [key, value] of Object.entries({
		SMTP_HOST: "127.0.0.1",
		SMTP_PORT: String(server.port),
		SMTP_SECURITY: "opportunistic",
		SMTP_USER: "",
		SMTP_PASSWORD: "",
		EMAIL_FROM_ADDRESS: "office@example.test",
	}))
		vi.stubEnv(key, value);
	closeApplicationEmail();
});
afterAll(async () => {
	closeApplicationEmail();
	vi.unstubAllEnvs();
	await server.close();
});

type Kit = Parameters<Parameters<typeof association>[0]>[0];
const pages = (bytes: Uint8Array | null) =>
	Buffer.from(bytes ?? [])
		.toString("latin1")
		.match(/\/Type \/Page\b/g)?.length;
/** Six homes, a secretary who sets the rules and a clerk who mails. */
async function mapleHollow(kit: Kit) {
	const { db, operator, root } = kit;
	const secretary = await operator([
		"announcements.manage",
		"announcements.publish",
		"announcements.send",
		"accounting.view",
	]);
	const clerk = await operator(["announcements.send"]);
	const files = createPrivateFiles(["mailings"], root);
	await db.update(s.association).set({
		contactAddress: "PO Box 214\nMaple, NY 12000",
		fiscalEndMonth: 12,
		fiscalEndDay: 31,
	});
	await db.update(s.mailRestriction).set({
		limited: true,
		addresses: ["ada@example.test", "ana@example.test"],
		domains: [],
		officeHolders: false,
	});
	const home = async (street: string) => {
		const [row] = await db
			.insert(s.properties)
			.values({
				id: uid(),
				lotId: street,
				streetAddress: street,
				status: "active",
				createdBy: secretary.userId,
			})
			.returning();
		return row.id;
	};
	const owner = async (
		propertyId: string,
		name: string,
		electronic: boolean | null,
		mailingAddress: string | null = null,
	) => {
		const [person] = await db
			.insert(s.people)
			.values({
				id: uid(),
				name,
				email: `${name.toLowerCase()}@example.test`,
				kind: "individual",
				mailingAddress,
				createdBy: secretary.userId,
			})
			.returning();
		await db.insert(s.propertyRelationships).values({
			id: uid(),
			propertyId,
			personId: person.id,
			role: "owner",
			residence: mailingAddress ? "absentee" : "resident",
			startsOn: "2020-01-01",
			createdBy: secretary.userId,
		});
		if (electronic !== null)
			await db.insert(s.contactChoices).values({
				personId: person.id,
				revision: 1,
				electronic,
				emailNotice: electronic,
				optionalNews: electronic,
				postal: !electronic,
				shareEmail: false,
				shareName: false,
				sharePhone: false,
				shareAddress: false,
				createdBy: secretary.userId,
			});
		return person.id;
	};
	// Ada and Ana share a home, and only Ada chose email. Ben chose it too, and
	// his address is not on the list of the installation. Dan lives elsewhere.
	const first = await home("2 Maple Hollow");
	await owner(first, "Ada", true);
	await owner(first, "Ana", null);
	await owner(await home("10 Maple Hollow"), "Ben", true);
	await owner(await home("3 Maple Hollow"), "Cora", false);
	await owner(
		await home("4 Maple Hollow"),
		"Dan",
		null,
		"9 Far Road\nElsewhere, VT 05000",
	);
	await home("5 Maple Hollow");
	const {
		rows: [{ today }],
	} = await db.execute<{ today: string }>(
		sql`select (now() at time zone 'America/New_York')::date::text as today`,
	);
	const meeting = async (
		inDays: number,
		values: Partial<typeof s.meetings.$inferInsert> = {},
	) => {
		const startsAt = new Date(`${plusDays(today, inDays)}T23:30:00Z`);
		const [row] = await db
			.insert(s.meetings)
			.values({
				title: "Annual meeting",
				kind: "annual",
				audience: "members",
				location: "Clubhouse",
				startsAt,
				endsAt: new Date(+startsAt + 3600000),
				agenda: "Budget",
				createdBy: secretary.userId,
				approvedAt: new Date(),
				approvedBy: secretary.userId,
				...values,
			})
			.returning();
		return row;
	};
	const told: { title: string; email: boolean }[] = [];
	const tools = {
		files,
		send: async (
			_: unknown,
			input: { title: string },
			channels: readonly string[] = [],
		) => {
			told.push({ title: input.title, email: channels.includes("email") });
		},
	} as unknown as Parameters<typeof runMailings>[1];
	const act = (input: unknown, by = secretary) =>
		changeMailing(by, mailingAction.parse(input), db, tools);
	const save = async (settings: MailingSettings, by = secretary) => {
		const { rules } = await readMailings(secretary, db);
		await act(
			{
				action: "settings",
				revision: rules[settings.kind].revision,
				settings,
			},
			by,
		);
		// It was saved long ago. Only days after it count.
		await db.update(s.mailingRules).set({ since: plusDays(today, -400) });
	};
	const run = () => runMailings(db, tools);
	const deliver = async () => {
		await plan(db);
		while (await dispatch(db, undefined, files)) {}
	};
	const outcome = async () =>
		(
			await db
				.select({
					name: s.people.name,
					home: s.properties.streetAddress,
					status: s.noticeDeliveries.status,
				})
				.from(s.noticeDeliveries)
				.innerJoin(s.people, eq(s.people.id, s.noticeDeliveries.personId))
				.leftJoin(
					s.properties,
					eq(s.properties.id, s.noticeDeliveries.propertyId),
				)
		)
			.map(({ name, home, status }) => `${name} ${home ?? "email"}: ${status}`)
			.sort();
	return {
		...kit,
		secretary,
		clerk,
		files,
		today,
		home,
		owner,
		meeting,
		told,
		act,
		save,
		run,
		deliver,
		outcome,
	};
}
const card: MailingSettings = {
	...noMailing.meeting,
	days: 30,
	post: "all",
	size: "6x4.25",
};

it("sends nothing until the association sets a day", () =>
	association(async (kit) => {
		const town = await mapleHollow(kit);
		await town.meeting(10);
		expect(await town.run()).toEqual([]);
		await town.save({ ...noMailing.meeting, text: "Come" });
		await town.save(noMailing.update);
		expect(await town.run()).toEqual([]);
		expect(await town.db.$count(s.notices)).toBe(0);
		expect(town.told).toEqual([]);
		// Setting a day needs the right to send, and statements that to the books.
		await expect(town.save(card, town.clerk)).rejects.toThrow();
		const blind = await town.operator([
			"announcements.publish",
			"announcements.send",
		]);
		await expect(
			town.save(
				{
					...noMailing.update,
					on: "04-15",
					post: "rest",
					statements: ["balance"],
					period: "last-year",
				},
				blind,
			),
		).rejects.toThrow();
		const stranger = await town.operator(["accounting.view"]);
		await expect(readMailings(stranger, town.db)).rejects.toThrow();
	}));

it("prints a postcard for every home and emails who chose it, once", () =>
	association(async (kit) => {
		const town = await mapleHollow(kit);
		const { db, act, secretary, clerk, today } = town;
		await town.save(card);
		const far = await town.meeting(31, { title: "Later one" });
		const near = await town.meeting(30);
		await town.meeting(20, {
			kind: "board",
			audience: "board",
			title: "Board",
		});
		await town.meeting(25, { approvedAt: null, title: "Not approved" });
		const page = await readMailings(secretary, db);
		expect(page.next.map(({ title, on }) => [title, on])).toEqual([
			["Annual meeting", today],
			["Later one", plusDays(today, 1)],
		]);
		expect(page.next[0]).toMatchObject({
			email: 2,
			held: 1,
			print: 4,
			ownerless: ["5 Maple Hollow"],
		});
		expect(page.waiting).toEqual(["Not approved is not approved yet."]);
		// The rule holds after the person who set it has left.
		await db
			.update(s.accessGrants)
			.set({ revokedAt: new Date() })
			.where(eq(s.accessGrants.userId, secretary.userId));
		const made = (await Promise.all([town.run(), town.run()])).flat();
		expect(made).toHaveLength(1);
		expect(await town.run()).toEqual([]);
		const before = server.envelopes.length;
		await town.deliver();
		await town.deliver();
		// The list of allowed addresses still decides what leaves.
		expect(server.envelopes.slice(before)).toEqual([["ada@example.test"]]);
		expect(await town.outcome()).toEqual([
			"Ada 2 Maple Hollow: postal",
			"Ada email: sent",
			"Ben 10 Maple Hollow: postal",
			"Ben email: restricted",
			"Cora 3 Maple Hollow: postal",
			"Dan 4 Maple Hollow: postal",
		]);
		expect(town.told.map((one) => one.title)).toEqual([
			"4 postcards to print and mail: Annual meeting",
		]);
		const [notice] = await db.select().from(s.notices);
		expect(notice).toMatchObject({ meetingId: near.id, audience: "owners" });
		expect(notice.body).toContain("Clubhouse");
		const [event] = await db
			.select()
			.from(s.auditEvents)
			.where(eq(s.auditEvents.action, "mailing.meeting"));
		expect(event).toMatchObject({
			actorType: "system",
			metadata: { revision: 1 },
		});
		// A front and a back for each address.
		const pack = await mailingFile(db, clerk, notice.id, "pack", town.files);
		expect(pages(pack)).toBe(8);
		const nobody = await town.operator(["properties.view"]);
		expect(
			await mailingFile(db, nobody, notice.id, "pack", town.files),
		).toBeNull();
		// The pieces are recorded together, not one by one or as plain letters.
		expect(
			(await desk(db, clerk)).deliveries.filter((row) => row.address),
		).toEqual([]);
		expect(await mailing(db, clerk, notice.id)).toBeNull();
		await expect(
			act({ action: "mailed", id: made[0], on: plusDays(today, 1) }, clerk),
		).rejects.toThrow("Choose a day");
		await expect(
			act({ action: "mailed", id: made[0], on: today }, nobody),
		).rejects.toThrow();
		expect(await act({ action: "mailed", id: made[0], on: today }, clerk)).toBe(
			"4 recorded as mailed.",
		);
		await expect(
			act({ action: "mailed", id: made[0], on: today }, clerk),
		).rejects.toThrow("already recorded");
		expect((await readMailings(clerk, db)).made[0]).toMatchObject({
			by: null,
			mailed: 4,
			print: 0,
			emailed: 1,
			held: 1,
		});
		expect((await readMailings(clerk, db)).next[0].key).toBe(far.id);
	}));

it("lets the board change the text, skip and correct, and waits for none of it", () =>
	association(async (kit) => {
		const town = await mapleHollow(kit);
		const { db, act, secretary, clerk } = town;
		await town.save({
			...card,
			draft: 5,
			post: "rest",
			again: 3,
			people: [clerk.userId],
		});
		const first = await town.meeting(34);
		const ticked = await town.meeting(34, {
			kind: "special",
			title: "Special meeting",
			sendNotice: true,
		});
		const which = { kind: "meeting", key: first.id };
		expect(await town.run()).toEqual([]);
		expect(await town.run()).toEqual([]);
		expect(town.told.map((one) => one.title)).toHaveLength(2);
		expect(town.told[0].title).toContain("Text to check by");
		await expect(
			act({ action: "text", ...which, text: "x" }, clerk),
		).rejects.toThrow();
		await act({ action: "text", ...which, text: "Bring a chair, {meeting}." });
		await act({
			action: "skip",
			kind: "meeting",
			key: ticked.id,
			reason: "By phone",
		});
		// Four days on. Nobody did anything more.
		const later = (meeting: typeof first) => ({
			startsAt: new Date(+meeting.startsAt - 4 * 86400000),
		});
		await db
			.update(s.meetings)
			.set(later(first))
			.where(eq(s.meetings.id, first.id));
		await db
			.update(s.meetings)
			.set(later(ticked))
			.where(eq(s.meetings.id, ticked.id));
		const [made] = await town.run();
		expect(made).toBeTruthy();
		await town.deliver();
		const [notice] = await db.select().from(s.notices);
		expect(notice.body).toContain("Bring a chair, Annual meeting.");
		// Whom an email reaches gets no card. Ana shares the home and chose none.
		expect(await town.outcome()).toEqual([
			"Ada email: sent",
			"Ana 2 Maple Hollow: postal",
			"Ben email: restricted",
			"Cora 3 Maple Hollow: postal",
			"Dan 4 Maple Hollow: postal",
		]);
		// Nobody recorded the post, so it asks again after three days.
		const asked = town.told.length;
		await town.run();
		expect(town.told).toHaveLength(asked);
		await db
			.update(s.mailings)
			.set({ askedOn: plusDays(town.today, -3) })
			.where(eq(s.mailings.id, made));
		await town.run();
		await town.run();
		expect(town.told).toHaveLength(asked + 1);
		// The same day and place need no correction. Another place does.
		await expect(
			act({ action: "correct", id: made, reason: "Typo" }),
		).rejects.toThrow("Day, time and place");
		await db
			.update(s.meetings)
			.set({ location: "Town hall", revision: 2 })
			.where(eq(s.meetings.id, first.id));
		const shown = (await readMailings(secretary, db)).made;
		expect(shown.find((row) => row.id === made)?.changed).toBe("moved");
		await act({ action: "correct", id: made, reason: "Hall is closed" });
		await expect(
			act({ action: "correct", id: made, reason: "Twice" }),
		).rejects.toThrow("already made");
		const all = await db
			.select({ title: s.notices.title, gone: s.notices.withdrawnAt })
			.from(s.notices)
			.orderBy(s.notices.createdAt);
		expect(all.map((row) => [row.title, !!row.gone])).toEqual([
			["Annual meeting", true],
			["Corrected: Annual meeting", false],
		]);
	}));

it("mails the annual update with the statements of the last fiscal year", () =>
	association(async (kit) => {
		const town = await mapleHollow(kit);
		const { db, a, today } = town;
		const { fund, id } = await kit.chart();
		const year = Number(today.slice(0, 4));
		await db
			.insert(s.fiscalPeriods)
			.values({
				startsOn: `${year - 1}-01-01`,
				endsOn: `${year - 1}-12-31`,
				yearEnd: `${year - 1}-12-31`,
			})
			.onConflictDoNothing();
		await db.transaction((tx) =>
			postEntry(tx, a, {
				kind: "manual",
				currency: "USD",
				accountingDate: `${year - 1}-06-01`,
				sourceType: "manual",
				sourceId: uid(),
				reference: "Dues",
				lines: [
					{ fundId: fund.id, accountId: id("1000"), side: "debit", cents: 500 },
					{
						fundId: fund.id,
						accountId: id("4000"),
						side: "credit",
						cents: 500,
					},
				],
			}),
		);
		await town.save({
			...noMailing.update,
			on: today.slice(5),
			post: "rest",
			statements: ["balance", "income", "budget", "cash", "reserve", "owed"],
			period: "last-year",
			duplex: true,
		});
		const made = (await Promise.all([town.run(), town.run()])).flat();
		expect(made).toHaveLength(1);
		const before = server.messages.length;
		await town.deliver();
		expect(await town.outcome()).toEqual([
			"Ada email: sent",
			"Ana 2 Maple Hollow: postal",
			"Ben email: restricted",
			"Cora 3 Maple Hollow: postal",
			"Dan 4 Maple Hollow: postal",
		]);
		const [message] = server.messages.slice(before);
		expect(message).toContain("Content-Type: application/pdf");
		const [notice] = await db.select().from(s.notices);
		const read = (which: "pack" | "file") =>
			mailingFile(db, town.clerk, notice.id, which, town.files);
		// A letter and four statements each, as there is no budget and no reserve
		// fund. Every letter starts on a new sheet.
		expect(pages(await read("pack"))).toBe(17);
		expect(pages(await read("file"))).toBe(5);
		// Once a year, also if the settings change afterwards.
		await town.save({
			...noMailing.update,
			on: today.slice(5),
			post: "all",
		});
		expect(await town.run()).toEqual([]);
	}));
