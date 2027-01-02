import { randomUUID } from "node:crypto";
import { and, eq, like } from "drizzle-orm";
import { expect, it } from "vitest";
import * as s from "#/db/schema";
import { referenceTo } from "#/features/references/testing";
import { createPrivateFiles } from "#/lib/private-files.server";
import { associations } from "../migration/testing";
import type { Audience } from "./audience";
import { createDocuments, type DocumentActor } from "./documents.server";
import { type TreeInput, views } from "./input";

const association = associations();
type Kit = Parameters<Parameters<typeof association>[0]>[0];

// A board, two homes with their people, a committee, a superuser and a visitor.
async function setting({ db, root, a, operator }: Kit) {
	const library = createDocuments(db, createPrivateFiles(["documents"], root));
	const office = async (kind: "officer" | "committee", ...rights: string[]) => {
		const [row] = await db
			.insert(s.offices)
			.values({ title: randomUUID(), kind })
			.returning();
		await db.insert(s.accessGrants).values(
			rights.map((right) => ({
				officeId: row.id,
				role: kind,
				action: `documents.${right}`,
			})),
		);
		const actor = await operator([]);
		await db
			.insert(s.officeTerms)
			.values({ officeId: row.id, userId: actor.userId });
		await db
			.insert(s.sessionOffice)
			.values({ officeId: row.id, sessionId: actor.sessionId });
		return { ...actor, officeId: row.id };
	};
	const home = async (street: string) => {
		const [row] = await db
			.insert(s.properties)
			.values({
				id: randomUUID(),
				streetAddress: street,
				lotId: street,
				status: "active",
				createdBy: a.userId,
			})
			.returning();
		return row.id;
	};
	// Approved for a home, as an owner or as a tenant.
	const join = async (propertyId: string, role: "owner" | "tenant") => {
		const actor = await operator([]);
		const [person] = await db
			.insert(s.people)
			.values({
				id: randomUUID(),
				name: "Sample",
				kind: "individual",
				createdBy: a.userId,
			})
			.returning();
		const [link] = await db
			.insert(s.propertyRelationships)
			.values({
				id: randomUUID(),
				propertyId,
				personId: person.id,
				role,
				residence: "unknown",
				startsOn: "2020-01-01",
				createdBy: a.userId,
			})
			.returning();
		const [grant] = await db
			.insert(s.accessGrants)
			.values(
				["home.view", "documents.view"].map((action) => ({
					userId: actor.userId,
					role: role === "owner" ? "owner" : "resident",
					action,
					propertyId,
				})),
			)
			.returning();
		const [approval] = await db
			.insert(s.invitations)
			.values({
				relationshipId: link.id,
				grantId: grant.id,
				userId: actor.userId,
				email: `${actor.userId}@example.test`,
				expiresOn: "2099-01-01",
				claimedAt: new Date(),
				approvedAt: new Date(),
				approvedBy: a.userId,
				createdBy: a.userId,
			})
			.returning();
		return { ...actor, approvalId: approval.id };
	};
	await db
		.insert(s.accessGrants)
		.values({ role: "visitor", action: "site.view" });
	const director = await office("officer", "view", "correct", "publish");
	const reader = await office("officer", "view");
	const committee = await office("committee", "view");
	const maple = await home("12 Maple Way");
	const birch = await home("7 Birch Lane");
	const owner = await join(maple, "owner");
	const tenant = await join(maple, "tenant");
	const neighbor = await join(birch, "owner");
	const superuser = await operator(["access.manage"]);

	const add = async (
		name: string,
		headers: Record<string, string> = {},
		actor: DocumentActor = director,
	) => {
		const response = await library.handle(
			actor,
			new Request("https://example.test/api/documents", {
				method: "POST",
				body: `Contents of ${name}`,
				headers: { "X-File-Name": encodeURIComponent(name), ...headers },
			}),
		);
		return {
			status: response.status,
			...((response.status === 201 ? await response.json() : {}) as {
				documentId: string;
				versionId: string;
			}),
		};
	};
	const change = (input: TreeInput, actor: DocumentActor = director) =>
		library.change(actor, input) as Promise<string>;
	const folder = (name: string, parentId: string | null = null) =>
		change({ action: "create", parentId, name });
	const set = async (
		audience: Audience,
		what: { documentIds: string[] } | { folderId: string; inside?: boolean },
		actor: DocumentActor = director,
	) => {
		const input = { audience, ...what };
		const review = await library.review(actor, input);
		await library.open(actor, { ...input, digest: review.digest });
		return review;
	};
	const get = async (actor: DocumentActor | null, query: string) =>
		(
			await library.handle(
				actor,
				new Request(`https://example.test/api/documents?${query}`),
			)
		).status;
	// Everything the library tells this reader, by every way it has: each view,
	// each folder it offers, a search for these words and these addresses.
	const told = async (
		actor: DocumentActor | null,
		words: string[] = [],
		paths: string[] = [],
	) => {
		const first = await library.browse(actor, {});
		const pages = await Promise.all(
			[
				...views.map((view) => ({ view })),
				...words.map((q) => ({ q })),
				...first.tree.map(({ path }) => ({ path })),
				...paths.flatMap((path) => [{ path }, { view: "shared", path }]),
			].map((input) => library.browse(actor, input)),
		);
		return JSON.stringify([first, ...pages]);
	};
	return {
		db,
		library,
		office,
		join,
		home,
		director,
		reader,
		committee,
		superuser,
		owner,
		tenant,
		neighbor,
		maple,
		birch,
		add,
		change,
		folder,
		set,
		get,
		told,
	};
}
const run = (
	work: (kit: Awaited<ReturnType<typeof setting>>) => Promise<void>,
) => association(async (kit) => work(await setting(kit)));

it("starts with plain folders for the board and tells nobody else of them", () =>
	run(async ({ library, director, owner, superuser, told }) => {
		const { tree } = await library.browse(director, {});
		expect(tree.map((place) => place.path)).toEqual([
			"governing-documents",
			"policies",
			"meeting-minutes",
			"budgets",
			"insurance",
			"contracts",
		]);
		expect(new Set(tree.map((place) => place.audience))).toEqual(
			new Set(["board"]),
		);
		for (const actor of [owner, superuser, null])
			expect(await told(actor, ["budgets"], ["budgets"])).not.toMatch(
				/Budgets|Minutes|"id"/,
			);
	}));

it("widens only what somebody confirmed, never by a move, a name or a file", () =>
	run(async (kit) => {
		const {
			library,
			db,
			director,
			owner,
			add,
			change,
			folder,
			set,
			get,
			told,
		} = kit;
		const shelf = await folder("Notices");
		await set("public", { folderId: shelf });
		// An open folder is no reason to open what gets into it.
		const first = await add("Secret offer.pdf", { "X-Folder": shelf });
		const second = await add("Secret bid.pdf");
		const inner = await folder("Secret vault", shelf);
		await change({
			action: "move",
			folderIds: [],
			documentIds: [second.documentId],
			to: inner,
		});
		await change({
			action: "rename",
			id: second.documentId,
			name: "Secret price.pdf",
		});
		await change({
			action: "move",
			folderIds: [inner],
			documentIds: [],
			to: null,
		});
		await change({
			action: "move",
			folderIds: [inner],
			documentIds: [],
			to: shelf,
		});
		await change({
			action: "details",
			versionId: first.versionId,
			category: "rules",
			effectiveOn: "",
			expiresOn: "",
			remindOn: "",
		});
		await add("Secret offer.pdf", { "X-Document-Id": first.documentId });
		const closed = [
			"notices",
			"notices/secret-offer.pdf",
			"notices/secret-vault",
			"notices/secret-vault/secret-price.pdf",
			"secret-bid.pdf",
		];
		for (const actor of [null, owner]) {
			expect(await told(actor, ["secret", "rules"], closed)).not.toMatch(
				/secret|notices|"total":[1-9]/i,
			);
			for (const path of closed)
				expect(await get(actor, `file=${path}`)).toBe(actor ? 404 : 401);
			expect(
				await get(actor, `ref=${await referenceTo(db, first.versionId)}`),
			).toBe(actor ? 404 : 401);
		}
		expect(await db.select().from(s.documentReleases)).toEqual([]);

		// The review counts what would open. Without it, or after a change in the
		// meantime, nothing opens.
		const input = {
			audience: "public",
			folderId: shelf,
			inside: true,
		} as const;
		const before = await library.review(director, input);
		expect(before).toMatchObject({ opens: 0, folders: 0 });
		const only = { audience: "public", documentIds: [first.documentId] };
		const review = await library.review(director, only);
		expect(review).toMatchObject({
			opens: 1,
			closes: 0,
			documents: [{ name: "Secret offer.pdf", version: 2, from: "board" }],
		});
		await expect(library.open(director, only)).rejects.toThrow("meantime");
		await add("Secret offer.pdf", { "X-Document-Id": first.documentId });
		await expect(
			library.open(director, { ...only, digest: review.digest }),
		).rejects.toThrow("meantime");
		expect(await get(null, "file=notices/secret-offer.pdf")).toBe(401);
		await set("public", { documentIds: [first.documentId] });
		expect(await get(null, "file=notices/secret-offer.pdf")).toBe(200);
		expect(await get(null, "file=notices/secret-offer.pdf&v=1")).toBe(401);
		expect(await told(null, ["secret"])).not.toMatch(/vault|price/i);
		// A newer draft waits until somebody opens it to the same readers.
		const draft = await add("Secret offer.pdf", {
			"X-Document-Id": first.documentId,
		});
		expect(
			await get(null, `ref=${await referenceTo(db, draft.versionId)}`),
		).toBe(401);
		const { rows } = await library.list(director, {
			page: 0,
			documentId: first.documentId,
		});
		const releaseIds = rows.flatMap((row) => row.history.map((r) => r.id));
		await library.share(director, {
			action: "renew",
			versionId: draft.versionId,
			releaseIds,
		});
		expect(
			await get(null, `ref=${await referenceTo(db, draft.versionId)}`),
		).toBe(200);
		const events = await db
			.select({
				action: s.auditEvents.action,
				metadata: s.auditEvents.metadata,
			})
			.from(s.auditEvents)
			.where(like(s.auditEvents.action, "document%"));
		const count = (action: string) =>
			events.filter((event) => event.action === action).length;
		expect(count("document.publish")).toBe(2);
		expect(count("document-folder.audience")).toBe(1);
		expect(count("document.move")).toBe(1);
		expect(JSON.stringify(events)).not.toMatch(/secret/i);
	}));

it("opens a folder with what follows it, and closes it at once", () =>
	run(async (kit) => {
		const { library, director, owner, add, folder, set, get, told } = kit;
		const minutes = await folder("Open minutes");
		const year = await folder("2026", minutes);
		const apart = await folder("Apart", minutes);
		await set("member", { folderId: apart });
		await add("May.pdf", { "X-Folder": year });
		await add("June.pdf", { "X-Folder": minutes });
		await add("Talks.pdf", { "X-Folder": apart });
		const review = await set("public", { folderId: minutes, inside: true });
		// The folder that was set apart stays, with all it holds.
		expect(review).toMatchObject({ opens: 2, closes: 0, folders: 1 });
		expect(await told(null, ["talks"], ["open-minutes/apart"])).not.toMatch(
			/apart|talks/i,
		);
		expect(await get(null, "file=open-minutes/2026/may.pdf")).toBe(200);
		expect(await told(owner)).toMatch(/June.pdf/);
		const page = await library.browse(director, {});
		const place = page.tree.find((one) => one.id === minutes);
		expect(place?.holds).toEqual({ public: 2, member: 0, board: 1 });

		await set("member", { folderId: minutes, inside: true });
		expect(await get(null, "file=open-minutes/2026/may.pdf")).toBe(401);
		expect(
			await told(null, ["may", "june"], ["open-minutes/2026"]),
		).not.toMatch(/may|june|open minutes|2026"/i);
		expect(await get(owner, "file=open-minutes/2026/may.pdf")).toBe(200);
		await set("board", { folderId: minutes, inside: true });
		for (const actor of [null, owner])
			expect(
				await told(actor, ["may", "june"], ["open-minutes/2026/may.pdf"]),
			).not.toMatch(/may|june|open minutes/i);
		expect(await get(owner, "file=open-minutes/2026/may.pdf")).toBe(404);
		expect(await get(director, "file=open-minutes/2026/may.pdf")).toBe(200);
	}));

it("shows a visitor neither an expired document nor the folder it is in", () =>
	run(async ({ db, director, add, folder, set, get, told }) => {
		const cover = await folder("Cover");
		const { versionId } = await add("Policy.pdf", { "X-Folder": cover });
		await set("public", { folderId: cover, inside: true });
		const file = "file=cover/policy.pdf";
		expect(await get(null, file)).toBe(200);
		expect(await told(null)).toMatch(/policy/i);
		await db
			.update(s.documentVersions)
			.set({ expiresOn: "2001-01-01" })
			.where(eq(s.documentVersions.id, versionId));
		expect(await get(null, file)).toBe(401);
		expect(await told(null, ["policy"], ["cover"])).not.toMatch(
			/policy|"Cover"/,
		);
		expect(await get(director, file)).toBe(200);
	}));

it("shares a letter with one home until somebody takes it back", () =>
	run(async (kit) => {
		const { db, library, director, owner, tenant, neighbor } = kit;
		const { committee, superuser, maple, add, folder, get } = kit;
		const letters = await folder("Violation letters");
		const letter = await add("Fence at Maple.pdf", { "X-Folder": letters });
		const share = (propertyId: string, versionId = letter.versionId) =>
			library.share(director, { action: "share", versionId, propertyId });
		await expect(
			library.share(kit.reader, {
				action: "share",
				versionId: letter.versionId,
				propertyId: maple,
			}),
		).rejects.toThrow("as you act now");
		await share(maple);
		await expect(share(maple)).rejects.toThrow("already");
		const link = `ref=${await referenceTo(db, letter.versionId)}`;
		const words = ["fence", "violation"];
		const paths = [
			"violation-letters/fence-at-maple.pdf",
			"fence-at-maple.pdf",
		];
		for (const actor of [owner, tenant]) {
			expect(await get(actor, link)).toBe(200);
			expect(await get(actor, "file=fence-at-maple.pdf")).toBe(200);
			const page = await library.browse(actor, {
				view: "shared",
				path: "fence-at-maple.pdf",
			});
			expect(page.rows).toMatchObject([
				{ name: "Fence at Maple.pdf", history: [{ home: "12 Maple Way" }] },
			]);
			expect(page.open?.versions).toHaveLength(1);
			// Not the folder it is kept in, and not as part of the library.
			const all = await kit.told(actor, words, paths);
			expect(all).not.toMatch(/violation/i);
			expect((await library.browse(actor, {})).rows).toEqual([]);
		}
		const outside = [neighbor, committee, superuser, null];
		const nothing = async (actors: (DocumentActor | null)[]) => {
			for (const actor of actors) {
				expect(await get(actor, link)).toBe(actor ? 404 : 401);
				expect(await kit.told(actor, words, paths)).not.toMatch(
					/fence|violation|maple|"shared":[1-9]/i,
				);
			}
		};
		await nothing(outside);
		await library.share(director, {
			action: "revoke",
			documentId: letter.documentId,
			propertyId: maple,
		});
		await nothing([...outside, owner, tenant]);
		const events = await db
			.select({ action: s.auditEvents.action, actor: s.auditEvents.actorId })
			.from(s.auditEvents)
			.where(eq(s.auditEvents.subjectType, "document-release"))
			.orderBy(s.auditEvents.createdAt);
		expect(events).toEqual([
			{ action: "document.publish", actor: director.userId },
			{ action: "document.withdraw", actor: director.userId },
		]);
	}));

it("ends a share with the approval or the sale, and never renews it alone", () =>
	run(async (kit) => {
		const { db, library, director, owner, tenant, maple, birch } = kit;
		const { join, add, set, get } = kit;
		const letter = await add("Fence at Maple.pdf");
		const share = (propertyId: string, versionId = letter.versionId) =>
			library.share(director, { action: "share", versionId, propertyId });
		await share(maple);
		// A corrected letter goes out when somebody says so.
		const next = await add("Fence at Maple.pdf", {
			"X-Document-Id": letter.documentId,
		});
		expect(
			await get(owner, `ref=${await referenceTo(db, next.versionId)}`),
		).toBe(404);
		await share(maple, next.versionId);
		expect(
			await get(owner, `ref=${await referenceTo(db, next.versionId)}`),
		).toBe(200);
		// The approval ends, and with it the letter.
		await db
			.update(s.invitations)
			.set({ revokedAt: new Date() })
			.where(eq(s.invitations.id, tenant.approvalId));
		expect(
			await get(tenant, `ref=${await referenceTo(db, next.versionId)}`),
		).toBe(404);
		// After a sale the next owner does not read letters to the last one.
		await db.insert(s.titleChanges).values({
			propertyId: maple,
			effective: "2026-12-31",
			reason: "Sale",
			followup: "",
			balances: { open: [], credits: [], pending: [] },
			welcome: "",
			documents: [],
			actorId: director.userId,
		});
		const buyer = await join(maple, "owner");
		expect(
			await get(buyer, `ref=${await referenceTo(db, next.versionId)}`),
		).toBe(404);
		expect((await library.browse(buyer, {})).shared).toBe(0);
		await share(maple, next.versionId);
		expect(
			await get(buyer, `ref=${await referenceTo(db, next.versionId)}`),
		).toBe(200);
		const shares = await db
			.select({ action: s.auditEvents.action })
			.from(s.auditEvents)
			.where(eq(s.auditEvents.subjectType, "document-release"));
		expect(shares.map((event) => event.action).sort()).toEqual([
			"document.publish",
			"document.publish",
			"document.publish",
		]);
		await set("member", { documentIds: [letter.documentId] });
		await expect(share(birch, next.versionId)).rejects.toThrow(
			"Board document",
		);
	}));

it("keeps what is open when it gets another address, for those who may open it", () =>
	run(async (kit) => {
		const { library, director, owner, add, change, folder, set, get } = kit;
		const rules = await folder("House rules");
		const pool = await add("Pool.pdf", { "X-Folder": rules });
		await set("public", { folderId: rules, inside: true });
		const old = "house-rules/pool.pdf";
		const where = async (
			actor: DocumentActor | null,
			path: string,
			open?: string,
		) => (await library.browse(actor, { path, open })).path;
		expect(await where(null, old)).toBe(old);
		const vault = await folder("Vault");
		await change({ action: "rename", id: rules, name: "Rules" });
		await change({
			action: "move",
			folderIds: [rules],
			documentIds: [],
			to: vault,
		});
		await change({
			action: "rename",
			id: pool.documentId,
			name: "Swimming.pdf",
		});
		// The board sees where it is. Nobody else learns of the folder above.
		const open = pool.documentId;
		expect(await where(director, old, open)).toBe("vault/rules/swimming.pdf");
		for (const actor of [null, owner]) {
			expect(await where(actor, old, open)).toBe("rules/swimming.pdf");
			expect(await where(actor, "house-rules", rules)).toBe("rules");
			// The address as the board has it works for them as well.
			expect(await where(actor, "vault/rules/swimming.pdf")).toBe(
				"rules/swimming.pdf",
			);
			// The one from before leads nowhere.
			expect(await where(actor, old)).toBe("");
			expect(await get(actor, `file=${old}`)).toBe(actor ? 404 : 401);
			expect(
				JSON.stringify(await library.browse(actor, { path: "vault" })),
			).not.toMatch(/vault/i);
			expect(await where(actor, "nothing", vault)).toBe("");
		}
		await set("board", { documentIds: [pool.documentId] });
		const path = "rules/swimming.pdf";
		const gone = await library.browse(null, { path, open });
		const never = await library.browse(null, { path: "rules/nothing.pdf" });
		expect(gone).toEqual(never);
		expect(gone.at).toBeNull();
	}));

it("changes the tree only for the board, and only in ways that hold", () =>
	run(async (kit) => {
		const { db, library, director, reader, committee, owner, add, change } =
			kit;
		const { folder, set } = kit;
		const top = await folder("Top");
		const middle = await folder("Middle", top);
		const low = await folder("Low", middle);
		const file = await add("File.pdf", { "X-Folder": low });
		const inputs: TreeInput[] = [
			{ action: "create", parentId: null, name: "Mine" },
			{ action: "rename", id: top, name: "Mine" },
			{ action: "rename", id: file.documentId, name: "Mine.pdf" },
			{ action: "move", folderIds: [low], documentIds: [], to: null },
			{
				action: "move",
				folderIds: [],
				documentIds: [file.documentId],
				to: null,
			},
			{ action: "order", id: top, down: false },
			{ action: "remove", id: low },
			{
				action: "details",
				versionId: file.versionId,
				category: "rules",
				effectiveOn: "",
				expiresOn: "",
				remindOn: "",
			},
		];
		const clerk = await kit.office("committee", "correct", "publish");
		for (const actor of [reader, committee, clerk, owner])
			for (const input of inputs)
				await expect(change(input, actor)).rejects.toThrow();
		for (const actor of [reader, committee, clerk, owner])
			for (const what of [
				{ folderId: top, inside: true },
				{ documentIds: [file.documentId] },
			])
				await expect(set("public", what, actor)).rejects.toThrow();
		for (const actor of [reader, committee, owner])
			expect((await add("In.pdf", { "X-Folder": low }, actor)).status).toBe(
				403,
			);
		expect((await add("In.pdf", { "X-Folder": low }, clerk)).status).toBe(404);

		await expect(
			change({ action: "move", folderIds: [top], documentIds: [], to: low }),
		).rejects.toThrow("into itself");
		await expect(
			change({ action: "move", folderIds: [top], documentIds: [], to: top }),
		).rejects.toThrow("into itself");
		await expect(change({ action: "remove", id: middle })).rejects.toThrow(
			"Only an empty folder",
		);
		await expect(folder("low", middle)).rejects.toThrow("already something");
		// The same name asks first. Keeping both gives the second a number.
		expect((await add("file.PDF", { "X-Folder": low })).status).toBe(409);
		const both = await add("File.pdf", { "X-Folder": low, "X-Keep-Both": "1" });
		const names = async () =>
			(await library.browse(director, { path: "top/middle/low" })).rows.map(
				(row) => row.name,
			);
		expect(await names()).toEqual(["File (2).pdf", "File.pdf"]);
		await change({
			action: "move",
			folderIds: [],
			documentIds: [both.documentId],
			to: top,
		});
		await change({ action: "rename", id: both.documentId, name: "File.pdf" });
		await expect(
			change({
				action: "move",
				folderIds: [],
				documentIds: [both.documentId],
				to: low,
			}),
		).rejects.toThrow("another name");
		// Two at once cannot put two folders into each other.
		const [one, two] = [await folder("One"), await folder("Two")];
		const both_ = await Promise.allSettled([
			change({ action: "move", folderIds: [one], documentIds: [], to: two }),
			change({ action: "move", folderIds: [two], documentIds: [], to: one }),
		]);
		expect(both_.filter((r) => r.status === "fulfilled")).toHaveLength(1);
		// Dates decide who reads a released version, so they stay as confirmed.
		await set("public", { documentIds: [file.documentId] });
		const dates = {
			action: "details",
			versionId: file.versionId,
			effectiveOn: "",
			remindOn: "",
		} as const;
		await change({ ...dates, category: "rules", expiresOn: "" });
		await expect(
			change({ ...dates, category: "rules", expiresOn: "2099-01-01" }),
		).rejects.toThrow("released");
		const [version] = await db
			.select()
			.from(s.documentVersions)
			.where(
				and(
					eq(s.documentVersions.id, file.versionId),
					eq(s.documentVersions.category, "rules"),
				),
			);
		expect(version.expiresOn).toBeNull();
	}));
