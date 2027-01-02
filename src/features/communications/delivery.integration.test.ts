import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import * as s from "#/db/schema";
import { migratedDatabase } from "#/db/testing";
import { captureMail } from "#/features/outbound/capture.fixture";
import { closeApplicationEmail } from "#/lib/email.server";
import { dispatch, plan } from "./delivery.server";
import { mailing } from "./mailing.server";
import { desk, feed, update } from "./notices.server";

// An association that has recorded nothing: no settings, no mailbox, no policy.
const scratch = migratedDatabase("open_delivery");
const db = drizzle(scratch.pool, { schema: s });
const secretary = { userId: randomUUID(), sessionId: randomUUID() };
const clerk = { userId: randomUUID(), sessionId: randomUUID() };
const day = 86400000;
let server: Awaited<ReturnType<typeof captureMail>>;

beforeAll(async () => {
	server = await captureMail();
	vi.stubEnv("SMTP_HOST", "127.0.0.1");
	vi.stubEnv("SMTP_PORT", String(server.port));
	vi.stubEnv("SMTP_SECURITY", "opportunistic");
	vi.stubEnv("SMTP_USER", "");
	vi.stubEnv("SMTP_PASSWORD", "");
	vi.stubEnv("EMAIL_FROM_ADDRESS", "office@example.test");
	closeApplicationEmail();
	for (const { userId, sessionId } of [secretary, clerk]) {
		await db.insert(s.user).values({
			id: userId,
			name: "Fixture",
			email: `${userId}@example.test`,
			emailVerified: true,
			twoFactorEnabled: true,
		});
		await db.insert(s.session).values({
			id: sessionId,
			userId,
			token: randomUUID(),
			expiresAt: new Date(Date.now() + day),
			factorVerified: true,
		});
	}
	await db.insert(s.association).values({
		administratorId: secretary.userId,
		acceptedAt: new Date(),
		displayName: "Maple Hollow Homeowners Association",
	});
	const may = (userId: string, actions: string[]) =>
		actions.map((action) => ({ userId, role: "board" as const, action }));
	await db
		.insert(s.accessGrants)
		.values([
			...may(secretary.userId, [
				"announcements.manage",
				"announcements.publish",
				"announcements.send",
				"properties.view",
			]),
			...may(clerk.userId, ["announcements.manage", "announcements.publish"]),
		]);
	await db.update(s.mailRestriction).set({
		limited: true,
		addresses: ["ada@example.test"],
		domains: [],
		officeHolders: false,
	});
	// Ada and Ben chose email, Cora refused it and Dan was never asked.
	for (const [name, electronic] of [
		["Ada", true],
		["Ben", true],
		["Cora", false],
		["Dan", null],
	] as const) {
		const personId = randomUUID(),
			propertyId = randomUUID(),
			createdBy = secretary.userId;
		await db.insert(s.properties).values({
			id: propertyId,
			lotId: name,
			streetAddress: `${name.length} ${name} Lane`,
			status: "active",
			createdBy,
		});
		await db.insert(s.people).values({
			id: personId,
			name,
			email: `${name.toLowerCase()}@example.test`,
			kind: "individual",
			createdBy,
		});
		await db.insert(s.propertyRelationships).values({
			id: randomUUID(),
			propertyId,
			personId,
			role: "owner",
			residence: "resident",
			startsOn: "2020-01-01",
			createdBy,
		});
		if (electronic !== null)
			await db.insert(s.contactChoices).values({
				personId,
				revision: 1,
				electronic,
				emailNotice: electronic,
				optionalNews: electronic,
				postal: !electronic,
				shareEmail: false,
				shareName: false,
				sharePhone: false,
				shareAddress: false,
				createdBy,
			});
	}
});
afterAll(async () => {
	closeApplicationEmail();
	vi.unstubAllEnvs();
	await server.close();
	await scratch.drop();
});

async function release(
	kind: "official" | "news",
	title: string,
	channels: string[],
	by = secretary,
) {
	await update(db, secretary, {
		action: "draft",
		kind,
		title,
		body: "The water is off on Tuesday.",
		audience: "owners",
		section: "",
		pinned: false,
		urgent: false,
		startsAt: new Date(Date.now() - 60000).toISOString(),
		expiresAt: new Date(Date.now() + day).toISOString(),
		meetingId: "",
	});
	const view = await desk(db, secretary);
	const id = view.drafts.find((row) => row.title === title)?.id ?? "";
	const reach = view.reach.find((row) => row.id === id);
	await update(db, by, { action: "approve", id, channels, mailboxId: "" });
	await plan(db);
	while (await dispatch(db)) {}
	const rows = (await desk(db, secretary)).deliveries.filter(
		(row) => row.noticeId === id,
	);
	return {
		id,
		reach,
		rows,
		outcome: Object.fromEntries(rows.map((row) => [row.name, row.status])),
	};
}

it("sends an official notice with nothing recorded first, holds limited mail and prints the rest", async () => {
	const { id, reach, rows, outcome } = await release("official", "Water", [
		"email",
		"post",
	]);
	expect(reach).toMatchObject({ email: 2, held: 1, rest: 2 });
	expect(outcome).toEqual({
		Ada: "sent",
		Ben: "restricted",
		Cora: "postal",
		Dan: "postal",
	});
	// The restriction of the installation stands, whatever the board picks.
	expect(server.envelopes).toEqual([["ada@example.test"]]);
	const held = await db
		.select()
		.from(s.heldMail)
		.where(eq(s.heldMail.kind, "announcement"));
	expect(held.map((row) => row.recipients)).toEqual([["ben@example.test"]]);
	// The portal was not picked.
	expect(await feed(db, secretary)).toEqual([]);

	const letters = await mailing(db, secretary, id);
	const pages = Buffer.from(letters ?? [])
		.toString("latin1")
		.match(/\/Type \/Page\b/g);
	expect(pages).toHaveLength(2);
	expect(await mailing(db, clerk, id)).toBeNull();

	const ids = rows.filter((row) => row.address).map((row) => row.id);
	expect(ids).toHaveLength(2);
	await expect(update(db, clerk, { action: "mailed", ids })).rejects.toThrow();
	await update(db, secretary, { action: "mailed", ids });
	expect(await mailing(db, secretary, id)).toBeNull();
	const mailed = await db
		.select()
		.from(s.noticeDeliveries)
		.where(eq(s.noticeDeliveries.status, "mailed"));
	expect(mailed.map((row) => row.mailedBy)).toEqual([
		secretary.userId,
		secretary.userId,
	]);
});

it("goes only the ways the sender picks", async () => {
	expect((await release("news", "Picnic", ["post"])).outcome).toEqual({
		Ada: "postal",
		Ben: "postal",
		Cora: "postal",
		Dan: "postal",
	});
	expect((await release("official", "Gate", ["email"])).outcome).toEqual({
		Ada: "sent",
		Ben: "restricted",
		Cora: "skipped",
		Dan: "skipped",
	});
	expect((await release("official", "Hedge", ["portal"])).rows).toEqual([]);
});

it("needs the right to send for anything beyond the portal", async () => {
	await expect(release("official", "Roof", ["email"], clerk)).rejects.toThrow();
	await expect(release("official", "Fence", [])).rejects.toThrow();
	expect((await release("news", "Paint", ["portal"], clerk)).rows).toEqual([]);
});
