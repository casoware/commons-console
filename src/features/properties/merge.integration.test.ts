import { randomUUID as uid } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { expect, it } from "vitest";
import * as s from "#/db/schema";
import { createDraft, issueInvoice } from "../billing/invoices.server";
import { allocateReceipt } from "../billing/settlement.server";
import { associations } from "../migration/testing";
import {
	changeMerge,
	findPair,
	listMerges,
	previewMerge,
} from "./merge.server";

const association = associations();
type Row = Record<string, unknown>;
type Kit = Parameters<Parameters<typeof association>[0]>[0];

// One owner entered twice: once for the first home, once for the second home
// and, for other years, for the first one as well.
async function twice(kit: Kit) {
	const { db, pool, a } = kit;
	const chart = await kit.chart();
	const by = { createdBy: a.userId };
	const ids = {
		stays: uid(),
		goes: uid(),
		tenant: uid(),
		first: uid(),
		second: uid(),
		firstLink: uid(),
		firstAgain: uid(),
		secondLink: uid(),
	};
	await db.insert(s.people).values([
		{ id: ids.stays, name: "Ana Rivera", kind: "individual", ...by },
		{
			id: ids.goes,
			name: "RIVERA, ANA",
			kind: "individual",
			email: "ana@example.test",
			phone: "555-0100",
			...by,
		},
		{ id: ids.tenant, name: "Sam Tenant", kind: "individual", ...by },
	]);
	await db.insert(s.properties).values(
		(["first", "second"] as const).map((key, i) => ({
			id: ids[key],
			lotId: String(i + 1),
			streetAddress: `${i + 1} Maple Hollow`,
			status: "active" as const,
			...by,
		})),
	);
	const link = {
		role: "owner" as const,
		residence: "unknown" as const,
		...by,
	};
	await db.insert(s.propertyRelationships).values([
		{
			...link,
			id: ids.firstLink,
			propertyId: ids.first,
			personId: ids.stays,
			startsOn: "2020-01-01",
		},
		{
			...link,
			id: ids.firstAgain,
			propertyId: ids.first,
			personId: ids.goes,
			startsOn: "2018-05-01",
			endsOn: "2021-01-01",
		},
		{
			...link,
			id: ids.secondLink,
			propertyId: ids.second,
			personId: ids.goes,
			startsOn: "2022-01-01",
			residence: "resident",
		},
	]);
	await db.insert(s.propertyRecords).values({
		id: uid(),
		propertyId: ids.first,
		relationshipId: ids.firstAgain,
		kind: "letter",
		summary: "Welcome letter",
		occurredOn: "2018-06-01",
		...by,
	});
	await db.insert(s.deliveryContacts).values([
		{
			relationshipId: ids.firstAgain,
			propertyId: ids.first,
			primary: true,
			...by,
		},
		{
			relationshipId: ids.firstLink,
			propertyId: ids.first,
			primary: false,
			...by,
		},
	]);
	await db.insert(s.contactChoices).values({
		personId: ids.goes,
		revision: 1,
		postal: true,
		emailNotice: true,
		shareName: false,
		shareEmail: false,
		sharePhone: false,
		shareAddress: false,
		...by,
	});
	const invoice = async (payerId: string, propertyId: string) => {
		const id = uid();
		await db.transaction(async (tx) => {
			await createDraft(tx, a, id, {
				payerId,
				propertyId,
				fundId: chart.fund.id,
				issueDate: "2025-03-01",
				dueDates: ["2025-04-01"],
				items: [
					{
						kind: "other",
						description: "Dues",
						quantity: 1000,
						unitCents: 10000,
						accountId: chart.id("4000"),
					},
				],
			});
			await issueInvoice(tx, a, id);
		});
		return id;
	};
	const pay = (
		payerId: string,
		propertyId: string,
		invoiceIds: string[],
		amount: number,
		reference: string = uid().slice(0, 8),
	) =>
		db.transaction((tx) =>
			allocateReceipt(tx, a, {
				kind: "check",
				id: uid(),
				payerId,
				propertyId,
				invoiceIds,
				fundId: chart.fund.id,
				amount,
				receivedOn: "2025-03-20",
				reference,
			}),
		);
	const bills = {
		first: await invoice(ids.stays, ids.first),
		second: await invoice(ids.goes, ids.second),
	};
	await pay(ids.stays, ids.first, [bills.first], 4000);
	await pay(ids.goes, ids.second, [bills.second], 12500);
	const matterId = uid();
	await db.insert(s.matters).values({
		id: matterId,
		title: "Fence",
		kind: "other",
		sensitivity: "board",
		summary: "A fence",
		actorId: a.userId,
	});
	await db.insert(s.matterSubjects).values(
		[ids.stays, ids.goes].map((person) => ({
			matterId,
			person,
			actorId: a.userId,
		})),
	);
	const noticeId = uid();
	await db.insert(s.notices).values({
		id: noticeId,
		kind: "official",
		title: "Road work",
		body: "Monday",
		audience: "owners",
		pinned: false,
		urgent: false,
		startsAt: new Date("2025-05-01"),
		expiresAt: new Date("2025-06-01"),
		createdBy: a.userId,
	});
	await db.insert(s.noticeDeliveries).values(
		[ids.stays, ids.goes].map((personId) => ({
			noticeId,
			personId,
			revision: 1,
			status: "sent" as const,
			reason: "Sent",
		})),
	);
	// Every row of everything that names a person or belongs to a home.
	const tables = [
		"person",
		"property_relationship",
		"property_record",
		"delivery_contact",
		"contact_choice",
		"journal_line",
		"journal_entry",
		"invoice",
		"billing_receipt",
		"receipt_allocation",
		"matter_subject",
		"notice_delivery",
		"voting_authority",
		"vote_participation",
		"recorded_vote",
		"home_invitation",
		"access_grant",
	];
	const everything = async () => {
		const all: Record<string, unknown[]> = {};
		for (const table of tables)
			all[table] = (
				await pool.query(
					`select to_jsonb(t) as row from "${table}" t order by to_jsonb(t)::text`,
				)
			).rows.map(({ row }) => row);
		return all;
	};
	// Per home and account, as every report adds it up.
	const balances = async () =>
		(
			await pool.query(
				`select l.property_id,l.account_id,sum(case side when 'debit' then cents else -cents end)::text as net,count(*)::int as lines
 from journal_line l group by 1,2 order by 1,2`,
			)
		).rows;
	const merge = async (survivorId = ids.stays, mergedId = ids.goes) => {
		const { digest } = await previewMerge(db, a, { survivorId, mergedId });
		return changeMerge(db, a, {
			action: "merge",
			survivorId,
			mergedId,
			digest,
			reason: "Entered twice",
		});
	};
	return { ...kit, ids, bills, invoice, pay, everything, balances, merge };
}

it("moves everything of the second record, keeps every balance, and puts it all back", () =>
	association(async (kit) => {
		const t = await twice(kit);
		const { db, a, ids } = t;
		const before = await t.everything();
		const sums = await t.balances();
		const plan = await previewMerge(db, a, {
			survivorId: ids.stays,
			mergedId: ids.goes,
		});
		expect(plan.refusals).toEqual([]);
		expect(
			Object.fromEntries(plan.moves.map((m) => [m.label, m.count])),
		).toEqual({
			"Relationships to homes": 2,
			Invoices: 1,
			Payments: 1,
			"Ledger lines": expect.any(Number),
		});
		// What the reader may not open moves too, and the rehearsal says so.
		expect(plan.hidden).toBe(true);
		expect(plan.homes.filter((home) => home.folded)).toHaveLength(1);
		expect(plan.fills.map((fill) => fill.label)).toEqual(["Email", "Phone"]);
		// The rehearsal wrote nothing.
		expect(await t.everything()).toEqual(before);

		const { id } = await t.merge();
		const after = await t.everything();
		for (const table of [
			"journal_line",
			"journal_entry",
			"invoice",
			"billing_receipt",
			"receipt_allocation",
			"property_record",
			"matter_subject",
			"notice_delivery",
		])
			expect(after[table]).toHaveLength(before[table].length);
		expect(await t.balances()).toEqual(sums);
		// Nothing but the payer of a posted line is different.
		const bare = (rows: unknown[]) =>
			(rows as Row[]).map(({ payer_id, ...row }) => JSON.stringify(row)).sort();
		expect(bare(after.journal_line)).toEqual(bare(before.journal_line));
		// An invoice and a receipt keep the name they were sent with. No reference
		// names the record that is gone.
		for (const rows of Object.values(after))
			for (const { former_person_id, ...row } of rows as Row[])
				expect(Object.values(row)).not.toContain(ids.goes);
		const links = await db
			.select()
			.from(s.propertyRelationships)
			.where(eq(s.propertyRelationships.personId, ids.stays));
		expect(
			links.map((row) => [row.propertyId, row.startsOn, row.endsOn]).sort(),
		).toEqual(
			[
				[ids.first, "2018-05-01", null],
				[ids.second, "2022-01-01", null],
			].sort(),
		);
		const contacts = await db.select().from(s.deliveryContacts);
		expect(contacts).toMatchObject([
			{ relationshipId: ids.firstLink, primary: true },
		]);
		const [person] = await db
			.select()
			.from(s.people)
			.where(eq(s.people.id, ids.stays));
		expect(person).toMatchObject({ email: "ana@example.test", revision: 2 });
		// Both payments and the credit are one person's now.
		const audit = await db
			.select()
			.from(s.auditEvents)
			.where(eq(s.auditEvents.action, "person.merge"));
		expect(audit).toMatchObject([{ actorId: a.userId, subjectId: ids.stays }]);
		expect(await listMerges(db, a, ids.stays)).toMatchObject([
			{ id, name: "RIVERA, ANA", undoneAt: null },
		]);

		await changeMerge(db, a, { action: "undo", id, reason: "Two people" });
		const back = await t.everything();
		const [stays] = (back.person as { id: string; revision: number }[]).filter(
			(row) => row.id === ids.stays,
		);
		// Only the revision of the corrected contact details went on.
		expect(stays.revision).toBe(3);
		stays.revision = 1;
		for (const key of Object.keys(before))
			expect(back[key], key).toEqual(before[key]);
		await expect(
			changeMerge(db, a, { action: "undo", id, reason: "Again" }),
		).rejects.toThrow("undone already");
	}));

it("keeps posted lines closed to everything but a recorded merge", () =>
	association(async (kit) => {
		const { db, pool, a, ids } = await twice(kit);
		const refused = (query: string, values: string[] = []) =>
			expect(pool.query(query, values)).rejects.toThrow(
				"Posted journal records cannot be changed",
			);
		await refused("update journal_line set payer_id=$1 where payer_id=$2", [
			ids.stays,
			ids.goes,
		]);
		// A row of a merge does not open anything else, in its own transaction or
		// later.
		const insert = `insert into person_merge(survivor_id,merged_id,name,reason,moved,actor_id)
 values ('${ids.stays}','${ids.goes}','x','xxx','{}','${a.userId}')`;
		await refused(`${insert}; update journal_line set cents=cents+1`);
		await refused(
			`${insert}; update journal_line set payer_id='${ids.tenant}' where payer_id='${ids.goes}'`,
		);
		await refused(`${insert}; delete from journal_line`);
		await pool.query(insert);
		await refused("update journal_line set payer_id=$1 where payer_id=$2", [
			ids.stays,
			ids.goes,
		]);
		expect(
			await db
				.select()
				.from(s.journalLines)
				.where(eq(s.journalLines.payerId, ids.stays)),
		).not.toHaveLength(0);
	}));

it("refuses two accounts, a stale rehearsal and a person without the right", () =>
	association(async (kit) => {
		const t = await twice(kit);
		const { db, a, ids } = t;
		const look = { survivorId: ids.stays, mergedId: ids.goes };
		const stranger = await t.operator(["properties.view"]);
		await expect(previewMerge(db, stranger, look)).rejects.toThrow();
		const plan = await previewMerge(db, a, look);
		await expect(
			changeMerge(db, stranger, {
				action: "merge",
				...look,
				digest: plan.digest,
				reason: "Entered twice",
			}),
		).rejects.toThrow();
		await t.pay(ids.goes, ids.second, [], 700);
		await expect(
			changeMerge(db, a, {
				action: "merge",
				...look,
				digest: plan.digest,
				reason: "Entered twice",
			}),
		).rejects.toThrow("Something changed since you looked");
		// One account goes along with its record.
		await t.resident(ids.goes);
		expect((await previewMerge(db, a, look)).account).toBe("moves");
		await t.resident(ids.stays);
		expect((await previewMerge(db, a, look)).refusals).toEqual([
			expect.stringContaining("own account"),
		]);
		await expect(t.merge()).rejects.toThrow("own account");
		expect(
			await findPair(db, stranger, {
				propertyId: ids.first,
				names: ["Ana Rivera", "RIVERA, ANA"],
			}),
		).toBe(null);
	}));

it("finds the two records behind two spellings of a name", () =>
	association(async (kit) => {
		const { db, a, ids } = await twice(kit);
		await db
			.update(s.people)
			.set({ name: "Ana M Rivera" })
			.where(eq(s.people.id, ids.goes));
		expect(
			await findPair(db, a, {
				propertyId: ids.first,
				names: ["RIVERA ANA", "Ana M Rivera"],
			}),
		).toMatchObject({ one: { id: ids.stays }, two: { id: ids.goes } });
		expect(
			await findPair(db, a, {
				propertyId: ids.first,
				names: ["Ana Rivera", "Somebody Else"],
			}),
		).toBe(null);
	}));

it("keeps every vote and refuses records that voted against each other", () =>
	association(async (kit) => {
		const t = await twice(kit);
		const { db, pool, a, ids } = t;
		const [meeting, contest] = [uid(), uid()];
		await pool.query(
			`insert into meeting(id,title,kind,audience,location,agenda,starts_at,ends_at,created_by)
 values ($1,'Annual','annual','board','Office','Agenda',now(),now()+interval '1 hour',$2)`,
			[meeting, a.userId],
		);
		await pool.query(
			`insert into vote_contest(id,meeting_id,meeting_revision,family_id,revision,binding,rules,question,created_by)
 values ($1,$2,1,$1,1,false,'{}','{"title":"New roof"}',$3)`,
			[contest, meeting, a.userId],
		);
		const cast = async (home: string, person: string, choice: number) => {
			const [seat, authority, entry] = [uid(), uid(), uid()];
			await pool.query(
				`insert into voting_seat(id,contest_id,property_id,label,state,created_by) values ($1,$2,$3,'Home','eligible',$4)`,
				[seat, contest, home, a.userId],
			);
			await pool.query(
				`insert into voting_authority(id,seat_id,name,person_id,role) values ($1,$2,'Owner',$3,'owner')`,
				[authority, seat, person],
			);
			await pool.query(
				`insert into vote_participation(id,seat_id,authority_id,channel,created_by) values ($1,$2,$3,'paper',$4)`,
				[entry, seat, authority, a.userId],
			);
			await pool.query("insert into recorded_vote values ($1,$2)", [
				entry,
				[choice],
			]);
			return entry;
		};
		await cast(ids.first, ids.stays, 0);
		const entry = await cast(ids.second, ids.goes, 1);
		const look = { survivorId: ids.stays, mergedId: ids.goes };
		// The choices of a ballot are not for somebody who only keeps the roster.
		expect((await previewMerge(db, a, look)).refusals).toEqual([
			"The voting records keep these two apart. Ask somebody who can see the votes.",
		]);
		await expect(t.merge()).rejects.toThrow("voting records");
		await pool.query(
			"update recorded_vote set choices='{0}' where participation_id=$1",
			[entry],
		);
		const before = await t.everything();
		await t.merge();
		const after = await t.everything();
		expect(after.recorded_vote).toEqual(before.recorded_vote);
		expect(after.vote_participation).toEqual(before.vote_participation);
		expect(
			await db
				.select()
				.from(s.votingAuthorities)
				.where(eq(s.votingAuthorities.personId, ids.stays)),
		).toHaveLength(2);
	}));

it("can be undone only while nothing later builds on it, newest first", () =>
	association(async (kit) => {
		const t = await twice(kit);
		const { db, a, ids } = t;
		const first = await t.merge();
		const second = await t.merge(ids.stays, ids.tenant);
		const undo = (id: string) =>
			changeMerge(db, a, { action: "undo", id, reason: "Two people" });
		await expect(undo(first.id)).rejects.toThrow("Undo the later merge");
		await undo(second.id);
		// A payment that the person made since belongs to neither half.
		await t.pay(ids.stays, ids.second, [], 300);
		const before = await t.everything();
		await expect(undo(first.id)).rejects.toThrow("can no longer be undone");
		expect(await t.everything()).toEqual(before);
		expect(
			await db
				.select()
				.from(s.personMerges)
				.where(
					and(
						eq(s.personMerges.id, first.id),
						eq(s.personMerges.survivorId, ids.stays),
					),
				),
		).toMatchObject([{ undoneAt: null }]);
	}));
