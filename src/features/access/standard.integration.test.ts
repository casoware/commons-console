import { randomUUID } from "node:crypto";
import { and, eq, isNull, ne, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import * as s from "#/db/schema";
import { scratchDatabase } from "#/db/testing";
import { visibleVersion } from "../documents/publications.server";
import { readable } from "../meetings/meetings.server";
import { today } from "../properties/access.server";
import { resident } from "../properties/households.server";
import { createRegister as createRoster } from "../properties/register.server";
import { updateHousehold } from "../properties/residents.server";
import { confirmSale, previewSale } from "../properties/transfer.server";
import { eligible } from "../site/site.server";
import { proxyRight } from "../voting/rights.server";
import { type Actor, can } from "./access.server";
import { createRegister } from "./register.server";

const scratch = scratchDatabase("rights");
const db = drizzle(scratch.pool, { schema: s });
const register = createRegister(db);
const roster = createRoster(db);
const residentForm = ["resident forms.submit"];
const ownerSet = [
	"owner documents.view",
	"owner forms.submit",
	"owner home.view",
	"owner meetings.view",
	"owner voting.cast",
	"owner voting.proxy",
	...residentForm,
];
const tenantSet = [
	"resident documents.view",
	...residentForm,
	"resident home.view",
];

async function account() {
	const userId = randomUUID(),
		sessionId = randomUUID();
	await db.insert(s.user).values({
		id: userId,
		name: "Sample",
		email: `${userId}@example.test`,
		emailVerified: true,
		twoFactorEnabled: true,
	});
	await db.insert(s.session).values({
		id: sessionId,
		userId,
		token: randomUUID(),
		expiresAt: new Date(Date.now() + 600000),
		factorVerified: true,
	});
	return { userId, sessionId };
}
// Current rights by role and action, and never a grant that has run out.
async function held(who: Actor, propertyId: string) {
	const rows = await db
		.select({
			role: s.accessGrants.role,
			action: s.accessGrants.action,
			endsAt: s.accessGrants.endsAt,
		})
		.from(s.accessGrants)
		.where(
			and(
				eq(s.accessGrants.userId, who.userId),
				eq(s.accessGrants.propertyId, propertyId),
				isNull(s.accessGrants.revokedAt),
			),
		);
	return rows
		.filter((row) => !row.endsAt || row.endsAt > new Date())
		.map((row) => `${row.role} ${row.action}`)
		.sort();
}

describe("standard resident rights", () => {
	let manager: Actor;
	beforeAll(async () => {
		await scratch.create();
		await migrate(db, { migrationsFolder: "drizzle" });
		manager = await account();
		await db.insert(s.association).values({ administratorId: manager.userId });
		await db.insert(s.accessGrants).values(
			[
				"access.manage",
				"properties.view",
				"properties.correct",
				"properties.invite",
				"properties.approve",
				"properties.transfer",
				"accounting.view",
			].map((action) => ({
				role: "administrator",
				action,
				userId: manager.userId,
			})),
		);
		const createdBy = manager.userId,
			approvedBy = createdBy,
			publishedBy = createdBy,
			publishedAt = new Date(0),
			documentId = randomUUID(),
			versionId = randomUUID();
		await db
			.insert(s.documents)
			.values({ id: documentId, createdBy, currentVersion: 1 });
		await db.insert(s.documentVersions).values({
			id: versionId,
			documentId,
			version: 1,
			createdBy,
			storageKey: randomUUID(),
			name: "Members.pdf",
			contentType: "application/pdf",
			byteCount: 1,
			sha256: "0".repeat(64),
		});
		await db.insert(s.documentReleases).values({
			versionId,
			audience: "member",
			approvedBy,
			publishedAt,
			publishedBy,
		});
		await db.insert(s.meetings).values({
			title: "Members",
			kind: "annual",
			audience: "members",
			location: "Hall",
			agenda: "Agenda",
			startsAt: new Date(Date.now() + 3600000),
			endsAt: new Date(Date.now() + 7200000),
			approvedAt: new Date(),
			approvedBy,
			createdBy,
		});
		for (const audience of ["owner", "resident"] as const)
			await db.insert(s.publications).values({
				familyId: randomUUID(),
				revision: 1,
				section: "form",
				title: "Request",
				body: "",
				email: "",
				audience,
				fields: [],
				createdBy,
				reviewedAt: publishedAt,
				reviewedBy: createdBy,
				publishedAt,
				publishedBy,
			});
	});
	afterAll(async () => {
		await scratch.drop();
	});
	async function save(input: unknown) {
		const result = await roster.save(manager, input);
		if (!result.ok) throw new Error(result.message);
		return result.id;
	}
	const lot = (status = "active") =>
		save({
			action: "addProperty",
			lotId: randomUUID().slice(0, 8),
			streetAddress: "1 Sample Street",
			mailingAddress: "",
			section: "",
			status,
		});
	const person = (who?: Actor) =>
		save({
			action: "addPerson",
			name: "Sample",
			email: who ? `${who.userId}@example.test` : "",
			kind: "individual",
			phone: "",
			mailingAddress: "",
		});
	const link = (
		propertyId: string,
		personId: string,
		role = "owner",
		more: Record<string, string> = {},
	) =>
		save({
			action: "addRelationship",
			propertyId,
			personId,
			role,
			representsId: "",
			documentVersionId: "",
			startsOn: "2001-01-01",
			endsOn: "",
			residence: "unknown",
			...more,
		});
	async function claim(who: Actor, propertyId: string, relationshipId: string) {
		const invited = await updateHousehold(
			db,
			manager,
			{
				action: "invite",
				propertyId,
				relationshipId,
				expiresOn: "2100-01-01",
			},
			async () => {},
		);
		expect(invited.ok, invited.message).toBe(true);
		const invitationId = (await resident(db, who)).invitations[0].id;
		const claimed = await updateHousehold(
			db,
			who,
			{ action: "claim", invitationId },
			undefined,
			async () => {},
		);
		expect(claimed.ok, claimed.message).toBe(true);
		return invitationId;
	}
	const decide = (
		who: Actor,
		propertyId: string,
		invitationId: string,
		decision = "approve",
	) =>
		updateHousehold(
			db,
			who,
			{ action: "decide", decision, invitationId, propertyId },
			undefined,
			async () => {},
		);
	async function approve(
		who: Actor,
		propertyId: string,
		relationshipId: string,
	) {
		const id = await claim(who, propertyId, relationshipId);
		const result = await decide(manager, propertyId, id);
		expect(result.ok, result.message).toBe(true);
		return id;
	}
	const passes = async (predicate: ReturnType<typeof can>) =>
		(await db.select({ ok: predicate }).from(s.user).limit(1))[0].ok;
	const count = async (rows: Promise<unknown[]>) => (await rows).length;
	// What the person's own pages list under each feature's published rules.
	const sees = async (who: Actor) => ({
		documents: await count(
			db
				.select({ id: s.documentVersions.id })
				.from(s.documentVersions)
				.where(visibleVersion(who)),
		),
		meetings: await count(
			db.select({ id: s.meetings.id }).from(s.meetings).where(readable(who)),
		),
		forms: (
			await db
				.select({ audience: s.publications.audience })
				.from(s.publications)
				.where(eligible(who))
		)
			.map((row) => row.audience)
			.sort(),
		proxy: await passes(proxyRight(who)),
	});
	// Leaves an approval as it stood when only the home right came with it.
	const strip = (who: Actor) =>
		db
			.delete(s.accessGrants)
			.where(
				and(
					eq(s.accessGrants.userId, who.userId),
					ne(s.accessGrants.action, "home.view"),
				),
			);
	const everything = {
		documents: 1,
		meetings: 1,
		forms: ["owner", "resident"],
		proxy: true,
	};
	const nothing = { documents: 0, meetings: 0, forms: [], proxy: false };

	it("adds the owner set to the approved home only and refuses self-approval", async () => {
		const owner = await account(),
			a = await lot(),
			b = await lot(),
			endsOn = "2099-06-30";
		const id = await claim(
			owner,
			a,
			await link(a, await person(owner), "owner", { endsOn }),
		);
		await db.insert(s.accessGrants).values(
			["properties.view", "properties.approve"].map((action) => ({
				role: "board",
				action,
				userId: owner.userId,
			})),
		);
		expect((await decide(owner, a, id)).ok).toBe(false);
		expect(await held(owner, a)).toEqual([]);
		expect(await sees(owner)).toEqual(nothing);
		expect((await decide(manager, a, id)).ok).toBe(true);
		expect(await held(owner, a)).toEqual(ownerSet);
		expect(await held(owner, b)).toEqual([]);
		expect(await sees(owner)).toEqual(everything);
		for (const action of ["home.view", "voting.cast"]) {
			expect(await passes(can(owner, action, { propertyId: a }))).toBe(true);
			expect(await passes(can(owner, action, { propertyId: b }))).toBe(false);
		}
		// The expected end stays with the relationship and limits no right.
		const ends = await db
			.selectDistinct({
				endsAt: s.accessGrants.endsAt,
				expectedEnd: s.accessGrants.expectedEnd,
			})
			.from(s.accessGrants)
			.where(eq(s.accessGrants.propertyId, a));
		expect(ends).toEqual([{ endsAt: null, expectedEnd: null }]);
	});
	it("gives a tenant no vote, proxy or members' meeting", async () => {
		const tenant = await account(),
			a = await lot();
		await approve(tenant, a, await link(a, await person(tenant), "tenant"));
		expect(await held(tenant, a)).toEqual(tenantSet);
		expect(await passes(can(tenant, "voting.cast", { propertyId: a }))).toBe(
			false,
		);
		expect(await sees(tenant)).toEqual({
			documents: 1,
			meetings: 0,
			forms: ["resident"],
			proxy: false,
		});
	});
	it("ends the whole set on revocation or an ended relationship and keeps another home", async () => {
		for (const way of ["revoke", "end"]) {
			const owner = await account(),
				a = await lot(),
				b = await lot(),
				personId = await person(owner),
				first = await link(a, personId);
			const id = await approve(owner, a, first);
			await approve(owner, b, await link(b, personId));
			if (way === "revoke")
				expect((await decide(manager, a, id, "revoke")).ok).toBe(true);
			else
				await save({
					action: "endRelationship",
					propertyId: a,
					relationshipId: first,
					endsOn: "2010-01-01",
				});
			expect(await held(owner, a)).toEqual([]);
			expect(await held(owner, b)).toEqual(ownerSet);
			expect(await sees(owner)).toEqual(everything);
		}
	});
	it("keeps the whole set past an expected end until somebody records the end", async () => {
		const owner = await account(),
			a = await lot(),
			relationshipId = await link(a, await person(owner));
		await approve(owner, a, relationshipId);
		const home = { propertyId: a, relationshipId };
		const later = { ...home, endsOn: "2099-01-01" };
		await expect(save({ action: "endRelationship", ...later })).rejects.toThrow(
			"Nothing ends by itself",
		);
		await expect(
			save({ action: "expectEnd", ...home, expectedEnd: "2020-01-01" }),
		).rejects.toThrow("Choose a day after today");
		await save({ action: "expectEnd", ...home, expectedEnd: "2099-01-01" });
		const [row] = await db
			.select({ endsOn: s.propertyRelationships.endsOn })
			.from(s.propertyRelationships)
			.where(
				and(
					eq(s.propertyRelationships.id, relationshipId),
					eq(s.propertyRelationships.expectedEnd, "2099-01-01"),
				),
			);
		expect(row).toEqual({ endsOn: null });
		// The day comes.
		await db
			.update(s.propertyRelationships)
			.set({ expectedEnd: "2020-01-01" })
			.where(eq(s.propertyRelationships.id, relationshipId));
		expect(await held(owner, a)).toEqual(ownerSet);
		expect(await passes(can(owner, "home.view", { propertyId: a }))).toBe(true);
		expect(await sees(owner)).toEqual(everything);
		// Today where the association is. In the evening the UTC day is tomorrow.
		const [{ day }] = await db
			.select({ day: sql<string>`${today}::text` })
			.from(sql`(values(1)) as clock`);
		await save({ action: "endRelationship", ...home, endsOn: day });
		expect(await held(owner, a)).toEqual([]);
		expect(await passes(can(owner, "home.view", { propertyId: a }))).toBe(
			false,
		);
	});
	it("keeps only what a second approval for the same home still carries", async () => {
		const both = await account(),
			a = await lot(),
			personId = await person(both),
			ownership = await link(a, personId);
		await approve(both, a, await link(a, personId, "occupant"));
		const id = await approve(both, a, ownership);
		expect(await held(both, a)).toEqual(
			[...new Set([...ownerSet, ...tenantSet]), "resident home.view"]
				.filter((key, i, all) => all.indexOf(key) === i)
				.sort(),
		);
		expect((await decide(manager, a, id, "revoke")).ok).toBe(true);
		expect(await held(both, a)).toEqual(tenantSet);
	});
	it("ends the sellers' set, and their representative's, when a transfer is confirmed", async () => {
		const seller = await account(),
			agent = await account(),
			buyer = await account(),
			a = await lot(),
			b = await lot(),
			sellerId = await person(seller),
			buyerId = await person(buyer),
			title = await link(a, sellerId);
		await approve(seller, a, title);
		// A co-seller who stays on as an occupant keeps only the occupant's set.
		const staying = await account(),
			stayingId = await person(staying),
			share = await link(a, stayingId);
		await approve(staying, a, share);
		await approve(staying, a, await link(a, stayingId, "occupant"));
		await approve(seller, b, await link(b, sellerId));
		await approve(
			agent,
			a,
			await link(a, await person(agent), "representative", {
				representsId: sellerId,
			}),
		);
		expect(await held(agent, a)).toEqual([
			"owner forms.submit",
			"resident documents.view",
			"resident forms.submit",
			"resident home.view",
			"resident meetings.view",
			"resident voting.cast",
			"resident voting.proxy",
		]);
		const review = await previewSale(db, manager, a);
		await confirmSale(
			db,
			manager,
			{
				propertyId: a,
				snapshot: review.snapshot,
				effective: "2024-01-01",
				sellers: [title, share],
				buyers: [buyerId],
				reason: "Recorded title",
				followup: "",
				welcome: "Welcome",
				expires: "2099-01-01",
				documents: [],
				confirmed: true,
			},
			async () => {},
		);
		expect(await held(seller, a)).toEqual([]);
		expect(await held(agent, a)).toEqual([]);
		expect(await held(staying, a)).toEqual(tenantSet);
		expect(await held(seller, b)).toEqual(ownerSet);
		expect(await held(buyer, a)).toEqual([]);
	});
	it("brings earlier approvals up to the set once, and no ended, unapproved or revoked right", async () => {
		const early = await account(),
			renter = await account(),
			gone = await account(),
			waiting = await account(),
			limited = await account(),
			[a, b, c, d, e] = [
				await lot(),
				await lot(),
				await lot(),
				await lot(),
				await lot(),
			];
		const base = await register.previewStandard(manager);
		expect(base?.total).toBe(0);
		await approve(early, a, await link(a, await person(early)));
		await approve(renter, b, await link(b, await person(renter), "tenant"));
		const ended = await link(c, await person(gone));
		await approve(gone, c, ended);
		await claim(waiting, d, await link(d, await person(waiting)));
		await approve(limited, e, await link(e, await person(limited)));
		for (const who of [early, renter, gone]) await strip(who);
		// An approval whose relationship ended without its grant being closed.
		await db
			.update(s.propertyRelationships)
			.set({ endsOn: "2010-01-01" })
			.where(eq(s.propertyRelationships.id, ended));
		const vote = (await register.read(manager))?.permissions.find(
			(g) => g.userId === limited.userId && g.action === "voting.cast",
		);
		expect(
			await register.apply(manager, {
				kind: "revoke",
				subject: "grant",
				id: vote?.id ?? "",
			}),
		).toBe(true);

		expect(await register.previewStandard(early)).toBeNull();
		await expect(register.applyStandard(early, 8)).rejects.toThrow();
		const preview = await register.previewStandard(manager);
		// Six for the owner and two for the tenant; the home right is present.
		expect(preview).toMatchObject({ total: 8, removed: 1 });
		expect(preview?.rights.reduce((sum, row) => sum + row.count, 0)).toBe(8);
		await expect(register.applyStandard(manager, 7)).rejects.toThrow(
			"Check the counts again",
		);
		expect(await held(early, a)).toEqual(["owner home.view"]);
		const audits = () =>
			count(
				db
					.select({ id: s.auditEvents.id })
					.from(s.auditEvents)
					.where(eq(s.auditEvents.action, "access.standard")),
			);
		const results = await Promise.allSettled([
			register.applyStandard(manager, 8),
			register.applyStandard(manager, 8),
		]);
		expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
		expect(await held(early, a)).toEqual(ownerSet);
		expect(await held(renter, b)).toEqual(tenantSet);
		expect(await held(gone, c)).toEqual(["owner home.view"]);
		expect(await held(waiting, d)).toEqual([]);
		expect(await held(limited, e)).not.toContain("owner voting.cast");
		expect(await audits()).toBe(2);
		expect((await register.previewStandard(manager))?.total).toBe(0);
		expect(await register.applyStandard(manager, 0)).toBe(0);
		expect(await audits()).toBe(2);
	});
	it("refuses a grant for an unknown or inactive property and an active duplicate", async () => {
		const { userId } = await account(),
			propertyId = await lot();
		const grant = {
			kind: "grant" as const,
			role: "owner" as const,
			actions: ["documents.view" as const],
			userId,
		};
		await expect(
			register.apply(manager, { ...grant, propertyId: randomUUID() }),
		).rejects.toThrow("not in the register");
		await expect(
			register.apply(manager, { ...grant, propertyId: await lot("inactive") }),
		).rejects.toThrow("inactive");
		const dated = { ...grant, propertyId, endsAt: "2090-01-01T00:00:00Z" };
		expect(await register.apply(manager, dated)).toBe(true);
		await expect(register.apply(manager, dated)).rejects.toThrow(
			"already granted",
		);
		// A longer period adds access, so it is not a duplicate.
		const open = { ...grant, propertyId };
		expect(await register.apply(manager, open)).toBe(true);
		await expect(register.apply(manager, open)).rejects.toThrow(
			"already granted",
		);
		await expect(register.apply(manager, dated)).rejects.toThrow(
			"already granted",
		);
	});
});
