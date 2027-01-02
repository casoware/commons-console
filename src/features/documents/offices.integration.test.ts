import { randomUUID } from "node:crypto";
import { mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { and, eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import * as s from "#/db/schema";
import { scratchDatabase } from "#/db/testing";
import { referenceTo } from "#/features/references/testing";
import { createPrivateFiles } from "#/lib/private-files.server";
import { createDocuments, type DocumentActor } from "./documents.server";
import { visibleVersion } from "./publications.server";

const scratch = scratchDatabase("document_offices");
const db = drizzle(scratch.pool, { schema: s });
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
			new Request(
				`https://example.test/api/documents?ref=${await referenceTo(db, id)}`,
			),
		)
	).status;
// As somebody confirms it on the screen.
async function publish(
	actor: DocumentActor,
	documentId: string,
	audience: "public" | "member" | "board",
) {
	const input = { audience, documentIds: [documentId] };
	const { digest } = await library.review(actor, input);
	return library.open(actor, { ...input, digest });
}
// A release from before the tree, which nobody can make any more.
async function earlier(
	by: string,
	versionId: string,
	audience: "board" | "committee" | "officer",
	audienceOfficeId?: string,
) {
	const [row] = await db
		.insert(s.documentReleases)
		.values({
			versionId,
			audience,
			audienceOfficeId,
			approvedBy: by,
			publishedAt: new Date(),
			publishedBy: by,
		})
		.returning({ id: s.documentReleases.id });
	return row.id;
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
		await scratch.create();
		await migrate(db, { migrationsFolder: "drizzle" });
		library = createDocuments(db, createPrivateFiles(["documents"], directory));
	});
	afterAll(async () => {
		try {
			await scratch.drop();
		} finally {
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
		const wrong = await earlier(first.userId, draft.versionId, "officer");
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
			await expect(publish(former, draft.documentId, "public")).rejects.toThrow(
				"as you act now",
			);
			await expect(
				library.share(former, { action: "withdraw", releaseId: wrong }),
			).rejects.toThrow("as you act now");
		}

		const second = await appoint(secretary);
		await library.share(second, { action: "withdraw", releaseId: wrong });
		await save(second, "successor.txt", append(draft.documentId));
		expect(await open(second, draft.versionId)).toBe(200);
		const { rows } = await library.list(second, {
			page: 0,
			documentId: draft.documentId,
		});
		expect(rows).toHaveLength(2);
		// The document keeps its name. The version has that of its own file.
		expect(rows[0]).toMatchObject({
			name: "predecessor.txt",
			fileName: "successor.txt",
			author: "Test, Secretary",
			canAppend: true,
			canPublish: true,
		});
		const [withdrawn] = await db
			.select()
			.from(s.documentReleases)
			.where(eq(s.documentReleases.id, wrong));
		expect(withdrawn).toMatchObject({
			approvedBy: first.userId,
			publishedBy: first.userId,
			withdrawnBy: second.userId,
			withdrawnOfficeId: secretary,
		});
	});

	it("opens every document to the board and its parts of the work to each right", async () => {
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
		const keyholder = await appoint(await office("Keyholder", "officer"));
		const own = await save(treasurer, "confidential.txt");
		for (const actor of [treasurer, clerk, editor, reader, director]) {
			expect(await open(actor, own.versionId)).toBe(200);
			expect(await trace(actor, "confidential.txt")).toMatchObject({
				found: 1,
				listed: true,
			});
		}
		// An office without a right to documents has none.
		expect(await open(keyholder, own.versionId)).toBe(404);
		for (const actor of [clerk, director])
			await save(actor, "confidential.txt", append(own.documentId));
		for (const actor of [editor, reader])
			expect(
				(
					await library.handle(
						actor,
						upload("confidential.txt", append(own.documentId)),
					)
				).status,
			).toBe(404);
		for (const actor of [clerk, reader])
			await expect(publish(actor, own.documentId, "member")).rejects.toThrow(
				"as you act now",
			);
		await publish(editor, own.documentId, "member");
		await publish(director, own.documentId, "board");

		const before = await readdir(directory);
		const nobody = await account();
		for (const actor of [nobody, reader])
			expect((await library.handle(actor, upload("outside.txt"))).status).toBe(
				403,
			);
		expect(await readdir(directory)).toEqual(before);
		expect(await library.index(editor)).toMatchObject([
			{ path: "confidential.txt", version: 3 },
			{ path: "predecessor.txt" },
		]);
		expect(await library.index(reader)).toEqual([]);
	});

	it("keeps committees to what they added and to earlier releases", async () => {
		const secretary = await appoint(
			await office("Recorder", "officer", "correct", "publish"),
		);
		const garden = await appoint(
			await office("Garden", "committee", "view", "correct"),
		);
		const design = await appoint(await office("Design", "committee", "view"));
		const president = await appoint(
			await office("President", "officer", "view"),
		);
		const readers = async (versionId: string) =>
			Promise.all(
				[garden, design, president].map(
					async (actor) => (await open(actor, versionId)) === 200,
				),
			);
		const committee = await save(secretary, "planting.txt");
		expect(await readers(committee.versionId)).toEqual([false, false, true]);
		await earlier(
			secretary.userId,
			committee.versionId,
			"committee",
			garden.officeId,
		);
		expect(await readers(committee.versionId)).toEqual([true, false, true]);
		expect(await trace(design, "planting.txt")).toMatchObject({
			found: 0,
			listed: false,
		});
		const all = await save(secretary, "everyone.txt");
		await earlier(secretary.userId, all.versionId, "committee");
		expect(await readers(all.versionId)).toEqual([true, true, true]);
		const officers = await save(secretary, "contract.txt");
		await earlier(secretary.userId, officers.versionId, "officer");
		expect(await readers(officers.versionId)).toEqual([false, false, true]);
		const [shown] = (
			await library.list(garden, { page: 0, query: "planting.txt" })
		).rows;
		expect(shown.history[0].office).toBe("Garden");
		expect(shown).toMatchObject({ author: null, managed: false });
		// A committee adds its own documents and changes no others.
		const plan = await save(garden, "beds.txt");
		expect(await readers(plan.versionId)).toEqual([true, false, true]);
		await save(garden, "beds.txt", append(plan.documentId));
		expect(
			(
				await library.handle(
					garden,
					upload("planting.txt", append(committee.documentId)),
				)
			).status,
		).toBe(404);
		// A name that is taken by something it cannot see says nothing about it.
		const hidden = await save(secretary, "secret plan.txt");
		const same = await save(garden, "secret plan.txt");
		expect(same.documentId).not.toBe(hidden.documentId);
		// Personal context does not carry the committee's reading.
		expect(await open(await asSelf(garden), committee.versionId)).toBe(404);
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
		await publish(secretary, rules.documentId, "member");
		const notice = await save(secretary, "notice.txt");
		await publish(secretary, notice.documentId, "public");
		const draft = await save(secretary, "draft.txt");
		expect(await open(member, rules.versionId)).toBe(200);
		// Members are part of the public, also while visitors are kept out.
		expect((await library.list(member, { page: 0 })).total).toBe(2);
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
