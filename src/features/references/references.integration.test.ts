import { randomUUID } from "node:crypto";
import { expect, it } from "vitest";
import * as s from "#/db/schema";
import { associations } from "../migration/testing";
import { type Kind, places, readReference, screens } from "./kinds";
import { openRecord, referenceForMail } from "./open.server";
import { recordOf, referencesIn } from "./references.server";

const association = associations();
const earlier = associations("_record_references");
type Kit = Parameters<Parameters<typeof association>[0]>[0];

// One record of several kinds, with IDs that are the same in every copy.
const at = (n: number) =>
	`00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
async function records({ db, a }: Kit) {
	const createdBy = a.userId;
	await db.insert(s.properties).values(
		["12 Maple Way", "7 Birch Lane", "9 Birch Lane"].map((street, i) => ({
			id: at(i + 1),
			streetAddress: street,
			lotId: `lot ${i + 1}`,
			status: "active" as const,
			createdBy,
		})),
	);
	await db.insert(s.people).values({
		id: at(11),
		name: "Sample Person",
		kind: "individual",
		createdBy,
	});
	// Two versions of one form.
	for (const revision of [1, 2])
		await db.insert(s.publications).values({
			id: at(20 + revision),
			familyId: at(20),
			revision,
			section: "form",
			title: "Gate key",
			body: "",
			email: "",
			audience: "public",
			fields: [],
			createdBy,
		});
	await db.insert(s.mailboxes).values({
		id: at(30),
		title: "Board",
		kind: "Board",
		address: "board@example.test",
	});
	await db
		.insert(s.mailThreads)
		.values({ id: at(31), mailboxId: at(30), subject: "Gate" });
}
const given = async ({ pool }: Kit) =>
	Object.fromEntries(
		(
			await pool.query<{ record_id: string; reference: string }>(
				"select record_id,reference from record_reference",
			)
		).rows.map((row) => [row.record_id, row.reference]),
	);

it("gives each record one reference, and the same one in every upgrade", async () => {
	const results: Record<string, string>[] = [];
	for (let i = 0; i < 2; i++)
		await earlier(async (kit) => {
			await records(kit);
			// Delivery rules were removed. A later migration may add tables.
			const { notice_rule: _, ...before } = await kit.census();
			await kit.upgrade();
			expect(await kit.census()).toMatchObject(before);
			const all = await given(kit);
			// Accounts and mailboxes differ from copy to copy, or have none.
			delete all[kit.a.userId];
			results.push(all);
		});
	expect(results[1]).toEqual(results[0]);
	const [all] = results;
	expect(Object.keys(all).sort()).toEqual([1, 2, 3, 11, 20, 31].map(at).sort());
	expect(Object.values(all).map((one) => one.split("-")[0])).toEqual(
		expect.arrayContaining(["HOME", "PER", "FORM", "MAIL"]),
	);
	expect(new Set(Object.values(all)).size).toBe(6);
	for (const reference of Object.values(all))
		expect(readReference(reference)?.reference).toBe(reference);
	// A record that is added after the upgrade gets what the upgrade would give.
	await association(async (kit) => {
		await records(kit);
		expect(await given(kit)).toMatchObject(all);
	});
});

it("never gives a reference twice, not even one of a record that is gone", () =>
	association(async ({ db, pool, a }) => {
		const person = (id: string) =>
			db.insert(s.people).values({
				id,
				name: "Sample",
				kind: "individual",
				createdBy: a.userId,
			});
		const referenceOf = async (id: string) => (await referencesIn(db, id))[id];
		await person(at(1));
		const first = await referenceOf(at(1));
		await pool.query("delete from person where id=$1", [at(1)]);
		expect(await recordOf(db, first, "PER")).toBe(at(1));
		// A record whose ID leads to the same code gets another one.
		await pool.query(
			"update record_reference set record_id='gone' where record_id=$1",
			[at(1)],
		);
		await person(at(1));
		const second = await referenceOf(at(1));
		expect(second).toMatch(/^PER-/);
		expect(second).not.toBe(first);
		await expect(
			pool.query("insert into record_reference values ('other',$1)", [first]),
		).rejects.toThrow("record_reference_reference_unique");
	}));

it("opens a record for those who may, and tells everybody else nothing", () =>
	association(async (kit) => {
		const { db, operator, a } = kit;
		await records(kit);
		const all = await given(kit);
		const home = all[at(1)];
		const none = await operator([]);
		expect(await openRecord(db, a, "/app/properties", home)).toEqual({
			kind: "HOME",
			id: at(1),
			reference: home,
			page: null,
			words: "12-maple-way",
			superuser: false,
		});
		// As somebody types it.
		expect(
			await openRecord(db, a, "/app/properties", ` ${home.toLowerCase()} `),
		).toMatchObject({ id: at(1) });
		// No name in the address of a person.
		expect(
			await openRecord(db, a, "/app/properties", all[at(11)]),
		).toMatchObject({ kind: "PER", words: null });
		// Without the right, on another screen, and for a guess: the same answer.
		for (const [who, screen, reference] of [
			[none, "/app/properties", home],
			[a, "/app/matters", home],
			[a, "/app/properties", "HOME-ZZZZZ"],
			[a, "/app/properties", at(1)],
			[a, "/app/properties", "HOME"],
			[a, "/app/inbox", all[at(31)]],
		] as const)
			expect(await openRecord(db, who, screen, reference)).toBeNull();
		const nobody = await recordOf(db, "HOME-ZZZZZ", "HOME");
		expect(await recordOf(db, home, "PER")).toBe(nobody);
		expect(await recordOf(db, at(1), "HOME")).toBe(nobody);
		expect(await recordOf(db, null, "HOME")).toBe(nobody);
		// Every kind has a rule, which refuses a record that is not there.
		const root = await operator(["access.manage"]);
		for (const [n, kind] of (Object.keys(places) as Kind[]).entries()) {
			const reference = `${kind}-Z${String(22222 + n)
				.slice(-4)
				.replace(/[01]/g, "X")}`;
			await db
				.insert(s.recordReferences)
				.values({ recordId: randomUUID(), reference });
			for (const screen of screens)
				expect(await openRecord(db, root, screen, reference)).toBeNull();
		}
	}));

it("opens the conversation of a message that was sent before references", () =>
	association(async (kit) => {
		const { db, operator, a } = kit;
		await records(kit);
		const [box, thread] = [at(30), at(31)];
		const reader = await operator([]);
		await db.insert(s.accessGrants).values({
			userId: reader.userId,
			role: "administrator",
			action: "mailbox.view",
			mailboxId: box,
		});
		const { [thread]: reference } = await given(kit);
		expect(await referenceForMail(db, reader, "/app/inbox", thread)).toBe(
			reference,
		);
		for (const [who, screen, id] of [
			[a, "/app/inbox", thread],
			[reader, "/app/inbox", randomUUID()],
			[reader, "/app/matters", thread],
			// What else the message could name.
			[reader, "/app/inbox", box],
		] as const)
			expect(await referenceForMail(db, who, screen, id)).toBeNull();
	}));
