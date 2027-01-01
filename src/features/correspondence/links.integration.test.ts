import { randomUUID as uid } from "node:crypto";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import pg from "pg";
import { expect, it } from "vitest";
import * as s from "#/db/schema";
import { env } from "#/env";
import type { Anchor } from "./input";
import { change, panel } from "./links.server";

it("requires current grants at both ends of correspondence and opens evidence with the record", async () => {
	const name = `links_${uid().replaceAll("-", "")}`,
		admin = new pg.Pool({ connectionString: env.DATABASE_URL }),
		url = new URL(env.DATABASE_URL);
	url.pathname = `/${name}`;
	const pool = new pg.Pool({ connectionString: url.href }),
		db = drizzle(pool, { schema: s });
	try {
		await admin.query(`CREATE DATABASE "${name}"`);
		await migrate(db, { migrationsFolder: "drizzle" });
		async function account() {
			const id = uid(),
				sessionId = uid(),
				email = `${id}@example.test`;
			await db.insert(s.user).values({
				id,
				name: "Sample",
				email,
				twoFactorEnabled: true,
				emailVerified: true,
			});
			await db.insert(s.session).values({
				id: sessionId,
				userId: id,
				token: uid(),
				expiresAt: new Date(Date.now() + 300000),
				factorVerified: true,
			});
			await db.insert(s.accessGrants).values(
				["correspondence.view", "correspondence.manage"].map((action) => ({
					action,
					userId: id,
					role: "administrator",
				})),
			);
			return { userId: id, sessionId };
		}
		const a = await account(),
			reader = await account(),
			createdBy = a.userId;
		await db.insert(s.association).values({ administratorId: createdBy });
		const [box] = await db
			.insert(s.mailboxes)
			.values({
				actorId: createdBy,
				title: "Inbox",
				kind: "shared",
				address: "staff@example.test",
			})
			.returning();
		const [thread] = await db
			.insert(s.mailThreads)
			.values({ mailboxId: box.id, subject: "Private subject" })
			.returning();
		const propertyId = uid(),
			person = uid(),
			doc = uid(),
			evidence = uid(),
			relationship = uid();
		await db.insert(s.properties).values({
			id: propertyId,
			createdBy,
			status: "active",
			lotId: "1",
			streetAddress: "Place",
		});
		await db.insert(s.people).values({
			id: person,
			name: "Former owner",
			kind: "individual",
			createdBy,
		});
		await db.insert(s.propertyRelationships).values({
			id: relationship,
			propertyId,
			personId: person,
			role: "owner",
			residence: "unknown",
			startsOn: "2020-01-01",
			createdBy,
		});
		await db.insert(s.documents).values({
			id: doc,
			createdBy,
			currentVersion: 1,
			evidence: "contact",
		});
		await db.insert(s.documentVersions).values({
			id: evidence,
			documentId: doc,
			createdBy,
			name: "Restricted.pdf",
			byteCount: 1,
			sha256: "0".repeat(64),
			storageKey: uid(),
			version: 1,
			contentType: "application/pdf",
		});
		for (const { userId } of [a, reader])
			await db.insert(s.accessGrants).values({
				userId,
				action: "properties.view",
				propertyId,
				role: "administrator",
			});
		await db.insert(s.accessGrants).values(
			["mailbox.view", "mailbox.reply"].map((action) => ({
				userId: createdBy,
				action,
				mailboxId: box.id,
				role: "administrator",
			})),
		);
		const property = { kind: "property", id: propertyId } as const,
			mail = { kind: "thread", id: thread.id } as const,
			party = { kind: "person", id: person } as const;
		const read = (actor: typeof a, anchor: Anchor) =>
			panel(db, actor, { anchor, category: "person", search: "" });
		await db.insert(s.properties).values({
			id: uid(),
			createdBy,
			status: "active",
			lotId: "2",
			streetAddress: "12 Alder Lane",
		});
		await db
			.update(s.properties)
			.set({ streetAddress: "14 Alder Lane" })
			.where(eq(s.properties.id, propertyId));
		// A tolerant search still offers only the homes this actor may open.
		for (const [search, found] of [
			["14  ALDER ln.", ["14 Alder Lane"]],
			["alder", ["14 Alder Lane"]],
			["12 alder ln", []],
		] as const)
			expect(
				(
					await panel(db, a, { anchor: mail, category: "property", search })
				).options.map((c) => c.label),
			).toEqual([...found]);
		const link = {
			action: "link",
			thread: thread.id,
			target: property,
		} as const;
		await change(db, a, link);
		await change(db, a, { ...link, target: party });
		await expect(change(db, reader, link)).rejects.toThrow();
		const call = {
			action: "log",
			target: property,
			channel: "telephone",
			direction: "incoming",
			contact: "Public agency",
			summary: "Follow up",
			evidence,
			occurred: "2024-01-01",
		} as const;
		await change(db, a, call);
		await expect(change(db, reader, call)).rejects.toThrow();
		expect((await read(a, property)).contacts[0].file).toBe(evidence);
		const scoped = await read(reader, property);
		expect(scoped.linked).toHaveLength(0);
		expect(scoped.contacts[0].file).toBe(evidence);
		expect(JSON.stringify(scoped)).not.toContain("Private subject");
		await expect(read(reader, mail)).rejects.toThrow();
		const [both] = await db
			.insert(s.accessGrants)
			.values({
				userId: reader.userId,
				role: "administrator",
				action: "mailbox.view",
				mailboxId: box.id,
			})
			.returning();
		expect((await read(reader, property)).linked[0].label).toBe(
			"Private subject",
		);
		expect((await read(reader, mail)).linked).toHaveLength(2);
		await db
			.update(s.propertyRelationships)
			.set({ endsOn: "2024-02-01" })
			.where(eq(s.propertyRelationships.id, relationship));
		expect((await read(reader, mail)).linked).toHaveLength(1);
		expect(JSON.stringify(await read(reader, mail))).not.toContain(
			"Former owner",
		);
		await db
			.update(s.accessGrants)
			.set({ revokedAt: new Date() })
			.where(eq(s.accessGrants.id, both.id));
		expect((await read(reader, property)).linked).toHaveLength(0);
		const revisionId = uid(),
			submissionId = uid();
		await db.insert(s.accessGrants).values({
			userId: a.userId,
			action: "forms.review",
			role: "administrator",
		});
		await db.insert(s.publications).values({
			id: revisionId,
			familyId: uid(),
			revision: 1,
			section: "form",
			title: "Closed request",
			body: "",
			email: "",
			audience: "public",
			fields: [],
			createdBy,
		});
		await db.insert(s.submissions).values({
			id: submissionId,
			reviewerId: createdBy,
			answers: [],
			nonce: uid(),
			revisionId,
		});
		const submission = { kind: "submission", id: submissionId } as const;
		await change(db, a, { ...link, target: submission });
		expect((await read(a, mail)).linked).toHaveLength(2);
		await db
			.update(s.submissions)
			.set({ reviewerId: reader.userId })
			.where(eq(s.submissions.id, submissionId));
		expect((await read(a, mail)).linked).toHaveLength(1);
		await expect(read(a, submission)).rejects.toThrow();
		const [office] = await db
			.insert(s.offices)
			.values({ kind: "committee", title: "Review" })
			.returning();
		const committee = { ...reader, officeId: office.id };
		await db
			.insert(s.sessionOffice)
			.values({ officeId: office.id, sessionId: reader.sessionId });
		await db.insert(s.officeTerms).values({
			officeId: office.id,
			userId: reader.userId,
			endsAt: new Date(Date.now() + 300000),
		});
		await db.insert(s.accessGrants).values(
			["mailbox.view", "correspondence.view", "forms.review"].map((action) => ({
				action,
				officeId: office.id,
				role: "committee",
				mailboxId: action === "mailbox.view" ? box.id : null,
			})),
		);
		expect((await read(committee, mail)).linked).toHaveLength(0);
		await db
			.update(s.submissions)
			.set({ reviewerId: null, mailboxId: box.id })
			.where(eq(s.submissions.id, submissionId));
		const agenda = await read(committee, mail);
		expect(agenda.linked.map((l) => l.kind)).toEqual(["submission"]);
		expect((await read(committee, submission)).linked).toHaveLength(1);
		await expect(read(committee, property)).rejects.toThrow();
		await db
			.update(s.officeTerms)
			.set({ revokedAt: new Date() })
			.where(eq(s.officeTerms.officeId, office.id));
		await expect(read(committee, mail)).rejects.toThrow();
	} finally {
		await pool.end();
		await admin.query(`DROP DATABASE IF EXISTS "${name}"`);
		await admin.end();
	}
}, 30000);
