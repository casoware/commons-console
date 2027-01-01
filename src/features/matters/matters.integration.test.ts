import { randomUUID } from "node:crypto";
import { and, eq, isNull } from "drizzle-orm";
import { expect, it } from "vitest";
import * as schema from "#/db/schema";
import { panel } from "../correspondence/links.server";
import { visibleVersion } from "../documents/publications.server";
import { change as meetingChange } from "../meetings/input";
import { update, workspace } from "../meetings/meetings.server";
import { association } from "../migration/testing";
import { type Command, command, query } from "./input";
import { changeMatter, listMatters, readMatter } from "./matters.server";

it("opens a matter only to the offices and people it is for", () =>
	association(async ({ db, pool, a: owner, operator, addRoster, resident }) => {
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
		const [ana] = await db.select().from(schema.people);
		const staff = [
			"matters.view",
			"matters.manage",
			"properties.view",
			"accounting.view",
			"checklists.manage",
			"correspondence.view",
		];
		const board = await operator(staff);
		const mail: string[] = [];
		const save = (a: typeof board, input: Command) =>
			changeMatter(db, a, command.parse(input), async ({ to }) => {
				mail.push(to);
			});
		const list = (a: typeof board, input = {}) =>
			listMatters(db, a, query.parse(input));
		// Somebody acting in an office, with what that office may do.
		async function officer(title: string, actions: string[]) {
			const a = await operator([]);
			const [office] = await db
				.insert(schema.offices)
				.values({ title, kind: "officer" })
				.returning();
			await db.insert(schema.officeTerms).values({
				officeId: office.id,
				userId: a.userId,
				startsAt: new Date(Date.now() - 1000),
				endsAt: new Date(Date.now() + 3600000),
			});
			if (actions.length)
				await db.insert(schema.accessGrants).values(
					actions.map((action) => ({
						officeId: office.id,
						role: "officer" as const,
						action,
					})),
				);
			await db
				.insert(schema.sessionOffice)
				.values({ sessionId: a.sessionId, officeId: office.id });
			return { ...a, officeId: office.id };
		}
		const secretary = await officer("Secretary", staff);
		const treasurer = await officer("Treasurer", staff);
		const grounds = await officer("Grounds", ["matters.view"]);
		const counsel = await officer("Counsel", ["documents.view"]);
		const neighbor = await resident(ana.id);
		const details = {
			title: "Lien for 12 Alder Lane",
			kind: "lien" as const,
			sensitivity: "board" as const,
			officeId: treasurer.officeId,
			summary: "Unpaid assessments",
		};
		const lien = await save(board, {
			action: "open",
			details,
			subjects: [
				{ kind: "property", id: home.id },
				{ kind: "person", id: ana.id },
			],
		});
		const town = await save(board, {
			action: "open",
			details: {
				...details,
				title: "Street lights",
				kind: "town",
				sensitivity: "officers",
				officeId: "",
			},
		});
		const reads = async (id: string) => {
			const all = { board, secretary, treasurer, grounds, counsel, neighbor };
			const open: string[] = [];
			for (const [name, a] of Object.entries(all))
				if (
					await readMatter(db, a, id).then(
						() => true,
						() => false,
					)
				)
					open.push(name);
			return open;
		};
		// The board's own matter reaches the responsible office and no other.
		expect(await reads(lien)).toEqual(["board", "treasurer"]);
		expect(await reads(town)).toEqual([
			"board",
			"secretary",
			"treasurer",
			"grounds",
		]);
		expect((await list(grounds)).rows.map((r) => r.id)).toEqual([town]);
		await expect(list(neighbor)).rejects.toThrow();
		await expect(list(counsel)).rejects.toThrow();
		// A debt or a home stays closed to an office without that authority, also
		// when the matter itself is open to all officers.
		const shared = { ...details, sensitivity: "officers" as const };
		const { revision } = await readMatter(db, board, lien);
		await save(board, { action: "edit", id: lien, revision, details: shared });
		expect(await reads(lien)).toEqual(["board", "secretary", "treasurer"]);
		await save(board, {
			action: "edit",
			id: lien,
			revision: revision + 1,
			details: { ...shared, kind: "other" },
		});
		expect(await reads(lien)).not.toContain("grounds");
		await save(board, {
			action: "edit",
			id: lien,
			revision: revision + 2,
			details: { ...shared, sensitivity: "named" },
		}).then(
			() => {
				throw new Error("A person shut themselves out");
			},
			(error) => expect(error.message).toContain("could not open this matter"),
		);

		// An outside party opens one matter, and adds notes only when allowed.
		const entry = {
			action: "entry" as const,
			id: lien,
			kind: "question" as const,
			occurredOn: "2026-01-10",
			party: "",
			body: "May we add interest?",
		};
		await expect(
			save(board, {
				action: "invite",
				id: lien,
				userId: neighbor.userId,
				role: "Neighbor",
				write: false,
				endsOn: "",
			}),
		).rejects.toThrow("Residents cannot be added");
		await save(board, {
			action: "invite",
			id: lien,
			userId: counsel.userId,
			role: "Counsel",
			write: false,
			endsOn: "",
		});
		expect((await list(counsel)).rows.map((r) => r.id)).toEqual([lien]);
		expect(await reads(town)).not.toContain("counsel");
		await expect(save(counsel, entry)).rejects.toThrow();
		const members = async () =>
			(await readMatter(db, board, lien)).parties.filter((p) => !p.revokedAt);
		await save(board, {
			action: "remove",
			id: lien,
			partyId: (await members())[0].id,
		});
		expect(await reads(lien)).not.toContain("counsel");
		await save(board, {
			action: "invite",
			id: lien,
			userId: counsel.userId,
			role: "Counsel",
			write: true,
			endsOn: "",
		});
		await save(board, { ...entry, party: "Treasurer" });
		const question = (await readMatter(db, counsel, lien)).entries[0];
		expect((await list(board)).rows.find((r) => r.id === lien)?.questions).toBe(
			1,
		);
		// The answer carries its paper, which opens with the matter.
		async function file(by: string) {
			const id = randomUUID();
			await db.insert(schema.documents).values({
				id,
				createdBy: by,
				currentVersion: 1,
				evidence: "matter",
			});
			const [version] = await db
				.insert(schema.documentVersions)
				.values({
					id: randomUUID(),
					documentId: id,
					version: 1,
					createdBy: by,
					storageKey: id,
					name: "letter.pdf",
					contentType: "application/pdf",
					byteCount: 1,
					sha256: "0".repeat(64),
					category: "other",
				} as typeof schema.documentVersions.$inferInsert)
				.returning();
			return version.id;
		}
		const letter = await file(counsel.userId);
		const opens = async (a: typeof board) =>
			(
				await db
					.select({ id: schema.documentVersions.id })
					.from(schema.documentVersions)
					.where(
						and(
							eq(schema.documentVersions.id, letter),
							visibleVersion(a, "matter"),
						),
					)
			).length > 0;
		expect(await opens(board)).toBe(false);
		await expect(
			save(board, { ...entry, kind: "note", files: [letter] }),
		).rejects.toThrow();
		await save(counsel, {
			...entry,
			kind: "answer",
			body: "Yes, from the due date.",
			refersTo: question.id,
			files: [letter],
		});
		expect(await opens(board)).toBe(true);
		expect(await opens(grounds)).toBe(false);
		expect(await opens(neighbor)).toBe(false);
		expect((await list(board)).rows.find((r) => r.id === lien)?.questions).toBe(
			0,
		);
		const log = (await readMatter(db, treasurer, lien)).entries;
		expect(log).toMatchObject([
			{ kind: "answer", office: "Counsel", files: [{ name: "letter.pdf" }] },
			{ kind: "question", party: "Treasurer", office: null },
		]);
		// An outside party does nothing but add entries.
		for (const attempt of [
			{ action: "next", id: lien, title: "File the lien", dueOn: "" },
			{ action: "close", id: lien, revision: 3, outcome: "Paid", note: "" },
			{ action: "link", id: lien, subject: { kind: "person", id: ana.id } },
		] as Command[])
			await expect(save(counsel, attempt)).rejects.toThrow();

		// Nobody rewrites the log, not even in the database.
		for (const sql of [
			"update matter_entry set body='x'",
			"delete from matter_entry",
			"delete from matter_file",
		])
			await expect(pool.query(sql)).rejects.toThrow("cannot be changed");

		// The next step shows in the checklist, and only to readers of the matter.
		await save(board, {
			action: "next",
			id: lien,
			title: "File the lien",
			dueOn: "2030-01-31",
		});
		const listed = async (a: typeof board) =>
			(await workspace(db, a)).items.map((i) => [i.title, i.matter, i.dueOn]);
		expect(await listed(treasurer)).toEqual([
			["File the lien", details.title, "2030-01-31"],
		]);
		const clerk = await operator(["checklists.manage"]);
		expect(await listed(clerk)).toEqual([]);
		const [task] = await db.select().from(schema.workItems);
		const progress = {
			action: "progress" as const,
			id: task.id,
			revision: 1,
			status: "complete" as const,
			note: "Filed",
			evidenceId: "",
		};
		await expect(
			update(db, clerk, meetingChange.parse(progress)),
		).rejects.toThrow();
		await expect(
			panel(db, clerk, {
				anchor: { kind: "matter", id: lien },
				category: "property",
				search: "",
			}),
		).rejects.toThrow();
		const current = await readMatter(db, board, lien);
		await save(board, {
			action: "close",
			id: lien,
			revision: current.revision,
			outcome: "Paid in full",
			note: "",
		});
		const closed = await readMatter(db, treasurer, lien);
		expect(closed).toMatchObject({
			status: "closed",
			outcome: "Paid in full",
			actions: [{ status: "complete", note: "The matter was closed." }],
		});
		expect((await list(board)).rows.map((r) => r.id)).toEqual([town]);

		// Only adding a person sends mail, and only to that person.
		const [{ email }] = await db
			.select({ email: schema.user.email })
			.from(schema.user)
			.where(eq(schema.user.id, counsel.userId));
		expect(mail).toEqual([email, email]);

		// A term that ends closes the matter to the person who held it.
		await db
			.update(schema.officeTerms)
			.set({ revokedAt: new Date() })
			.where(eq(schema.officeTerms.userId, counsel.userId));
		expect(await reads(lien)).not.toContain("counsel");
		const audited = await db
			.select()
			.from(schema.auditEvents)
			.where(eq(schema.auditEvents.subjectId, lien));
		for (const action of ["open", "read", "entry", "invite", "remove", "close"])
			expect(audited.map((e) => e.action)).toContain(`matter.${action}`);
		expect(JSON.stringify(audited)).not.toContain("interest");
		expect(
			await db
				.select()
				.from(schema.matterParties)
				.where(isNull(schema.matterParties.revokedAt)),
		).toHaveLength(1);
		expect(owner.userId).not.toBe(board.userId);
	}));

it("keeps a matter for named people from everybody else", () =>
	association(async ({ db, operator }) => {
		const all = ["matters.view", "matters.manage", "accounting.view"];
		const president = await operator(all);
		const member = await operator(all);
		const [office] = await db
			.insert(schema.offices)
			.values({ title: "President", kind: "officer" })
			.returning();
		const open = (officeId: string) =>
			changeMatter(
				db,
				president,
				command.parse({
					action: "open",
					details: {
						title: "Complaint",
						kind: "legal",
						sensitivity: "named",
						officeId,
						summary: "",
					},
				}),
			);
		await expect(open("")).rejects.toThrow("Choose the responsible office");
		const id = await open(office.id);
		expect((await readMatter(db, president, id)).manages).toBe(true);
		await expect(readMatter(db, member, id)).rejects.toThrow();
		await changeMatter(
			db,
			president,
			command.parse({
				action: "invite",
				id,
				userId: member.userId,
				role: "Vice president",
				write: false,
				endsOn: "",
			}),
			async () => {},
		);
		expect(await readMatter(db, member, id)).toMatchObject({
			writes: false,
			manages: false,
		});
	}));
