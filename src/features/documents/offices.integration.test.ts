import { randomUUID } from "node:crypto";
import { mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { and, eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import * as s from "#/db/schema";
import { env } from "#/env";
import { createPrivateFiles } from "#/lib/private-files.server";
import { createDocuments, type DocumentActor } from "./documents.server";
import { visibleVersion } from "./publications.server";

const name = `document_offices_${randomUUID().replaceAll("-", "")}`;
const admin = new pg.Pool({ connectionString: env.DATABASE_URL });
const url = new URL(env.DATABASE_URL);
url.pathname = `/${name}`;
const pool = new pg.Pool({ connectionString: url.href });
const db = drizzle(pool, { schema: s });
const soon = () => new Date(Date.now() + 300000);
let directory: string;
let library: ReturnType<typeof createDocuments>;

async function account(): Promise<DocumentActor> {
	const actor = { userId: randomUUID(), sessionId: randomUUID() };
	await db.insert(s.user).values({
		id: actor.userId,
		name: "Test",
		email: `${actor.userId}@example.test`,
		emailVerified: true,
		twoFactorEnabled: true,
	});
	await db.insert(s.session).values({
		id: actor.sessionId,
		userId: actor.userId,
		token: randomUUID(),
		expiresAt: soon(),
		factorVerified: true,
	});
	return actor;
}
async function office(
	title: string,
	kind: "officer" | "committee",
	...actions: string[]
) {
	const [row] = await db.insert(s.offices).values({ title, kind }).returning();
	for (const action of actions)
		await db.insert(s.accessGrants).values({
			officeId: row.id,
			role: kind,
			action: `documents.${action}`,
		});
	return row.id;
}
// A person acting in an office, by a term that lasts until it is ended.
async function appoint(officeId: string, person?: DocumentActor) {
	const actor = person ?? (await account());
	await db
		.insert(s.officeTerms)
		.values({ officeId, userId: actor.userId, endsAt: soon() });
	await db
		.insert(s.sessionOffice)
		.values({ officeId, sessionId: actor.sessionId })
		.onConflictDoUpdate({
			target: s.sessionOffice.sessionId,
			set: { officeId },
		});
	return { ...actor, officeId };
}
const endTerm = (actor: DocumentActor & { officeId: string }) =>
	db
		.update(s.officeTerms)
		.set({ revokedAt: new Date() })
		.where(
			and(
				eq(s.officeTerms.userId, actor.userId),
				eq(s.officeTerms.officeId, actor.officeId),
			),
		);
async function asSelf({ userId, sessionId }: DocumentActor) {
	await db
		.delete(s.sessionOffice)
		.where(eq(s.sessionOffice.sessionId, sessionId));
	return { userId, sessionId };
}
function upload(file: string, headers: Record<string, string> = {}) {
	return new Request("https://example.test/api/documents", {
		method: "POST",
		body: file,
		headers: { "X-File-Name": file, ...headers },
	});
}
async function save(
	actor: DocumentActor,
	file: string,
	headers?: Record<string, string>,
) {
	const response = await library.handle(actor, upload(file, headers));
	expect(response.status).toBe(201);
	return (await response.json()) as { documentId: string; versionId: string };
}
const append = (documentId: string) => ({ "X-Document-Id": documentId });
const open = async (actor: DocumentActor | null, id: string) =>
	(
		await library.handle(
			actor,
			new Request(`https://example.test/api/documents?version=${id}`),
		)
	).status;
async function publish(
	actor: DocumentActor,
	versionId: string,
	audience: string,
	officeId?: string,
) {
	const releaseId = await library.release(actor, {
		action: "approve",
		versionId,
		audience,
		officeId,
		email: "",
	});
	await library.release(actor, { action: "publish", versionId, releaseId });
	return releaseId;
}
// Everything a reader could learn about a document without opening it.
async function trace(actor: DocumentActor | null, file: string) {
	const found = await library.list(actor, { page: 0, query: file });
	const whole = await library.list(actor, { page: 0 });
	return {
		found: found.total,
		listed: JSON.stringify([found, whole]).includes(file),
		total: whole.total,
	};
}

describe("documents kept by offices", () => {
	beforeAll(async () => {
		directory = await mkdtemp(join(tmpdir(), "document-offices-"));
		await admin.query(`CREATE DATABASE "${name}"`);
		await migrate(db, { migrationsFolder: "drizzle" });
		library = createDocuments(db, createPrivateFiles(["documents"], directory));
	});
	afterAll(async () => {
		try {
			await pool.end();
			await admin.query(`DROP DATABASE IF EXISTS "${name}"`);
		} finally {
			await admin.end();
			await rm(directory, { recursive: true, force: true });
		}
	});

	it("passes a document to the successor and ends the predecessor's access", async () => {
		const secretary = await office(
			"Secretary",
			"officer",
			"view",
			"correct",
			"publish",
			"export",
		);
		const first = await appoint(secretary);
		const draft = await save(first, "predecessor.txt");
		const wrong = await publish(first, draft.versionId, "officer");
		expect(await trace(first, "predecessor.txt")).toEqual({
			found: 1,
			listed: true,
			total: 1,
		});
		await endTerm(first);

		// The login still works, in the old office and as a person.
		for (const former of [first, await asSelf(first)]) {
			expect(await open(former, draft.versionId)).toBe(404);
			expect(
				(
					await library.handle(
						former,
						upload("late.txt", append(draft.documentId)),
					)
				).status,
			).toBe(404);
			expect((await library.handle(former, upload("new.txt"))).status).toBe(
				403,
			);
			expect(await trace(former, "predecessor.txt")).toEqual({
				found: 0,
				listed: false,
				total: 0,
			});
			await expect(
				publish(former, draft.versionId, "public"),
			).rejects.toThrow();
			await expect(
				library.release(former, {
					action: "withdraw",
					versionId: draft.versionId,
					releaseId: wrong,
				}),
			).rejects.toThrow("no longer publish or withdraw");
		}

		const second = await appoint(secretary);
		await library.release(second, {
			action: "withdraw",
			versionId: draft.versionId,
			releaseId: wrong,
		});
		const revised = await save(
			second,
			"successor.txt",
			append(draft.documentId),
		);
		await publish(second, revised.versionId, "officer");
		expect(await open(second, draft.versionId)).toBe(200);
		const { rows } = await library.list(second, {
			page: 0,
			documentId: draft.documentId,
		});
		expect(rows).toHaveLength(2);
		expect(rows[0]).toMatchObject({
			keeper: "Secretary",
			author: "Test, Secretary",
			canAppend: true,
			canPublish: true,
		});
		const versions = await db
			.select()
			.from(s.documentVersions)
			.where(eq(s.documentVersions.documentId, draft.documentId))
			.orderBy(s.documentVersions.version);
		expect(versions.map((v) => [v.createdBy, v.officeId])).toEqual([
			[first.userId, secretary],
			[second.userId, secretary],
		]);
		const [withdrawn] = await db
			.select()
			.from(s.documentReleases)
			.where(eq(s.documentReleases.id, wrong));
		expect(withdrawn).toMatchObject({
			approvedBy: first.userId,
			publishedBy: first.userId,
			withdrawnBy: second.userId,
			approvedOfficeId: secretary,
			publishedOfficeId: secretary,
			withdrawnOfficeId: secretary,
		});
	});

	it("separates the offices that manage documents, and the parts of that work", async () => {
		const treasurer = await appoint(
			await office("Treasurer", "officer", "view", "correct", "publish"),
		);
		const clerk = await appoint(
			await office("Clerk", "officer", "view", "correct"),
		);
		const editor = await appoint(
			await office("Publisher", "officer", "publish", "export"),
		);
		const reader = await appoint(await office("Reader", "officer", "view"));
		const director = await account();
		for (const action of ["view", "correct", "publish"])
			await db.insert(s.accessGrants).values({
				userId: director.userId,
				role: "board",
				action: `documents.${action}`,
			});
		const own = await save(treasurer, "confidential.txt");
		expect(await trace(treasurer, "confidential.txt")).toMatchObject({
			found: 1,
			listed: true,
		});
		for (const actor of [clerk, editor, reader, director]) {
			expect(await open(actor, own.versionId)).toBe(404);
			expect(await trace(actor, "confidential.txt")).toMatchObject({
				found: 0,
				listed: false,
			});
			expect(
				(
					await library.handle(
						actor,
						upload("intrusion.txt", append(own.documentId)),
					)
				).status,
			).toBe(404);
			await expect(publish(actor, own.versionId, "public")).rejects.toThrow();
		}
		// The same draft in the shared library: each right opens its own part.
		const common = await save(treasurer, "common.txt", {
			"X-Owning-Office": "shared",
		});
		for (const actor of [clerk, editor, director])
			expect(await open(actor, common.versionId)).toBe(200);
		expect(await open(reader, common.versionId)).toBe(404);
		await save(clerk, "common.txt", append(common.documentId));
		await expect(publish(clerk, common.versionId, "board")).rejects.toThrow();
		expect(
			(
				await library.handle(
					editor,
					upload("common.txt", append(common.documentId)),
				)
			).status,
		).toBe(404);
		await publish(editor, common.versionId, "board");
		await save(director, "common.txt", append(common.documentId));
		// Exports carry the same rows as the list.
		const exported = await library.list(editor, { page: 0 }, true);
		expect(JSON.stringify(exported)).not.toContain("confidential");
		expect(exported.total).toBe(1);

		const before = await readdir(directory);
		const nobody = await account();
		expect((await library.handle(nobody, upload("outside.txt"))).status).toBe(
			403,
		);
		expect((await library.handle(reader, upload("outside.txt"))).status).toBe(
			403,
		);
		// An office that cannot manage documents cannot be made to keep one.
		expect(
			(
				await library.handle(
					clerk,
					upload("lost.txt", { "X-Owning-Office": reader.officeId }),
				)
			).status,
		).toBe(400);
		expect(await readdir(directory)).toEqual(before);
	});

	it("releases to one committee or office, or to all of them", async () => {
		const secretary = await appoint(
			await office("Recorder", "officer", "correct", "publish"),
		);
		const garden = await appoint(await office("Garden", "committee", "view"));
		const design = await appoint(await office("Design", "committee", "view"));
		const president = await appoint(
			await office("President", "officer", "view"),
		);
		const deputy = await appoint(await office("Deputy", "officer", "view"));
		const readers = async (versionId: string) =>
			Promise.all(
				[garden, design, president, deputy].map(
					async (actor) => (await open(actor, versionId)) === 200,
				),
			);
		const committee = await save(secretary, "planting.txt");
		await publish(secretary, committee.versionId, "committee", garden.officeId);
		expect(await readers(committee.versionId)).toEqual([
			true,
			false,
			false,
			false,
		]);
		expect(await trace(garden, "planting.txt")).toMatchObject({
			found: 1,
			listed: true,
		});
		for (const actor of [design, president])
			expect(await trace(actor, "planting.txt")).toMatchObject({
				found: 0,
				listed: false,
			});
		const officer = await save(secretary, "contract.txt");
		await publish(secretary, officer.versionId, "officer", president.officeId);
		expect(await readers(officer.versionId)).toEqual([
			false,
			false,
			true,
			false,
		]);
		const all = await save(secretary, "everyone.txt");
		await publish(secretary, all.versionId, "committee");
		expect(await readers(all.versionId)).toEqual([true, true, false, false]);
		await publish(secretary, all.versionId, "officer");
		expect(await readers(all.versionId)).toEqual([true, true, true, true]);
		// A release names its office, and the office must match the audience.
		const [shown] = (
			await library.list(garden, { page: 0, query: "planting.txt" })
		).rows;
		expect(shown.history[0].office).toBe("Garden");
		expect(shown).toMatchObject({ keeper: null, author: null, managed: false });
		await expect(
			publish(secretary, all.versionId, "committee", president.officeId),
		).rejects.toThrow("Choose an office or committee");
		// Personal context does not carry the committee's reading.
		expect(await open(await asSelf(garden), committee.versionId)).toBe(404);
	});

	it("lets another publishing office stop a public or member release only", async () => {
		const keeper = await appoint(
			await office("Webmaster", "officer", "correct", "publish"),
		);
		const rescuer = await appoint(
			await office("Vice president", "officer", "view", "publish"),
		);
		const clerk = await appoint(
			await office("Assistant", "officer", "view", "correct"),
		);
		const director = await account();
		await db.insert(s.accessGrants).values({
			userId: director.userId,
			role: "board",
			action: "documents.publish",
		});
		const { documentId, versionId } = await save(keeper, "mistake.txt");
		const releases: Record<string, string> = {};
		for (const audience of ["public", "member", "board", "officer"])
			releases[audience] = await publish(keeper, versionId, audience);
		const pending = await library.release(keeper, {
			action: "approve",
			versionId,
			audience: "committee",
			email: "",
		});
		const draft = await save(keeper, "hidden.txt", append(documentId));
		const stop = (actor: DocumentActor, releaseId: string, reason?: string) =>
			library.release(actor, {
				action: "withdraw",
				versionId,
				releaseId,
				reason,
			});
		const listed = await library.openReleases(rescuer, {
			page: 0,
			query: "mistake",
		});
		expect(listed.rows.map((row) => row.audience).sort()).toEqual([
			"member",
			"public",
		]);
		expect(listed.total).toBe(2);
		expect(
			(await library.openReleases(rescuer, { page: 0, query: "hidden" })).total,
		).toBe(0);
		for (const actor of [clerk, director, keeper]) {
			expect(
				(await library.openReleases(actor, { page: 0, query: "mistake" }))
					.total,
			).toBe(0);
		}
		for (const actor of [clerk, director])
			await expect(stop(actor, releases.public, "Wrong file")).rejects.toThrow(
				"no longer publish or withdraw",
			);
		// A narrower release or an unpublished approval stays with its office.
		for (const id of [releases.board, releases.officer, pending])
			await expect(stop(rescuer, id, "Wrong file")).rejects.toThrow(
				"no longer publish or withdraw",
			);
		await expect(stop(rescuer, releases.public)).rejects.toThrow(
			"Give a reason",
		);
		await expect(stop(rescuer, releases.public, "  ")).rejects.toThrow();
		await stop(rescuer, releases.public, "Names a resident");
		await expect(
			stop(rescuer, releases.public, "Names a resident"),
		).rejects.toThrow();
		await stop(rescuer, releases.member, "Names a resident");

		// It gained nothing else.
		expect(await open(rescuer, draft.versionId)).toBe(404);
		expect(await trace(rescuer, "hidden.txt")).toMatchObject({
			found: 0,
			listed: false,
		});
		expect(
			(await library.handle(rescuer, upload("fixed.txt", append(documentId))))
				.status,
		).toBe(404);
		await expect(publish(rescuer, versionId, "public")).rejects.toThrow();
		await expect(
			library.release(rescuer, {
				action: "publish",
				versionId,
				releaseId: pending,
			}),
		).rejects.toThrow();

		// The keeping office sees who stopped it and why, and may publish again.
		const [row] = (await library.list(keeper, { page: 0, query: "hidden.txt" }))
			.rows;
		expect(row.stopped).toHaveLength(2);
		expect(row.stopped[0]).toMatchObject({
			version: 1,
			withdrawer: "Test, Vice president",
			reason: "Names a resident",
		});
		const reader = (
			await library.list(rescuer, { page: 0, query: "mistake.txt" })
		).rows[0];
		expect(JSON.stringify(reader)).not.toContain("Names a resident");
		const [event] = await db
			.select()
			.from(s.auditEvents)
			.where(
				and(
					eq(s.auditEvents.action, "document.withdraw"),
					eq(s.auditEvents.subjectId, releases.public),
				),
			);
		expect(event).toMatchObject({
			actorId: rescuer.userId,
			metadata: {
				versionId,
				officeId: rescuer.officeId,
				keeperId: keeper.officeId,
				reason: "Names a resident",
			},
		});
		const again = await publish(keeper, versionId, "public");
		expect(
			(await library.openReleases(rescuer, { page: 0, query: "mistake" }))
				.total,
		).toBe(1);
		await endTerm(rescuer);
		expect(
			(await library.openReleases(rescuer, { page: 0, query: "mistake" }))
				.total,
		).toBe(0);
		await expect(stop(rescuer, again, "Too late")).rejects.toThrow();
		await stop(keeper, again);
	});

	it("keeps member and public releases open to their audience", async () => {
		const secretary = await appoint(
			await office("Archivist", "officer", "correct", "publish"),
		);
		const member = await account();
		const [propertyId, personId, relationshipId] = [
			randomUUID(),
			randomUUID(),
			randomUUID(),
		];
		const createdBy = secretary.userId;
		await db.insert(s.properties).values({
			id: propertyId,
			streetAddress: "1 Sample Way",
			lotId: "1",
			status: "active",
			createdBy,
		});
		await db
			.insert(s.people)
			.values({ id: personId, name: "Sample", kind: "individual", createdBy });
		await db.insert(s.propertyRelationships).values({
			id: relationshipId,
			propertyId,
			personId,
			startsOn: "2000-01-01",
			role: "owner",
			residence: "resident",
			createdBy,
		});
		const [home] = await db
			.insert(s.accessGrants)
			.values(
				["home.view", "documents.view"].map((action) => ({
					action,
					role: "owner",
					userId: member.userId,
					propertyId,
				})),
			)
			.returning();
		await db.insert(s.invitations).values({
			relationshipId,
			grantId: home.id,
			createdBy,
			email: `${member.userId}@example.test`,
			userId: member.userId,
			claimedAt: new Date(),
			approvedAt: new Date(),
			approvedBy: createdBy,
			expiresOn: "2099-01-01",
		});
		const rules = await save(secretary, "rules.txt");
		await publish(secretary, rules.versionId, "member");
		const notice = await save(secretary, "notice.txt");
		await publish(secretary, notice.versionId, "public");
		const draft = await save(secretary, "draft.txt");
		expect(await open(member, rules.versionId)).toBe(200);
		expect((await library.list(member, { page: 0 })).total).toBe(1);
		expect(await open(member, draft.versionId)).toBe(404);
		expect((await library.handle(member, upload("mine.txt"))).status).toBe(403);
		expect(await open(null, notice.versionId)).toBe(401);
		const [site] = await db
			.insert(s.accessGrants)
			.values({ role: "visitor", action: "site.view" })
			.returning();
		expect(await open(null, notice.versionId)).toBe(200);
		expect(await open(null, rules.versionId)).toBe(401);
		const listed = await library.list(null, { page: 0 });
		expect(listed.total).toBe(1);
		expect(listed.rows[0].versionId).toBe(notice.versionId);
		expect(await trace(null, "draft.txt")).toMatchObject({
			found: 0,
			listed: false,
		});
		await db.delete(s.accessGrants).where(eq(s.accessGrants.id, site.id));
	});

	it("lets only an administrator move a document, and records it", async () => {
		const keeper = await appoint(
			await office("Retired office", "officer", "correct", "publish"),
		);
		const heir = await appoint(
			await office("Heir", "officer", "correct", "publish"),
		);
		const bystander = await office("Bystander", "committee", "view");
		const administrator = await account();
		await db.insert(s.accessGrants).values({
			userId: administrator.userId,
			role: "administrator",
			action: "access.manage",
		});
		const { documentId, versionId } = await save(keeper, "orphan.txt");
		const move = (actor: DocumentActor, officeId: string | null) =>
			library.reassign(actor, { documentIds: [documentId], officeId });
		for (const actor of [keeper, heir]) {
			await expect(move(actor, heir.officeId)).rejects.toThrow(
				"Only an administrator",
			);
			expect(await library.keepers(actor, { page: 0 })).toMatchObject({
				rows: [],
				total: 0,
			});
			expect((await library.options(actor)).assign).toBe(false);
		}
		await endTerm(keeper);
		const stranded = await library.keepers(administrator, {
			page: 0,
			office: "unattended",
			query: "ORPHAN",
		});
		expect(stranded.rows).toEqual([
			{
				documentId,
				name: "orphan.txt",
				author: "Test",
				held: false,
				office: "Retired office",
				unattended: true,
			},
		]);
		// The administrator sees where it is kept, and cannot open it.
		expect(await open(administrator, versionId)).toBe(404);
		await expect(move(administrator, bystander)).rejects.toThrow(
			"no right to manage documents",
		);
		expect(await move(administrator, heir.officeId)).toBe(1);
		expect(await move(administrator, heir.officeId)).toBe(0);
		expect(await open(heir, versionId)).toBe(200);
		await save(heir, "orphan.txt", append(documentId));
		expect(await move(administrator, null)).toBe(1);
		const events = await db
			.select()
			.from(s.auditEvents)
			.where(eq(s.auditEvents.action, "document.reassign"))
			.orderBy(s.auditEvents.createdAt);
		expect(events.map((e) => [e.actorId, e.subjectId, e.metadata])).toEqual([
			[
				administrator.userId,
				documentId,
				{ from: keeper.officeId, to: heir.officeId, officeId: null },
			],
			[
				administrator.userId,
				documentId,
				{ from: heir.officeId, to: null, officeId: null },
			],
		]);
	});

	it("gives other features the same answer as the library", async () => {
		const keeper = await appoint(
			await office("Evidence", "officer", "correct"),
		);
		const outsider = await account();
		const { versionId } = await save(keeper, "evidence.txt");
		const names = (actor: DocumentActor | null) =>
			db
				.select({ name: s.documentVersions.name })
				.from(s.documentVersions)
				.where(
					and(eq(s.documentVersions.id, versionId), visibleVersion(actor)),
				);
		expect(await names(keeper)).toHaveLength(1);
		expect(await names(outsider)).toHaveLength(0);
		expect(await names(null)).toHaveLength(0);
		await endTerm(keeper);
		expect(await names(keeper)).toHaveLength(0);
	});
});
