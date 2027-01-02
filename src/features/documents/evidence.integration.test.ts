import { randomUUID } from "node:crypto";
import { mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { and, eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import * as s from "#/db/schema";
import { migratedDatabase } from "#/db/testing";
import { referenceTo } from "#/features/references/testing";
import { createPrivateFiles } from "#/lib/private-files.server";
import { createDocuments, type DocumentActor } from "./documents.server";
import { attach } from "./evidence.fixture";
import type { EvidenceKind } from "./input";
import {
	attachable,
	openEvidence,
	visibleVersion,
} from "./publications.server";

const scratch = migratedDatabase("document_evidence");
const { pool } = scratch;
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
async function publish(actor: DocumentActor, documentId: string) {
	const input = { audience: "member", documentIds: [documentId] };
	const { digest } = await library.review(actor, input);
	await library.open(actor, { ...input, digest });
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

async function allow(
	actor: DocumentActor,
	role: "board" | "administrator",
	...grants: (string | [action: string, propertyId: string])[]
) {
	const rows = await db
		.insert(s.accessGrants)
		.values(
			grants.map((grant) => ({
				userId: actor.userId,
				role,
				action: typeof grant === "string" ? grant : grant[0],
				propertyId: typeof grant === "string" ? null : grant[1],
			})),
		)
		.returning({ id: s.accessGrants.id });
	return rows.map((row) => row.id);
}
const evidence = (kind: EvidenceKind) => ({ "X-Evidence": kind });
// Everyone who may hold a library right, without any right to a record.
async function librarians() {
	const director = await account();
	await allow(
		director,
		"board",
		"documents.view",
		"documents.correct",
		"documents.publish",
		"documents.export",
	);
	const officer = await appoint(
		await office(
			randomUUID(),
			"officer",
			"view",
			"correct",
			"publish",
			"export",
		),
	);
	return [director, officer];
}
async function expectHidden(
	actors: DocumentActor[],
	file: { documentId: string; versionId: string },
	name: string,
) {
	for (const actor of actors) {
		expect(await open(actor, file.versionId)).toBe(404);
		expect(
			await db
				.select({ id: s.documentVersions.id })
				.from(s.documentVersions)
				.where(
					and(eq(s.documentVersions.id, file.versionId), visibleVersion(actor)),
				),
		).toEqual([]);
		expect(await trace(actor, name)).toMatchObject({ found: 0, listed: false });
		expect(
			(await library.handle(actor, upload("more.txt", append(file.documentId))))
				.status,
		).toBe(404);
		await expect(publish(actor, file.documentId)).rejects.toThrow();
	}
}

describe("evidence for a record", () => {
	beforeAll(async () => {
		directory = await mkdtemp(join(tmpdir(), "document-evidence-"));
		library = createDocuments(db, createPrivateFiles(["documents"], directory));
	});
	afterAll(async () => {
		try {
			await scratch.drop();
		} finally {
			await rm(directory, { recursive: true, force: true });
		}
	});

	it("opens recovery evidence for a current custodian and for no library right", async () => {
		const custodian = await account(),
			second = await account(),
			administrator = await account();
		const [grantId] = await allow(
			custodian,
			"administrator",
			"account.recover",
		);
		await allow(second, "board", "account.recover");
		await allow(administrator, "administrator", "access.manage");
		const others = await librarians();
		const before = await readdir(directory);
		for (const actor of [...others, administrator])
			expect(
				(
					await library.handle(
						actor,
						upload("identity.txt", evidence("recovery")),
					)
				).status,
			).toBe(403);
		expect((await library.handle(custodian, upload("plain.txt"))).status).toBe(
			403,
		);
		expect(await readdir(directory)).toEqual(before);

		const file = await save(custodian, "identity.txt", evidence("recovery"));
		await expectHidden([...others, administrator], file, "identity.txt");
		await attach(pool, "recovery", file.versionId, custodian.userId, {
			targetId: administrator.userId,
			grantId,
		});
		expect(await open(custodian, file.versionId)).toBe(200);
		expect(await open(second, file.versionId)).toBe(200);
		await expectHidden([...others, administrator], file, "identity.txt");
		expect(await open(null, file.versionId)).toBe(401);

		// It is no library file, even for the custodian and the administrator.
		expect(await trace(custodian, "identity.txt")).toEqual({
			found: 0,
			listed: false,
			total: 0,
		});

		// The authority is personal and ends with the grant.
		const acting = await appoint(
			await office("Custody", "officer", "view"),
			second,
		);
		expect(await open(acting, file.versionId)).toBe(404);
		await db
			.update(s.accessGrants)
			.set({ revokedAt: new Date() })
			.where(eq(s.accessGrants.id, grantId));
		expect(await open(custodian, file.versionId)).toBe(404);
	});

	it("keeps held evidence with its author until a superuser lets it follow its records", async () => {
		const author = await account(),
			viewer = await account(),
			administrator = await account();
		await allow(author, "board", "accounting.post");
		await allow(viewer, "board", "accounting.view");
		await allow(administrator, "administrator", "access.manage");
		const file = await save(author, "receipt.txt", evidence("journal"));
		await attach(pool, "journal", file.versionId, author.userId);
		await db
			.update(s.documents)
			.set({ held: true })
			.where(eq(s.documents.id, file.documentId));
		expect(await open(viewer, file.versionId)).toBe(404);
		await expect(openEvidence(db, viewer, { kind: "journal" })).rejects.toThrow(
			"Only a superuser",
		);
		// One kind at a time, and the superuser gains nothing by it.
		expect(await openEvidence(db, administrator, { kind: "recovery" })).toBe(0);
		expect(await open(viewer, file.versionId)).toBe(404);
		expect(await openEvidence(db, administrator, { kind: "journal" })).toBe(1);
		expect(await open(viewer, file.versionId)).toBe(200);
		expect(await open(administrator, file.versionId)).toBe(404);
	});

	const home = randomUUID() as string;
	const cases: [
		EvidenceKind,
		add: (string | [string, string])[],
		see: (string | [string, string])[],
		not: (string | [string, string])[],
	][] = [
		[
			"property",
			[["properties.correct", home]],
			[["properties.view", home]],
			[["properties.view", randomUUID()]],
		],
		["journal", ["accounting.post"], ["accounting.view"], ["properties.view"]],
		[
			"statement",
			["accounting.correct"],
			["accounting.view", "accounting.export"],
			["accounting.view"],
		],
		["invoice", ["accounting.post"], ["accounting.view"], ["home.view"]],
		["proxy", ["voting.register"], ["voting.register"], ["voting.observe"]],
		[
			"contact",
			["correspondence.manage"],
			["correspondence.view", ["properties.view", home]],
			["correspondence.view"],
		],
		["task", ["checklists.manage"], ["checklists.manage"], ["meetings.manage"]],
		["matter", ["matters.manage"], ["matters.view"], ["checklists.manage"]],
		["certificate", ["voting.count"], ["voting.certify"], ["voting.register"]],
	];
	it.each(cases)(
		"opens %s evidence with the right to see its record",
		async (kind, add, see, not) => {
			const others = await librarians();
			const administrator = await account();
			await allow(administrator, "administrator", "access.manage");
			await db
				.insert(s.properties)
				.values({
					id: home,
					streetAddress: "1 Sample Way",
					lotId: "1",
					status: "active",
					createdBy: administrator.userId,
				})
				.onConflictDoNothing();
			const author = await account(),
				viewer = await account(),
				stranger = await account();
			await allow(author, "board", ...add);
			await allow(viewer, "board", ...see);
			await allow(stranger, "board", ...not);
			const name = `${kind}-proof.txt`;
			for (const actor of [...others, stranger])
				expect(
					(await library.handle(actor, upload(name, evidence(kind)))).status,
				).toBe(403);
			const file = await save(author, name, evidence(kind));
			// Before a record refers to it, only its author can open it.
			expect(await open(author, file.versionId), kind).toBe(200);
			expect(await open(viewer, file.versionId), kind).toBe(404);
			await attach(pool, kind, file.versionId, author.userId, {
				propertyId: home,
			});
			expect(await open(viewer, file.versionId), kind).toBe(200);
			expect(await trace(viewer, name)).toMatchObject({
				found: 0,
				listed: false,
			});
			await expectHidden([...others, stranger, administrator], file, name);
			// No checklist category, count or export mentions it.
			for (const actor of others) {
				const list = await library.list(actor, { page: 0 }, true);
				expect(JSON.stringify(list)).not.toContain("proof.txt");
				expect(list.total).toBe(0);
			}
		},
	);

	it("attaches evidence and released documents, never a library draft", async () => {
		const keeper = await appoint(
			await office("Ledger", "officer", "view", "correct", "publish"),
		);
		for (const action of ["accounting.view", "accounting.post"])
			await db
				.insert(s.accessGrants)
				.values({ officeId: keeper.officeId, role: "officer", action });
		const offered = async () =>
			(
				await db
					.select({ name: s.documentVersions.name })
					.from(s.documentVersions)
					.where(attachable(keeper, "journal"))
			)
				.map((row) => row.name)
				.filter((name) => name.startsWith("offer-"))
				.sort();
		await save(keeper, "offer-draft.txt");
		const shown = await save(keeper, "offer-released.txt");
		await publish(keeper, shown.documentId);
		await save(keeper, "offer-receipt.txt", evidence("journal"));
		await save(keeper, "offer-invoice.txt", evidence("invoice"));
		expect(await offered()).toEqual([
			"offer-receipt.txt",
			"offer-released.txt",
		]);
		const refused = [
			{ "X-Evidence": "other" },
			{ ...evidence("journal"), "X-Folder": home },
			{ ...evidence("journal"), ...append(shown.documentId) },
		];
		for (const headers of refused)
			expect(
				(await library.handle(keeper, upload("offer-bad.txt", headers))).status,
			).toBe(400);
	});
});
