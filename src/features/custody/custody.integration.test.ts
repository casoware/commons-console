import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { and, eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { unzipSync } from "fflate";
import { expect, it } from "vitest";
import * as schema from "#/db/schema";
import { scratchDatabase } from "#/db/testing";
import { createPrivateFiles } from "#/lib/private-files.server";
import { command } from "../matters/input";
import { changeMatter } from "../matters/matters.server";
import { hash } from "../migration/files.server";
import { associations } from "../migration/testing";
import { command as ownershipCommand } from "../ownership/input";
import { changeOwnership } from "../ownership/ownership.server";
import { changeCustody, custody, download } from "./custody.server";
import type { Change } from "./model";

const association = associations();

it("checks version and mailbox access on every delivery and holds packages until an adopted term expires", async () => {
	const scratch = scratchDatabase("preview");
	const db = drizzle(scratch.pool, { schema });
	const root = await mkdtemp(join(tmpdir(), "preview-"));
	try {
		await scratch.create();
		await migrate(db, { migrationsFolder: "drizzle" });
		const a = { userId: randomUUID(), sessionId: randomUUID() };
		await db.insert(schema.user).values({
			id: a.userId,
			name: "Test",
			email: `${a.userId}@example.test`,
			emailVerified: true,
			twoFactorEnabled: true,
		});
		await db.insert(schema.session).values({
			id: a.sessionId,
			userId: a.userId,
			token: randomUUID(),
			expiresAt: new Date(Date.now() + 300000),
			factorVerified: true,
		});
		await db
			.insert(schema.association)
			.values({ administratorId: a.userId, acceptedAt: new Date() });
		const [box, other] = await db
			.insert(schema.mailboxes)
			.values(
				["one", "two"].map((title) => ({
					title,
					address: `${title}@example.test`,
					kind: "general",
				})),
			)
			.returning();
		await db.insert(schema.accessGrants).values(
			[
				"custody.manage",
				"custody.export",
				"documents.export",
				"mailbox.export",
				"mailbox.view",
			].map((action) => ({
				role: "administrator",
				action,
				userId: a.userId,
				mailboxId: action.startsWith("mailbox.") ? box.id : null,
			})),
		);
		for (const mailbox of [box, other]) {
			const [thread] = await db
				.insert(schema.mailThreads)
				.values({ mailboxId: mailbox.id, subject: "Sample" })
				.returning();
			await db.insert(schema.mailMessages).values({
				mailboxId: mailbox.id,
				threadId: thread.id,
				status: "received",
				subject: mailbox.title,
				sender: "test",
				headerId: "a",
				body: mailbox.title,
			});
		}
		const files = createPrivateFiles(["documents"], root);
		const doc = randomUUID();
		await db
			.insert(schema.documents)
			.values({ id: doc, createdBy: a.userId, currentVersion: 2 });
		const selected = randomUUID();
		for (const version of [1, 2]) {
			const id = version === 2 ? selected : randomUUID();
			const content = Buffer.from(`version-${version}`);
			const storageKey = files.createKey("documents");
			await files.putObject(storageKey, content);
			await db.insert(schema.documentVersions).values({
				id,
				documentId: doc,
				version,
				createdBy: a.userId,
				storageKey,
				name: "record.txt",
				contentType: "text/plain",
				byteCount: content.length,
				sha256: hash(content),
			});
		}
		await db.insert(schema.documentReleases).values({
			versionId: selected,
			audience: "individual",
			recipientId: a.userId,
			approvedBy: a.userId,
			publishedAt: new Date(),
			publishedBy: a.userId,
		});
		const action = (input: Change) => changeCustody(db, a, input, root);
		const prepare = {
			kind: "prepare",
			from: "2001-01-01",
			through: "2099-12-31",
		} as const;
		await expect(action({ ...prepare, scope: "finance" })).rejects.toThrow();
		await expect(
			action({ ...prepare, scope: "mail", mailboxId: other.id }),
		).rejects.toThrow();
		const mailId = await action({
			...prepare,
			scope: "mail",
			mailboxId: box.id,
		});
		const zip = async (id: string) =>
			unzipSync(
				new Uint8Array(await (await download(db, a, id, root)).arrayBuffer()),
			);
		const mail = await zip(mailId);
		expect(
			JSON.parse(Buffer.from(mail["messages.json"]).toString()).map(
				(m: { mailboxId: string }) => m.mailboxId,
			),
		).toEqual([box.id]);
		const id = await action({ ...prepare, scope: "documents" });
		const pack = await zip(id);
		expect(Object.keys(pack).sort()).toEqual([
			`files/${selected}`,
			"manifest.json",
			"places.json",
			"versions.json",
		]);
		expect(Buffer.from(pack[`files/${selected}`]).toString()).toBe("version-2");
		const manifest = JSON.parse(Buffer.from(pack["manifest.json"]).toString());
		for (const row of manifest.members)
			expect(hash(Buffer.from(pack[row.path]))).toBe(row.sha256);
		const info = await custody(db, a);
		expect(info.list.filter((p) => p.downloadable)).toHaveLength(2);
		await db
			.update(schema.documentReleases)
			.set({ withdrawnAt: new Date(), withdrawnBy: a.userId });
		await expect(zip(id)).rejects.toThrow();
		await db
			.update(schema.accessGrants)
			.set({ revokedAt: new Date() })
			.where(eq(schema.accessGrants.action, "mailbox.view"));
		await expect(zip(mailId)).rejects.toThrow();
		const digest = info.list.find((r) => r.id === id)?.digest ?? "";
		const dispose = { kind: "dispose", id, digest, reason: "Review" } as const;
		await db.update(schema.custodyPackages).set({ createdAt: new Date(0) });
		await expect(action(dispose)).rejects.toThrow("retention");
		const hold = await action({
			kind: "hold",
			scope: "documents",
			reason: "Preserve",
		});
		await action({
			kind: "adopt",
			scope: "documents",
			reason: "Adopted",
			days: 1,
		});
		await expect(action(dispose)).rejects.toThrow("hold");
		await action({ kind: "release", id: hold, reason: "Completed" });
		await action(dispose);
		const [saved] = await db
			.select()
			.from(schema.custodyPackages)
			.where(eq(schema.custodyPackages.id, id));
		expect(saved.storageKey).toBeNull();
		expect(saved.disposedBy).toBe(a.userId);
		const [office] = await db
			.insert(schema.offices)
			.values({ kind: "officer", title: "Records" })
			.returning();
		const officeId = office.id;
		const past = { ...a, officeId },
			successor = { officeId, userId: randomUUID(), sessionId: randomUUID() };
		await db.insert(schema.user).values({
			id: successor.userId,
			name: "New holder",
			email: `${successor.userId}@example.test`,
			emailVerified: true,
			twoFactorEnabled: true,
		});
		const endsAt = new Date(Date.now() + 60000);
		await db.insert(schema.session).values({
			id: successor.sessionId,
			userId: successor.userId,
			token: randomUUID(),
			expiresAt: endsAt,
			factorVerified: true,
		});
		await db
			.insert(schema.sessionOffice)
			.values(
				[past, successor].map(({ sessionId }) => ({ sessionId, officeId })),
			);
		await db.insert(schema.accessGrants).values(
			["custody.export", "mailbox.export", "mailbox.view"].map((action) => ({
				officeId,
				role: "officer",
				action,
				mailboxId: action.startsWith("mailbox.") ? box.id : null,
			})),
		);
		await db
			.insert(schema.officeTerms)
			.values({ officeId, userId: past.userId, endsAt });
		const record = await changeCustody(
			db,
			past,
			{ ...prepare, scope: "mail", mailboxId: box.id },
			root,
		);
		await db.update(schema.officeTerms).set({ revokedAt: new Date() });
		await db
			.insert(schema.officeTerms)
			.values({ officeId, userId: successor.userId, endsAt });
		await expect(download(db, past, record, root)).rejects.toThrow();
		const retained = await download(db, successor, record, root);
		const historical = JSON.parse(
			Buffer.from(
				unzipSync(new Uint8Array(await retained.arrayBuffer()))[
					"manifest.json"
				],
			).toString(),
		);
		expect(historical.actorId).toBe(past.userId);
		expect(historical.officeId).toBe(officeId);

		expect(await db.select().from(schema.documentVersions)).toHaveLength(2);
	} finally {
		try {
			await scratch.drop();
		} finally {
			await rm(root, { recursive: true, force: true });
		}
	}
}, 30000);

it("packs ownership records and matters by the rules of their screens", () =>
	association(async ({ db, addRoster, operator, root }) => {
		await addRoster(
			"Lot,Address,Owner,Start\n1,12 Alder Lane,Ana Rivera,2020-03-01\n",
			{
				sheet: 0,
				header: 0,
				end: 2,
				mapping: { lot: 0, street: 1, name: 2, starts: 3 },
			},
		);
		const [home] = await db.select().from(schema.properties);
		const records = ["custody.export", "properties.view"];
		const legal = ["custody.export", "matters.view", "matters.manage"];
		const clerk = await operator(records);
		const board = await operator([...legal, "accounting.view", ...records]);
		// Sees matters, but neither homes nor debts.
		const member = await operator(legal);
		await changeOwnership(
			db,
			await operator(["properties.view", "properties.correct"]),
			ownershipCommand.parse({
				action: "instrument",
				kind: "lien",
				title: "Lien",
				recordedOn: "2026-02-01",
				instrument: "2026-00000044",
				book: "",
				grantors: [],
				grantees: [],
				propertyId: home.id,
				parcelId: "",
				refersTo: [],
				documentId: "",
			}),
		);
		const open = async (title: string, kind: string, about: object[]) => {
			const id = await changeMatter(
				db,
				board,
				command.parse({
					action: "open",
					details: {
						title,
						kind,
						sensitivity: "board",
						officeId: "",
						summary: "",
					},
					subjects: about,
				}),
				async () => {},
			);
			return id;
		};
		const town = await open("Street lights", "town", []);
		const lien = await open("Lien for 12 Alder Lane", "lien", [
			{ kind: "property", id: home.id },
		]);
		const files = createPrivateFiles(["documents"], root);
		const documentId = randomUUID();
		const content = Buffer.from("letter");
		const storageKey = files.createKey("documents");
		await files.putObject(storageKey, content);
		await db.insert(schema.documents).values({
			id: documentId,
			createdBy: board.userId,
			currentVersion: 1,
			evidence: "matter",
		});
		const letter = randomUUID();
		await db.insert(schema.documentVersions).values({
			id: letter,
			documentId,
			version: 1,
			createdBy: board.userId,
			storageKey,
			name: "letter.pdf",
			contentType: "application/pdf",
			byteCount: content.length,
			sha256: hash(content),
		});
		await changeMatter(
			db,
			board,
			command.parse({
				action: "entry",
				id: lien,
				kind: "letter",
				occurredOn: "2026-02-03",
				party: "",
				body: "Sent the notice",
				files: [letter],
			}),
		);
		const prepare = (
			a: typeof board,
			scope: "ownership" | "matters",
			from = "2001-01-01",
		) =>
			changeCustody(
				db,
				a,
				{ kind: "prepare", scope, from, through: "2099-12-31" },
				root,
			);
		const unpack = async (a: typeof board, id: string) =>
			unzipSync(
				new Uint8Array(await (await download(db, a, id, root)).arrayBuffer()),
			);
		const read = (pack: Record<string, Uint8Array>, name: string) =>
			JSON.parse(Buffer.from(pack[name]).toString());

		await expect(prepare(member, "ownership")).rejects.toThrow();
		await expect(prepare(clerk, "matters")).rejects.toThrow();
		const register = await prepare(clerk, "ownership");
		const book = await unpack(clerk, register);
		expect(read(book, "instruments.json")).toMatchObject([{ kind: "lien" }]);
		expect(read(book, "homes.json")).toMatchObject([{ id: home.id }]);
		await expect(unpack(member, register)).rejects.toThrow();

		const all = await prepare(board, "matters");
		const pack = await unpack(board, all);
		expect(read(pack, "matters.json").map((m: { id: string }) => m.id)).toEqual(
			[town, lien],
		);
		expect(read(pack, "entries.json")).toMatchObject([
			{ matterId: lien, body: "Sent the notice" },
		]);
		expect(Buffer.from(pack[`files/${letter}`]).toString()).toBe("letter");
		// A package holds what its maker could open, and only somebody who can
		// open all of it gets the copy.
		const own = await unpack(member, await prepare(member, "matters"));
		expect(read(own, "matters.json")).toMatchObject([{ id: town }]);
		expect(Object.keys(own).join()).not.toContain(letter);
		await expect(unpack(member, all)).rejects.toThrow();
		const offered = (await custody(db, member)).list.map((p) => p.id);
		expect(offered).not.toContain(all);
		expect(offered).not.toContain(register);
		const ready = (await custody(db, board)).list.filter((p) => p.downloadable);
		expect(ready.map((p) => p.id)).toContain(all);
		await db
			.update(schema.accessGrants)
			.set({ revokedAt: new Date() })
			.where(
				and(
					eq(schema.accessGrants.userId, board.userId),
					eq(schema.accessGrants.action, "accounting.view"),
				),
			);
		await expect(unpack(board, all)).rejects.toThrow();
	}));

it("keeps the last evening of a year in the package of that year", () =>
	association(async ({ db, operator, root }) => {
		const a = await operator([
			"custody.export",
			"matters.view",
			"matters.manage",
			"voting.certify",
		]);
		const [box] = await db
			.insert(schema.mailboxes)
			.values({ title: "Board", address: "b@example.test", kind: "general" })
			.returning();
		await db.insert(schema.accessGrants).values(
			["mailbox.view", "mailbox.export"].map((action) => ({
				role: "administrator",
				action,
				userId: a.userId,
				mailboxId: box.id,
			})),
		);
		const [thread] = await db
			.insert(schema.mailThreads)
			.values({ mailboxId: box.id, subject: "Sample" })
			.returning();
		const [meeting] = await db
			.insert(schema.meetings)
			.values({
				title: "Annual meeting",
				kind: "annual",
				audience: "members",
				location: "Hall",
				startsAt: new Date("2031-02-01T23:00:00Z"),
				endsAt: new Date("2031-02-02T01:00:00Z"),
				agenda: "Budget",
				createdBy: a.userId,
			})
			.returning();
		// Half past seven in the evening and just before midnight of December 31
		// where the association is, and just after. In UTC all are in January.
		const clock = {
			evening: "2031-01-01T00:30:00Z",
			late: "2031-01-01T04:59:59Z",
			january: "2031-01-01T05:00:00Z",
		};
		for (const [name, at] of Object.entries(clock)) {
			const createdAt = new Date(at);
			await db.insert(schema.mailMessages).values({
				mailboxId: box.id,
				threadId: thread.id,
				status: "received",
				subject: name,
				sender: "test",
				headerId: name,
				body: "",
				receivedAt: createdAt,
			});
			await db.insert(schema.matters).values({
				actorId: a.userId,
				createdAt,
				title: name,
				kind: "town",
				sensitivity: "board",
				summary: "",
			});
			await db.insert(schema.votes).values({
				createdBy: a.userId,
				createdAt,
				meetingId: meeting.id,
				meetingRevision: 1,
				familyId: randomUUID(),
				revision: 1,
				binding: false,
				rules: {} as never,
				question: { title: name } as never,
			});
		}
		const names = async (
			scope: "mail" | "matters" | "voting",
			file: string,
			year: number,
		) => {
			const id = await changeCustody(
				db,
				a,
				{
					kind: "prepare",
					scope,
					from: `${year}-01-01`,
					through: `${year}-12-31`,
					...(scope === "mail" ? { mailboxId: box.id } : {}),
				},
				root,
			);
			const copy = await download(db, a, id, root);
			const pack = unzipSync(new Uint8Array(await copy.arrayBuffer()));
			return JSON.parse(Buffer.from(pack[file]).toString())
				.map(
					(row: {
						subject?: string;
						title?: string;
						question?: { title: string };
					}) => row.subject ?? row.title ?? row.question?.title,
				)
				.sort();
		};
		for (const [scope, file] of [
			["mail", "messages.json"],
			["matters", "matters.json"],
			["voting", "contests.json"],
		] as const) {
			expect(await names(scope, file, 2030)).toEqual(["evening", "late"]);
			expect(await names(scope, file, 2031)).toEqual(["january"]);
		}
	}));
