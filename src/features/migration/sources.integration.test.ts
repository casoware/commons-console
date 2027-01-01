import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { expect, it } from "vitest";
import * as schema from "#/db/schema";
import { can } from "../access/access-sql.server";
import { importedPayments, ownImported } from "../billing/read.server";
import { allocateReceipt, reverseReceipt } from "../billing/settlement.server";
import { archiveData } from "./history.server";
import type { Options } from "./history-model";
import type { Layout } from "./input";
import { loadMigration, tryMapping } from "./preview.server";
import { association } from "./testing";

const fixed = (otherwise: string) => ({
	parts: [],
	join: " " as const,
	otherwise,
});
const today = new Date().toISOString().slice(0, 10);
// As a commercial product writes it: a title line, names in two columns, dates
// month first, money with a sign, and one home that nobody has claimed.
const members = `Maple Hollow member export
Address 1,City,State,ZIP,First Name,Last Name,Email,Owner type,Role,Member since,Balance
12 Oak Drive,Mapleton,NY,10001,Ada,Birch,ada@example.test,Person,On title,3/14/2019,"$1,250.50"
12 Oak Dr.,Mapleton,NY,10001,Ben,Birch,,Person,On title,3/14/2019,$0.00
14 Oak Drive,Mapleton,NY,10001,Cedar,Family Trust,cedar@example.test,Trust,On title,12/31/2020,$75.00
16 Oak Drive,Mapleton,NY,10001,,,,,,,$0.00
18 Oak Drive,Mapleton,NY,10001,Dana,Elm,dana@example.test,LLC,On title,1/2/2021,($10.25)
18 Oak Drive,Mapleton,NY,10001,Finn,Fir,,Person,Renting,6/1/2024,$0.00
`;
const roster: Layout = {
	sheet: 0,
	header: 1,
	end: 8,
	dates: "mdy",
	sequence: { prefix: "", start: 1 },
	recipients: true,
	mapping: {
		street: 0,
		name: { parts: [{ column: 4 }, { column: 5 }], join: " " },
		mailing: {
			parts: [{ column: 0 }, { column: 1 }, { column: 2 }, { column: 3 }],
			join: ", ",
		},
		email: 6,
		kind: 7,
		relation: {
			parts: [{ column: 8 }],
			join: " ",
			values: { "on title": "owner", renting: "tenant" },
		},
		starts: 9,
		amount: 10,
	},
};
const plain: Layout = {
	sheet: 0,
	header: 0,
	end: 2,
	sequence: { prefix: "N", start: 1 },
	mapping: { street: 0, name: 1, starts: fixed("2020-01-01") },
};

const charges = `Due Date,Home,Invoice,Status,Owed,Statement
4/10/2025,12 Oak Dr,INV-1,Late,"$1,250.50",birch.pdf
4/10/2025,14 Oak Drive,INV-2,Late,$75.00,
4/10/2025,18 Oak Drive,INV-3,Paid,$178.34,
`;
const receivables = (sourceId: string): Options => ({
	sourceId,
	agreement: "Board minutes",
	strategy: "opening",
	cutover: "2025-12-31",
	plan: {
		type: "records",
		sheet: 0,
		header: 0,
		dates: "mdy",
		several: "first",
		mapping: {
			category: {
				parts: [{ column: 3 }],
				join: " ",
				values: { late: "invoice", paid: "skip" },
			},
			id: 2,
			date: 0,
			street: 1,
			amount: 4,
			label: fixed("Open balance"),
			fund: fixed("OP"),
			offset: fixed("3000"),
			attachment: 5,
		},
		rows: [{ row: 2, late: 16000, legal: 30000 }],
	},
});
const bank = (sourceId: string): Options => ({
	sourceId,
	agreement: "December statement",
	strategy: "opening",
	cutover: "2025-12-31",
	plan: {
		type: "records",
		sheet: 0,
		header: 0,
		dates: "mdy",
		mapping: {
			category: fixed("opening"),
			id: 0,
			date: 1,
			amount: 2,
			fund: fixed("OP"),
			debit: fixed("1000"),
			offset: fixed("3000"),
		},
	},
});
const bankSheet = 'Account,Date,Balance\nChecking,12/31/2025,"$5,000.00"\n';

it("imports a prior system's member export as it is, and a rehearsal leaves no trace", async () => {
	await association(async (kit) => {
		const { db, a, files, stage, change, review, confirm } = kit;
		const source = await stage(members);
		const info = await loadMigration(db, a, { source }, files);
		expect(info.sheets[0].suggested.roster).toMatchObject({
			header: 1,
			mapping: {
				street: 0,
				name: { parts: [{ column: 4 }, { column: 5 }] },
				email: 6,
			},
		});
		const trial = (dates: "iso" | "mdy") =>
			tryMapping(
				db,
				a,
				{
					source,
					sheet: 0,
					header: 1,
					dates,
					mapping: {
						starts: 9,
						amount: 10,
						relation: 8,
						name: { parts: [{ column: 4 }, { column: 5 }], join: " " },
					},
				},
				files,
			);
		const iso = await trial("iso");
		expect(iso.fields.starts.failed).toBe(5);
		const us = await trial("mdy");
		expect(us.fields.starts).toMatchObject({ failed: 0, blank: 1 });
		expect(us.fields.starts.samples[0].value).toBe("2019-03-14");
		expect(us.fields.name.samples[0].value).toBe("Ada Birch");
		expect(us.fields.amount.samples[0].value).toBe("$1,250.50");
		expect(us.fields.relation.words.map((w) => w.text)).toEqual([
			"On title",
			"",
			"Renting",
		]);

		const previewId = await change({ kind: "map", id: source, layout: roster });
		const found = await review(source, previewId);
		expect(found.rows.flatMap((r) => r.issues)).toEqual([]);
		expect(found.controls).toEqual({
			records: 6,
			lots: 4,
			people: 5,
			unowned: 1,
			skipped: 0,
			amount: "131525",
		});
		expect(found.rows.map((r) => r.lot)).toEqual([
			"1",
			"1",
			"2",
			"3",
			"4",
			"4",
		]);
		await confirm(source, previewId);
		const options: Options = {
			sourceId: source,
			agreement: "Board minutes",
			plan: { type: "roster", previewId },
		};
		const before = await kit.census();
		const rehearsal = await kit.rehearse(options);
		expect(await kit.census()).toEqual(before);
		expect(rehearsal.id).toBeNull();
		expect(rehearsal.created).toMatchObject({
			homes: { length: 4 },
			people: { length: 5 },
			links: { length: 5 },
			recipients: { length: 3 },
		});
		expect(rehearsal.rows[3].outcome).toBe("New home, lot 3 · No owner yet");

		const id = await kit.apply(options);
		const after = await kit.census();
		expect(
			await kit.act({
				kind: "apply",
				options,
				confirmation: {
					snapshot: "0".repeat(64),
					rows: 1,
					debits: "0",
					archived: "0",
					attachments: 0,
				},
			}),
		).toMatchObject({ id });
		expect(await kit.census()).toEqual(after);
		const parties = await db.select().from(schema.people);
		expect(Object.fromEntries(parties.map((p) => [p.name, p.kind]))).toEqual({
			"Ada Birch": "individual",
			"Ben Birch": "individual",
			"Cedar Family Trust": "trust",
			"Dana Elm": "entity",
			"Finn Fir": "individual",
		});
		expect(parties.find((p) => p.name === "Ada Birch")?.mailingAddress).toBe(
			"12 Oak Drive, Mapleton, NY, 10001",
		);
		const links = await db.select().from(schema.propertyRelationships);
		expect(links.filter((l) => l.role === "owner")).toHaveLength(4);
		expect(links.find((l) => l.role === "tenant")?.startsOn).toBe("2024-06-01");
		const view = await loadMigration(db, a, {}, files);
		expect(view.unowned.map((h) => h.street)).toEqual(["16 Oak Drive"]);
		// A roster settles neither the cutover nor the strategy.
		expect((await archiveData(db, a, "")).basis).toBeNull();
	});
}, 30000);

it("adds a co-owner to an owned home only after a decision for that row", async () => {
	await association(async (kit) => {
		const { db, a, stage, change, review, confirm } = kit;
		await kit.addRoster("Address,Name\n12 Oak Drive,Ada Birch\n", plain);
		// The next export lists the first owner again, and a second one.
		const source = await stage(
			"Address,Name\n12 OAK DR,ADA BIRCH\n12 Oak Drive,Gus Hazel\n",
		);
		const layout = { ...plain, end: 3 };
		const id = await change({ kind: "map", id: source, layout });
		const found = await review(source, id);
		expect(found.rows[0]).toMatchObject({ issues: [], lot: "N1" });
		expect(found.rows[0].notes[0]).toContain("Nothing is added");
		expect(found.rows[1].issues.join()).toContain("Already owned by Ada Birch");
		await expect(confirm(source, id)).rejects.toThrow("Resolve");
		const row = found.rows[1];
		const decision = {
			kind: "include" as const,
			reason: "Deed checked",
			lot: "",
			street: row.street,
			name: row.name,
			person: "",
			match: null,
		};
		const decide = (revision: number, join?: true) =>
			change({
				kind: "decide",
				id,
				revision,
				row: row.key,
				decision: { ...decision, join },
			});
		await decide(1);
		await expect(confirm(source, id)).rejects.toThrow("Resolve");
		await decide(2, true);
		await confirm(source, id);
		const options: Options = {
			sourceId: source,
			agreement: "Deed",
			plan: { type: "roster", previewId: id },
		};
		// A change to the roster after the confirmation calls for a new review.
		await db
			.update(schema.people)
			.set({ phone: "555-0100", revision: 2 })
			.where(eq(schema.people.name, "Ada Birch"));
		await expect(kit.rehearse(options)).rejects.toThrow("Review them again");
		await change({ kind: "reopen", id, revision: 4 });
		await confirm(source, id);
		await kit.apply(options);
		expect(await db.select().from(schema.people)).toHaveLength(2);
		expect(await db.select().from(schema.properties)).toHaveLength(1);
		expect(await db.select().from(schema.propertyRelationships)).toHaveLength(
			2,
		);
		await expect(change({ kind: "reopen", id, revision: 6 })).rejects.toThrow(
			"Undo its batch",
		);
		expect((await archiveData(db, a, "gus")).rows).toHaveLength(1);
	});
}, 30000);

it("posts several worksheets, ties the opening to outside balances, then closes it", async () => {
	await association(async (kit) => {
		const { db, a, files, stage, rehearse, apply, act } = kit;
		await kit.addRoster(members, roster);
		const { fund } = await kit.chart();
		const source = await stage(charges);
		const options = receivables(source);
		expect((await rehearse(options)).blockers.join()).toContain(
			"Add the supporting file birch.pdf",
		);
		await stage("synthetic statement", "Birch.pdf");

		const before = await kit.census();
		const rehearsal = await rehearse(options);
		expect(await kit.census()).toEqual(before);
		expect(rehearsal.blockers).toEqual([]);
		expect(rehearsal.totals).toMatchObject({
			rows: 2,
			skipped: 1,
			debits: "132550",
			invoices: "132550",
			attachments: 1,
		});
		expect(rehearsal.created).toMatchObject({ invoices: 2, entries: 2 });
		expect(rehearsal.postings).toEqual([
			{
				fund: "OP",
				account: "1100",
				name: "Receivables",
				debit: "132550",
				credit: "0",
			},
			{
				fund: "OP",
				account: "3000",
				name: "Opening balances",
				debit: "0",
				credit: "132550",
			},
		]);
		expect(rehearsal.rows[0].outcome).toContain("Late fees $160.00");
		expect(rehearsal.rows[2].outcome).toBe("Left out · Paid");

		await apply(options);
		const [bill] = await db
			.select()
			.from(schema.invoices)
			.where(eq(schema.invoices.totalCents, 125050));
		expect(bill.number).toBe(1);
		expect(bill.items.map((i) => i.unitCents)).toEqual([79050, 16000, 30000]);
		expect(bill.snapshot.recipient.name).toBe("Ada Birch");
		expect(await kit.imbalance()).toEqual([]);

		// Until the declaration, more worksheets may follow at the same cutover.
		const statement = bank(await stage(bankSheet));
		expect(
			(await rehearse({ ...statement, cutover: "2025-11-30" })).blockers.join(),
		).toContain("another cutover");
		await apply(statement);
		expect(await kit.imbalance()).toEqual([]);

		const payments = await apply({
			sourceId: await stage(
				"Payer,Type,Receipt,Amount,Paid on,Address\nAda Birch,2025 dues,R-1,$178.34,3/18/2025 9:04 AM,12 Oak Drive\nGus,Transfer fee,R-2,$100.00,5/2/2025,1 Elsewhere\n",
			),
			agreement: "Export",
			strategy: "opening",
			cutover: "2025-12-31",
			plan: {
				type: "records",
				sheet: 0,
				header: 0,
				dates: "mdy",
				mapping: {
					category: fixed("payment"),
					payer: 0,
					label: 1,
					id: 2,
					amount: 3,
					date: 4,
					street: 5,
				},
			},
		});
		const [run] = await db
			.select()
			.from(schema.migrationRuns)
			.where(eq(schema.migrationRuns.id, payments));
		expect(run.totals).toMatchObject({ archived: "27834", debits: "0" });
		const history = await importedPayments(db, can(a, "accounting.view"));
		expect(history.map((p) => [p.date, p.amount, !!p.propertyId])).toEqual([
			["2025-05-02", 10000, false],
			["2025-03-18", 17834, true],
		]);
		const visitor = await kit.operator(["migration.manage"]);
		expect(await importedPayments(db, can(visitor, "accounting.view"))).toEqual(
			[],
		);
		expect(await importedPayments(db, ownImported(visitor))).toEqual([]);
		// Each approved owner sees only the payments of their own profile.
		const resident = async (name: string) => {
			const actor = await kit.operator([]);
			const [link] = await db
				.select({
					id: schema.propertyRelationships.id,
					property: schema.propertyRelationships.propertyId,
				})
				.from(schema.propertyRelationships)
				.innerJoin(
					schema.people,
					eq(schema.people.id, schema.propertyRelationships.personId),
				)
				.where(eq(schema.people.name, name));
			const [grant] = await db
				.insert(schema.accessGrants)
				.values({
					userId: actor.userId,
					role: "resident",
					action: "home.view",
					propertyId: link.property,
				})
				.returning();
			await db.insert(schema.invitations).values({
				relationshipId: link.id,
				userId: actor.userId,
				email: `${actor.userId}@example.test`,
				expiresOn: "2099-01-01",
				claimedAt: new Date(),
				approvedAt: new Date(),
				approvedBy: a.userId,
				grantId: grant.id,
				createdBy: a.userId,
			});
			return actor;
		};
		const ada = await resident("Ada Birch");
		const seen = () => importedPayments(db, ownImported(ada));
		expect((await seen()).map((p) => p.amount)).toEqual([17834]);
		for (const name of ["Ben Birch", "Cedar Family Trust"])
			expect(
				await importedPayments(db, ownImported(await resident(name))),
			).toEqual([]);

		const declaration = {
			kind: "declare",
			strategy: "opening",
			cutover: "2025-12-31",
			agreement: "Treasurer's opening statement",
		};
		const line = (account: string, cents: string) => ({
			fund: fund.code,
			account,
			cents,
		});
		await expect(
			act({
				...declaration,
				lines: [line("1000", "500000"), line("1100", "132500")],
			}),
		).rejects.toThrow("1100 Receivables: the ledger has $1,325.50");
		await expect(
			act({ ...declaration, lines: [line("1000", "500000")] }),
		).rejects.toThrow("you entered nothing");
		await act({
			...declaration,
			lines: [line("1000", "500000"), line("1100", "132550")],
		});
		expect((await archiveData(db, a, "")).opening?.cutover).toBe("2025-12-31");
		const late = bank(
			await stage(bankSheet.replace("Checking", "Second account")),
		);
		expect((await rehearse(late)).blockers.join()).toContain(
			"declared complete",
		);
		await act({ kind: "undo", id: payments, reason: "Wrong file" });
		expect(await seen()).toEqual([]);
		const [posted] = await db
			.select()
			.from(schema.migrationRuns)
			.where(eq(schema.migrationRuns.sourceId, statement.sourceId));
		await expect(
			act({ kind: "undo", id: posted.id, reason: "Too late" }),
		).rejects.toThrow("declared complete");
		expect((await loadMigration(db, a, {}, files)).unowned).toHaveLength(1);
	});
}, 40000);

it("undoes the latest batch by linked reversal, and only while nothing depends on it", async () => {
	await association(async (kit) => {
		const { db, a, stage, apply, act } = kit;
		const people = await kit.addRoster(members, roster);
		const { fund, period } = await kit.chart();
		await stage("synthetic statement", "birch.pdf");
		const undo = (id: string, actor = a) =>
			act({ kind: "undo", id, reason: "Wrong export" }, actor);
		const options = receivables(await stage(charges));
		const first = await apply(options);
		await expect(undo(people)).rejects.toThrow("later batches");

		const [bill] = await db
			.select()
			.from(schema.invoices)
			.where(eq(schema.invoices.totalCents, 7500));
		const payment = randomUUID();
		await db.transaction((tx) =>
			allocateReceipt(tx, a, {
				id: payment,
				kind: "check",
				payerId: bill.payerId,
				propertyId: bill.propertyId ?? undefined,
				fundId: fund.id,
				amount: 7500,
				receivedOn: "2025-12-31",
				invoiceIds: [bill.id],
				reference: "Check 12",
			}),
		);
		const untouched = await kit.census();
		await expect(undo(first)).rejects.toThrow("Reverse that payment first");
		await db.transaction((tx) =>
			reverseReceipt(tx, a, {
				action: "reverse",
				id: payment,
				accountingDate: "2025-12-31",
				reason: "Entered in error",
			}),
		);
		const lock = (locked: boolean) =>
			db
				.update(schema.fiscalPeriods)
				.set({ locked })
				.where(eq(schema.fiscalPeriods.id, period.id));
		await lock(true);
		await expect(undo(first)).rejects.toThrow("period of this batch is closed");
		await lock(false);
		const clerk = await kit.operator(["migration.manage", "properties.view"]);
		await expect(undo(first, clerk)).rejects.toThrow("right to correct");
		expect((await kit.census()).archive_record).toBe(untouched.archive_record);

		const entries = await db.select().from(schema.journalEntries);
		await undo(first);
		const now = await db.select().from(schema.journalEntries);
		// Nothing posted was changed or removed. Each entry has its own reversal.
		for (const entry of entries)
			expect(now.find((e) => e.id === entry.id)).toEqual(entry);
		const ids = (
			await db
				.select()
				.from(schema.archiveRecords)
				.where(eq(schema.archiveRecords.runId, first))
		).map((r) => r.entryId);
		expect(ids).toHaveLength(2);
		for (const id of ids) {
			const reversal = now.find((e) => e.reversalOf === id);
			expect(reversal?.accountingDate).toBe("2025-12-31");
		}
		expect(await kit.imbalance()).toEqual([]);
		const { rows: net } = await kit.pool.query(
			"select account_code from journal_line group by 1 having sum(case side when 'debit' then cents else -cents end)<>0",
		);
		expect(net).toEqual([]);
		const settled = await kit.census();
		await undo(first);
		expect(await kit.census()).toEqual(settled);

		// The same sheet can come back, and go again.
		const second = await apply(options);
		expect(second).not.toBe(first);
		await undo(second);
		// The roster is now the latest batch, but posted history names its homes.
		await expect(undo(people)).rejects.toThrow("Posted history stays");
		expect(await db.select().from(schema.properties)).toHaveLength(4);
	});
}, 40000);

it("removes an unposted roster batch completely and refuses once its records are in use", async () => {
	await association(async (kit) => {
		const { db, act } = kit;
		const empty = await kit.census();
		const id = await kit.addRoster(members, roster);
		await act({ kind: "undo", id, reason: "Wrong export" });
		const after = await kit.census();
		for (const table of [
			"property",
			"person",
			"property_relationship",
			"delivery_contact",
			"archive_record",
		])
			expect(after[table]).toBe(empty[table]);
		const [event] = await db
			.select()
			.from(schema.auditEvents)
			.where(eq(schema.auditEvents.action, "migration.undo"));
		expect(event.metadata).toMatchObject({ homes: 4, people: 5 });

		const again = await kit.addRoster(
			members.replace("member export", "2"),
			roster,
		);
		const [home] = await db.select().from(schema.properties);
		await db.insert(schema.propertyRecords).values({
			id: randomUUID(),
			propertyId: home.id,
			kind: "phone",
			summary: "Called about the move",
			occurredOn: today,
			createdBy: kit.a.userId,
		});
		const used = await kit.census();
		await expect(
			act({ kind: "undo", id: again, reason: "Wrong export" }),
		).rejects.toThrow("a note or evidence in Properties");
		expect(await kit.census()).toEqual(used);
	});
}, 30000);

it("imports a chart of accounts with suggested codes and leaves headings out", async () => {
	await association(async (kit) => {
		const source = await kit.stage(
			"Account name,Type,Parent account\nUtilities,Expense,\nWater,Expense,Utilities\nPower,Expense,Utilities\nChecking,Bank,\nDues,Income,\n",
		);
		const options: Options = {
			sourceId: source,
			agreement: "Treasurer",
			plan: {
				type: "accounts",
				sheet: 0,
				header: 0,
				mapping: { name: 0, kind: 1, parent: 2 },
			},
		};
		const before = await kit.census();
		const rehearsal = await kit.rehearse(options);
		expect(await kit.census()).toEqual(before);
		expect(rehearsal.rows.map((r) => r.outcome)).toEqual([
			"Left out · Heading for other accounts",
			"Adds 5000 · Expense",
			"Adds 5010 · Expense",
			"Adds 1000 · Asset",
			"Adds 4000 · Income",
		]);
		const id = await kit.apply(options);
		expect(await kit.db.select().from(schema.ledgerAccounts)).toHaveLength(4);
		await kit.act({ kind: "undo", id, reason: "Other chart" });
		expect(await kit.db.select().from(schema.ledgerAccounts)).toHaveLength(0);
	});
}, 30000);

it("lets no one without the migration grants read or change anything", async () => {
	await association(async (kit) => {
		const { db, files, stage, change, act, operator } = kit;
		const source = await stage(members);
		const previewId = await change({ kind: "map", id: source, layout: roster });
		await kit.confirm(source, previewId);
		const options: Options = {
			sourceId: source,
			agreement: "Minutes",
			plan: { type: "roster", previewId },
		};
		const before = await kit.census();
		const stranger = await operator([
			"properties.view",
			"properties.correct",
			"accounting.view",
			"accounting.post",
			"accounting.correct",
		]);
		// Migration grants alone do not write to the roster or the chart.
		const reader = await operator(["migration.manage", "properties.view"]);
		const added = await kit.census();
		await expect(
			tryMapping(
				db,
				stranger,
				{ source, sheet: 0, header: 1, mapping: {} },
				files,
			),
		).rejects.toThrow();
		await expect(archiveData(db, stranger, "")).rejects.toThrow();
		for (const actor of [stranger, reader]) {
			await expect(act({ kind: "rehearse", options }, actor)).rejects.toThrow();
			await expect(
				act(
					{
						kind: "declare",
						strategy: "opening",
						cutover: "2025-12-31",
						agreement: "None",
						lines: [],
					},
					actor,
				),
			).rejects.toThrow();
		}
		await expect(
			act({ kind: "undo", id: randomUUID(), reason: "None" }, stranger),
		).rejects.toThrow();
		expect(await kit.census()).toEqual(added);
		expect(before.migration_run).toBe("0");
	});
}, 30000);
