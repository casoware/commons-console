import { and, eq, isNull } from "drizzle-orm";
import { expect, it } from "vitest";
import * as schema from "#/db/schema";
import type { Change } from "../ownership/input";
import {
	changeOwnership,
	readHome,
	readOwnership,
} from "../ownership/ownership.server";
import { MigrationError } from "./files.server";
import { type Options, options } from "./history-model";
import { editPreset, listPresets } from "./presets.server";
import { matchHeadings, type PublicPlan, type RowChoice } from "./public-model";
import { associations } from "./testing";

const association = associations();

const roster = `Lot,Address,Owner,Start,Kind
1,12 Alder Lane,Ana Rivera,2020-03-01,person
2,14 Alder Lane,Birch Homes LLC,2019-01-01,company
3,3 Birch Court,Mara Kane,2022-07-01,person
`;
const layout = {
	end: 4,
	sheet: 0,
	header: 0,
	mapping: { lot: 0, street: 1, name: 2, starts: 3, kind: 4 },
};
const roll = (
	year: number,
	extra = "",
	value = "310000",
) => `Parcel,Site,Lot,Owner,Mail to,Class,Value,Year
MH-01-01,12 ALDER LN,101,"RIVERA, ANA M",12 Alder Lane,Single family,${value},${year}
MH-01-02,14 ALDER LN,102,BIRCH HOMES LLC,PO Box 7,Vacant,60000,${year}
MH-01-03,3 BIRCH CT,103,"KANE, MARA",3 Birch Court,Single family,290000,${year}
MH-09-00,Alder Lane,,MAPLE HOLLOW HOMEOWNERS ASSOCIATION,,Common land,100,${year}
${extra}`;
const rollPlan: PublicPlan = {
	type: "parcels",
	sheet: 0,
	header: 0,
	mapping: {
		parcel: 0,
		street: 1,
		lot: 2,
		taxOwner: 3,
		taxMailing: 4,
		class: 5,
		assessed: 6,
		year: 7,
	},
};
const index = `Parcel,Recorded,Instrument,From,To,Type
MH-01-01,2020-03-12,2020-00000411,"DIAZ, JO; PARK, LEE","RIVERA, ANA M",Deed
MH-01-03,2022-07-20,2022-00001870,BIRCH HOMES LLC,"KANE, MARA",Deed
MH-01-03,2024-09-03,2024-00002290,"KANE, MARA",KANE FAMILY TRUST,Deed
MH-01-02,2026-02-16,2026-00000150,BIRCH HOMES LLC,"OSEI, KOFI",Deed
`;
const indexPlan: PublicPlan = {
	type: "transfers",
	sheet: 0,
	header: 0,
	basis: "index",
	mapping: { parcel: 0, recorded: 1, instrument: 2, grantor: 3, grantee: 4 },
};
const sales = `Address,Book/Page,Closed,Contract,Price,Seller,Buyer,Valid,Buyer address
12 Alder Ln,2020/411,2020-03-01,2020-01-15,301000,Birch Homes LLC,Ana Rivera,Y,
3 Birch Ct,,2022-07-01,2022-05-10,295000,Birch Homes LLC,Mara Kane,Y,
14 Alder Ln,,2026-02-02,2025-12-20,342500,Birch Homes LLC,Kofi Osei,Y,9 Harbor Road
`;
const salesPlan: PublicPlan = {
	type: "transfers",
	sheet: 0,
	header: 0,
	basis: "sales",
	mapping: {
		street: 0,
		book: 1,
		closed: 2,
		contract: 3,
		price: 4,
		grantor: 5,
		grantee: 6,
		ordinary: 7,
		buyerMailing: 8,
	},
};
type Kit = Parameters<Parameters<typeof association>[0]>[0];
function importer({ stage, rehearse, apply }: Kit) {
	return async (body: string, plan: PublicPlan, rows?: RowChoice[]) => {
		const sourceId = await stage(body, `${plan.type}-${body.length}.csv`);
		const input: Options = options.parse({
			sourceId,
			agreement: "Downloaded by the secretary",
			plan: { ...plan, ...(rows && { rows }) },
		});
		return {
			input,
			preview: () => rehearse(input),
			apply: () => apply(input),
		};
	};
}
// What a transfer must never touch before somebody applies its roster change.
async function standing({ db }: Kit) {
	return JSON.stringify([
		await db
			.select()
			.from(schema.propertyRelationships)
			.orderBy(schema.propertyRelationships.id),
		await db.select().from(schema.people).orderBy(schema.people.id),
		await db.select().from(schema.accessGrants).orderBy(schema.accessGrants.id),
		await db.select().from(schema.invitations).orderBy(schema.invitations.id),
		await db.select().from(schema.deliveryContacts),
	]);
}
async function everything(kit: Kit) {
	await kit.addRoster(roster, layout);
	const load = importer(kit);
	await (await load(roll(2026), rollPlan)).apply();
	await (await load(index, indexPlan)).apply();
	await (await load(sales, salesPlan)).apply();
	return load;
}

it("joins overlapping files into one history", () =>
	association(async (kit) => {
		const { db, a, census } = kit;
		await kit.addRoster(roster, layout);
		const load = importer(kit);
		const first = await load(roll(2026), rollPlan);
		const before = await census();
		const preview = await first.preview();
		expect(preview.blockers).toEqual([]);
		expect(preview.totals.counts).toEqual({ parcel: 4, assessment: 4 });
		// The association's own land is recognized by its owner.
		expect(preview.rows[3]).toMatchObject({
			ask: { home: null, common: true },
			notes: ["Owned by the association"],
		});
		expect(await census()).toEqual(before);
		await first.apply();

		const held = await standing(kit);
		const deeds = await load(index, indexPlan);
		const at = await census();
		expect((await deeds.preview()).totals.counts).toEqual({
			transfer: 4,
			pending: 2,
		});
		expect(await census()).toEqual(at);
		await deeds.apply();
		const sold = await load(sales, salesPlan);
		const joined = await sold.preview();
		expect(joined.blockers).toEqual([]);
		expect(joined.totals.counts).toMatchObject({ joined: 3 });
		await sold.apply();
		expect(await standing(kit)).toBe(held);

		const transfers = await db.select().from(schema.titleTransfers);
		expect(transfers).toHaveLength(4);
		expect(await db.select().from(schema.titleSources)).toHaveLength(7);
		const data = await readOwnership(db, a);
		expect(data.homes).toMatchObject([
			{
				street: "12 Alder Lane",
				state: "agrees",
				since: "2020-03-01",
				last: { cents: 30100000, kind: "sale" },
				elsewhere: false,
			},
			{
				street: "14 Alder Lane",
				state: "pending",
				owners: ["Kofi Osei"],
				last: { day: "2026-02-02" },
				elsewhere: true,
				silent: true,
			},
			{
				street: "3 Birch Court",
				state: "pending",
				owners: ["Kane Family Trust"],
				since: "2024-09-03",
				householdSince: "2022-07-01",
				entity: true,
			},
		]);
		expect(data.land).toMatchObject([
			{ number: "MH-09-00", years: [{ year: 2026, cents: 10000 }] },
		]);
		const home = await readHome(db, a, data.homes[0].id);
		expect(home.transfers).toMatchObject([
			{
				recorded: { value: "2020-03-12", file: "Prior export" },
				closed: { value: "2020-03-01" },
				contract: { value: "2020-01-15" },
				instrument: "2020-00000411",
				sources: [{ basis: "index" }, { basis: "sales" }],
			},
		]);
	}));

it("repeats nothing when a file comes again with changes", () =>
	association(async (kit) => {
		const { db, a } = kit;
		const load = await everything(kit);
		const held = await standing(kit);
		const [home] = (await readOwnership(db, a)).homes;

		// Next year's index repeats the old rows, corrects one and adds one.
		const later = index
			.replace("2024-09-03", "2024-09-04")
			.concat(
				'MH-01-01,2026-08-20,2026-00001990,"RIVERA, ANA","DIAZ, JO",Deed\n',
			);
		const next = await load(later, indexPlan);
		const news = await next.preview();
		expect(news.totals.counts).toMatchObject({
			known: 3,
			changed: 1,
			transfer: 1,
		});
		expect(news.rows[2].outcome).toBe(
			"Changes a known transfer: recording date",
		);
		await next.apply();
		expect(await db.select().from(schema.titleTransfers)).toHaveLength(5);
		// The same content in another file adds nothing.
		const copy = await load(`${later}\n`, indexPlan);
		expect((await copy.preview()).blockers).toEqual([
			"Every row is already recorded. There is nothing to add.",
		]);
		// A new roll adds a year and keeps the old one.
		const following = await load(roll(2027, "", "325000"), rollPlan);
		expect((await following.preview()).totals.counts).toEqual({
			assessment: 4,
		});
		await following.apply();
		expect((await readHome(db, a, home.id)).parcels[0].years).toMatchObject([
			{ year: 2026, cents: 31000000 },
			{ year: 2027, cents: 32500000 },
		]);
		const corrected = await load(roll(2027, "", "320000"), rollPlan);
		const change = await corrected.preview();
		expect(change.totals.counts).toEqual({ changed: 1, known: 3 });
		const run = await corrected.apply();
		await kit.act({ kind: "undo", id: run, reason: "Wrong file" });
		expect((await readHome(db, a, home.id)).parcels[0].years[1].cents).toBe(
			32500000,
		);
		expect(await standing(kit)).toBe(held);
	}));

it("asks about rows that match no home, conflict, or may be the same", () =>
	association(async (kit) => {
		const load = await everything(kit);
		const { db, a } = kit;
		const homes = (await readOwnership(db, a)).homes;
		const body = `Parcel,Address,Recorded,Instrument,From,To
,99 Elm Street,2026-04-01,2026-00000700,Jo Diaz,Lee Park
MH-01-01,3 Birch Court,2026-05-01,2026-00000800,Ana Rivera,Lee Park
MH-01-02,,2026-02-16,2026-00000151,Birch Homes LLC,Kofi Osei
,,2026-04-01,2026-00000900,Jo Diaz,Lee Park
`;
		const plan: PublicPlan = {
			...indexPlan,
			mapping: {
				parcel: 0,
				street: 1,
				recorded: 2,
				instrument: 3,
				grantor: 4,
				grantee: 5,
			},
		};
		const open = await (await load(body, plan)).preview();
		expect(open.rows.map((r) => r.issues)).toEqual([
			["No home matches. Choose the home or leave the row out"],
			[
				"The parcel number belongs to 12 Alder Lane, the address to 3 Birch Court. Choose the home",
			],
			[expect.stringContaining("This may be a transfer already listed")],
			["No home matches. Choose the home or leave the row out"],
		]);
		const same = open.rows[2].ask?.same[0].value ?? "";
		const decided = await (
			await load(body, plan, [
				{ row: 2, skip: "Another street" },
				{ row: 3, home: homes[0].id, kind: "family" },
				{ row: 4, same },
				{ row: 5, skip: "No place" },
			])
		).preview();
		expect(decided.blockers).toEqual([]);
		expect(decided.totals).toMatchObject({
			skipped: 2,
			counts: { transfer: 1, changed: 1 },
		});
		expect(decided.rows[1].outcome).toBe(
			"New transfer · Between relatives or co-owners",
		);
		// A file of a whole district leaves out every other home at once. The
		// conflict is about a home here, so it still needs its answer.
		const wide = await (
			await load(body, { ...plan, strangers: "skip" }, [
				{ row: 3, home: homes[0].id },
				{ row: 4, same: "new" },
			])
		).preview();
		expect(wide.blockers).toEqual([]);
		expect(wide.totals).toMatchObject({ skipped: 2, rows: 2 });
	}));

it("changes the roster only by a reviewed decision, and undoes it", () =>
	association(async (kit) => {
		await everything(kit);
		const { db, a, resident, operator, act, rehearse } = kit;
		const actor = await operator([
			"migration.manage",
			"properties.view",
			"properties.correct",
			"properties.transfer",
		]);
		const { changes: pending } = await readOwnership(db, actor);
		const [sold, trust] = ["14 Alder Lane", "3 Birch Court"].map(
			(street) =>
				pending.find((h) => h.street === street) as (typeof pending)[number],
		);
		const [mara] = await db
			.select()
			.from(schema.people)
			.where(eq(schema.people.name, "Mara Kane"));
		await resident(mara.id);
		const [link] = await db
			.select()
			.from(schema.propertyRelationships)
			.where(eq(schema.propertyRelationships.personId, mara.id));
		await db.insert(schema.deliveryContacts).values({
			relationshipId: link.id,
			propertyId: link.propertyId,
			primary: true,
			createdBy: a.userId,
		});
		const held = await standing(kit);
		const choose = (h: typeof sold, stay?: "occupant") => ({
			home: h.id,
			transfer: h.last?.id as string,
			ends: (h.proposal?.ends ?? []).map((e) => ({
				link: e.link,
				on: e.on as string,
				transfer: e.transfer,
				...(stay && { stay }),
			})),
			starts: (h.proposal?.starts ?? []).map((s) => ({
				name: s.name,
				on: s.on,
				transfer: s.transfer,
				kind: stay ? ("trust" as const) : ("individual" as const),
				match: null,
			})),
		});
		const plan: Options = options.parse({
			sourceId: sold.sourceId,
			agreement: "Reviewed by the secretary",
			plan: {
				type: "titles",
				homes: [choose(sold), choose(trust, "occupant")],
			},
		});
		// The right to import is not the right to end an ownership.
		await expect(rehearse(plan)).rejects.toThrow();
		const preview = await act({ kind: "rehearse", options: plan }, actor);
		expect(preview?.blockers).toEqual([]);
		expect(preview?.warnings).toEqual([
			expect.stringContaining("1 resident account loses access"),
			expect.stringContaining("1 billing contact ends"),
		]);
		expect(await standing(kit)).toBe(held);
		if (!preview) throw new Error("No preview");
		const confirmation = {
			snapshot: preview.snapshot,
			rows: 2,
			debits: "0",
			archived: "0",
			attachments: 0,
			accepted: true as const,
		};
		const applied = await act(
			{ kind: "apply", options: plan, confirmation },
			actor,
		);
		const after = await readOwnership(db, actor);
		expect(after.changes.filter((h) => h.pending)).toEqual([]);
		expect(after.homes.map((h) => h.state)).toEqual([
			"agrees",
			"agrees",
			"agrees",
		]);
		const current = await db
			.select({
				name: schema.people.name,
				role: schema.propertyRelationships.role,
				startsOn: schema.propertyRelationships.startsOn,
			})
			.from(schema.propertyRelationships)
			.innerJoin(
				schema.people,
				eq(schema.people.id, schema.propertyRelationships.personId),
			)
			.where(isNull(schema.propertyRelationships.endsOn))
			.orderBy(schema.people.name);
		expect(current).toEqual([
			{ name: "Ana Rivera", role: "owner", startsOn: "2020-03-01" },
			{ name: "Kane Family Trust", role: "owner", startsOn: "2024-09-03" },
			{ name: "Kofi Osei", role: "owner", startsOn: "2026-02-02" },
			{ name: "Mara Kane", role: "occupant", startsOn: "2024-09-03" },
		]);
		const grants = () =>
			db
				.select()
				.from(schema.accessGrants)
				.where(
					and(
						eq(schema.accessGrants.role, "resident"),
						isNull(schema.accessGrants.revokedAt),
					),
				);
		expect(await grants()).toEqual([]);
		expect(await db.select().from(schema.titleDecisionLinks)).toHaveLength(5);
		// A retry returns the same batch.
		expect(
			(await act({ kind: "apply", options: plan, confirmation }, actor))?.id,
		).toBe(applied?.id);

		// A vote, a bill or an invitation that names the new owner keeps them.
		const [kofi] = await db
			.select()
			.from(schema.people)
			.where(eq(schema.people.name, "Kofi Osei"));
		const [choice] = await db
			.insert(schema.propertyRelationships)
			.values({
				id: crypto.randomUUID(),
				propertyId: link.propertyId,
				personId: kofi.id,
				role: "tenant",
				residence: "unknown",
				startsOn: "2026-06-01",
				createdBy: a.userId,
			})
			.returning();
		const undo = { kind: "undo", id: applied?.id, reason: "Wrong deed" };
		await expect(act(undo, actor)).rejects.toThrow(
			"Something else now uses a record from this batch",
		);
		await db
			.delete(schema.propertyRelationships)
			.where(eq(schema.propertyRelationships.id, choice.id));
		await act(undo, actor);
		const [restored] = await db
			.select()
			.from(schema.propertyRelationships)
			.where(eq(schema.propertyRelationships.id, link.id));
		expect(restored.endsOn).toBeNull();
		expect(await db.select().from(schema.deliveryContacts)).toMatchObject([
			{ relationshipId: link.id, primary: true },
		]);
		// Sign-in access stays closed until a person gives it again.
		expect(await grants()).toEqual([]);
		expect(
			(await readOwnership(db, actor)).changes.filter((h) => h.pending),
		).toHaveLength(2);

		// Keeping the roster is a decision too, and a newer deed asks again.
		const keep = options.parse({
			...plan,
			plan: {
				type: "titles",
				homes: [
					{
						home: trust.id,
						transfer: trust.last?.id,
						keep: "Trust not active",
					},
				],
			},
		});
		const kept = await act({ kind: "rehearse", options: keep }, actor);
		await act(
			{
				kind: "apply",
				options: keep,
				confirmation: {
					snapshot: kept?.snapshot,
					rows: 1,
					debits: "0",
					archived: "0",
					attachments: 0,
				},
			},
			actor,
		);
		const last = await readOwnership(db, actor);
		expect(last.homes.find((h) => h.id === trust.id)).toMatchObject({
			state: "differs",
			kept: "Trust not active",
		});
		const events = await db.select().from(schema.auditEvents);
		expect(events.filter((e) => e.action === "migration.undo")).toHaveLength(1);
	}));

it("keeps a register of recorded documents and filings", () =>
	association(async (kit) => {
		const load = await everything(kit);
		const { db, a, operator } = kit;
		const body = `Type,Recorded,Number,From,To,Subject,Parcel,Refers to
Declaration,2018-05-01,2018-00000900,Birch Homes LLC,Maple Hollow Homeowners Association,Declaration of covenants,,
Amendment,2021-06-11,2021-00001300,Maple Hollow Homeowners Association,,First amendment,,2018/900
Lien,2025-01-09,2025-00000044,Maple Hollow Homeowners Association,Ana Rivera,,MH-01-01,
Lien,2025-01-09,2025-00000044,Maple Hollow Homeowners Association,Jo Diaz,,MH-01-01,
Satisfaction,2025-08-02,2025-00001700,Maple Hollow Homeowners Association,Ana Rivera,,MH-01-01,2025-44
Easement,2019-02-02,2019-00000210,Birch Homes LLC,Town water district,Water line,MH-09-00,
`;
		const plan: PublicPlan = {
			type: "instruments",
			sheet: 0,
			header: 0,
			mapping: {
				documentKind: 0,
				recorded: 1,
				instrument: 2,
				grantor: 3,
				grantee: 4,
				subject: 5,
				parcel: 6,
				related: 7,
			},
		};
		const batch = await load(body, plan);
		const preview = await batch.preview();
		expect(preview.blockers).toEqual([]);
		expect(preview.totals.counts).toEqual({ instrument: 5, known: 1 });
		const run = await batch.apply();
		const { instruments } = await readOwnership(db, a);
		expect(instruments).toMatchObject([
			{
				kind: "satisfaction",
				refersTo: [{ title: "Lien" }],
				street: "12 Alder Lane",
			},
			{
				kind: "lien",
				grantees: ["Ana Rivera", "Jo Diaz"],
				referredBy: [{ title: "Satisfaction or release" }],
			},
			{
				kind: "amendment",
				refersTo: [{ title: "Declaration of covenants" }],
			},
			{ kind: "easement", parcel: "MH-09-00", refersTo: [], referredBy: [] },
			{ kind: "declaration", referredBy: [{ title: "First amendment" }] },
		]);
		const again = await load(
			`${body}Deed,2026-01-15,2026-00000077,Birch Homes LLC,Maple Hollow Homeowners Association,Common land,MH-09-00,\n`,
			plan,
		);
		expect((await again.preview()).totals.counts).toEqual({
			instrument: 1,
			known: 6,
		});
		await kit.act({ kind: "undo", id: run, reason: "Wrong file" });
		expect(await db.select().from(schema.instruments)).toEqual([]);

		const state = await load(
			"Filed,Type,Address\n2018-04-02,Certificate of incorporation,1 Maple Hollow\n2025-04-10,Biennial statement,5 Harbor Road\n",
			{
				type: "filings",
				sheet: 0,
				header: 0,
				mapping: { filed: 0, filingKind: 1, address: 2 },
			},
		);
		await state.apply();
		expect((await readOwnership(db, a)).filings).toHaveLength(2);
		const save = (input: Change, by = a) => changeOwnership(db, by, input);
		const entity = {
			action: "entity" as const,
			legalName: "Maple Hollow Homeowners Association, Inc.",
			filingNumber: "0000001",
			formedOn: "2018-04-02",
			serviceAddress: "5 Harbor Road",
		};
		const viewer = await operator(["properties.view"]);
		await expect(save({ ...entity, revision: 0 }, viewer)).rejects.toThrow();
		await save({ ...entity, revision: 0 });
		expect(await readOwnership(db, a)).toMatchObject({ overdue: true });
		await save({ action: "confirm", revision: 1 });
		expect(await readOwnership(db, a)).toMatchObject({ overdue: false });
		// A new address starts unconfirmed.
		await save({ ...entity, serviceAddress: "9 Elm Street", revision: 2 });
		expect(await readOwnership(db, a)).toMatchObject({ overdue: true });

		// Residents and offices without the property authority see none of this.
		for (const other of [
			await operator(["accounting.view", "matters.view"]),
			await kit.resident(
				(
					await db
						.select()
						.from(schema.people)
						.where(eq(schema.people.name, "Ana Rivera"))
				)[0].id,
			),
		]) {
			const { homes } = await readOwnership(db, a);
			await expect(readOwnership(db, other)).rejects.toThrow();
			await expect(readHome(db, other, homes[0].id)).rejects.toThrow();
			await expect(save({ ...entity, revision: 3 }, other)).rejects.toThrow();
		}
	}));

it("keeps named mappings that follow their columns", () =>
	association(async ({ db, a, operator }) => {
		const headings = ["Parcel", "Owner", "Year", "Owner"];
		const preset = {
			headings,
			mapping: { parcel: 0, taxOwner: 1, taxOwner2: 3, year: 2 },
		};
		const save = (name: string, by = a) =>
			editPreset(db, by, { action: "save", use: "parcels", name, preset });
		await save("Yearly roll");
		await save("yearly roll");
		const [kept, ...rest] = await listPresets(db, a);
		expect(rest).toEqual([]);
		expect(kept).toMatchObject({ name: "yearly roll", use: "parcels" });
		expect(
			matchHeadings(kept.preset, ["YEAR", "Owner", "owner:", "Notes"]),
		).toEqual({
			mapping: { taxOwner: 1, taxOwner2: 2, year: 0 },
			lost: ["parcel"],
		});
		const other = await operator(["properties.view"]);
		expect(await listPresets(db, other)).toEqual([]);
		await expect(save("Other", other)).rejects.toThrow(MigrationError);
		await editPreset(db, a, { action: "remove", id: kept.id });
		expect(await listPresets(db, a)).toEqual([]);
	}));

// The roster has a wrong first day, and a deed typed in by hand is older than it.
async function older(kit: Kit) {
	const load = await everything(kit);
	const { db, resident, operator, act } = kit;
	const actor = await operator([
		"migration.manage",
		"properties.view",
		"properties.correct",
		"properties.transfer",
	]);
	const [ana] = await db
		.select()
		.from(schema.people)
		.where(eq(schema.people.name, "Ana Rivera"));
	await resident(ana.id);
	await db
		.update(schema.propertyRelationships)
		.set({ startsOn: "2021-01-01" })
		.where(eq(schema.propertyRelationships.personId, ana.id));
	const before = (await readOwnership(db, actor)).homes;
	const home = before.find((h) => h.street === "12 Alder Lane");
	if (!home) throw new Error("No home");
	// One deed typed in by hand, as the form on the page of a home sends it.
	const typed: PublicPlan = {
		type: "transfers",
		sheet: 0,
		header: 0,
		basis: "index",
		mapping: {
			street: 0,
			recorded: 1,
			grantor: 2,
			grantee: 3,
			instrument: 4,
		},
	};
	const deed = (memo = "") =>
		`street,recorded,grantor,grantee,instrument${memo}\n"12 Alder Lane","2011-05-04","Birch Homes LLC","Jo Diaz; Lee Park","2011-00000077"\n`;
	const rows = [{ row: 2, home: home.id, kind: "sale" as const }];
	const held = await standing(kit);
	await (await load(deed(), typed, rows)).apply();
	expect(await standing(kit)).toBe(held);
	// The same deed from another sheet adds nothing.
	expect(
		(await (await load(deed(",memo"), typed, rows)).preview()).blockers,
	).toEqual(["Every row is already recorded. There is nothing to add."]);

	const listed = async () =>
		(await readOwnership(db, actor)).changes.find((h) => h.id === home.id);
	const found = await listed();
	expect(found).toMatchObject({
		// The right owner is on the roster, so this is no open question.
		pending: false,
		former: [
			{ name: "Jo Diaz", on: "2011-05-04", until: "2020-03-01", like: [] },
			{ name: "Lee Park", on: "2011-05-04", until: "2020-03-01" },
		],
		corrections: [{ was: "2021-01-01", on: "2020-03-01" }],
	});
	if (!found?.last) throw new Error("No review");
	const review = (choice: object) =>
		options.parse({
			sourceId: found.sourceId,
			agreement: "Reviewed by the secretary",
			plan: {
				type: "titles",
				homes: [{ home: home.id, transfer: found.last?.id, ...choice }],
			},
		});
	const run = async (choice: object) => {
		const plan = review(choice);
		const preview = await act({ kind: "rehearse", options: plan }, actor);
		if (!preview || preview.blockers.length)
			throw new Error(preview?.blockers.join());
		expect(preview.warnings).toEqual([]);
		const applied = await act(
			{
				kind: "apply",
				options: plan,
				confirmation: {
					snapshot: preview.snapshot,
					rows: 1,
					debits: "0",
					archived: "0",
					attachments: 0,
				},
			},
			actor,
		);
		return { preview, id: applied?.id };
	};
	return { load, typed, actor, home, held, found, listed, run };
}

it("adds former owners and corrects a first day from older deeds", () =>
	association(async (kit) => {
		const { db, act } = kit;
		const { actor, home, held, found, listed, run } = await older(kit);
		const choice = {
			ends: [],
			starts: [],
			past: found.former.map(({ like: _like, ...f }) => ({
				...f,
				kind: "individual",
				match: null,
			})),
			corrected: found.corrections.map(({ link, on, transfer }) => ({
				link,
				on,
				transfer,
			})),
		};
		// Nobody becomes a current owner this way.
		await expect(
			run({
				...choice,
				starts: found.former.map(({ name, on, transfer }) => ({
					name,
					on,
					transfer,
					kind: "individual",
					match: null,
				})),
			}),
		).rejects.toThrow("already agrees with the record of title");
		const owned = () =>
			db
				.select({
					name: schema.people.name,
					startsOn: schema.propertyRelationships.startsOn,
					endsOn: schema.propertyRelationships.endsOn,
				})
				.from(schema.propertyRelationships)
				.innerJoin(
					schema.people,
					eq(schema.people.id, schema.propertyRelationships.personId),
				)
				.where(eq(schema.propertyRelationships.propertyId, home.id))
				.orderBy(schema.people.name);
		const { id, preview } = await run(choice);
		expect(preview.totals.counts).toMatchObject({ former: 2, corrected: 1 });
		expect(await owned()).toEqual([
			{ name: "Ana Rivera", startsOn: "2020-03-01", endsOn: null },
			{ name: "Jo Diaz", startsOn: "2011-05-04", endsOn: "2020-03-01" },
			{ name: "Lee Park", startsOn: "2011-05-04", endsOn: "2020-03-01" },
		]);
		expect(await listed()).toBeUndefined();
		// Each change names its deed: two days for a former owner, one corrected.
		expect(await db.select().from(schema.titleDecisionLinks)).toHaveLength(5);
		// The other homes still wait for their own answer, and access is as it was.
		const after = await readOwnership(db, actor);
		expect(after.changes.filter((h) => h.pending)).toHaveLength(2);
		expect(JSON.parse(await standing(kit)).slice(2)).toEqual(
			JSON.parse(held).slice(2),
		);

		await act({ kind: "undo", id, reason: "Wrong deed" }, actor);
		expect(await standing(kit)).toBe(held);
	}));

it("keeps the roster until another file adds to the older deeds", () =>
	association(async (kit) => {
		const { load, typed, listed, run } = await older(kit);
		await run({ keep: "The older deed is about a part of the land" });
		expect(await listed()).toBeUndefined();
		await (
			await load(
				"street,recorded,grantor,grantee,instrument\n12 Alder Lane,2013-06-07,Jo Diaz; Lee Park,Jo Diaz,2013-00000099\n",
				typed,
			)
		).apply();
		expect(await listed()).toMatchObject({ pending: false });
	}));

it("adds somebody who held title for one day, and undoes it", () =>
	association(async (kit) => {
		await kit.addRoster(roster, layout);
		const load = importer(kit);
		await (await load(roll(2026), rollPlan)).apply();
		await (
			await load(
				`Parcel,Recorded,Instrument,From,To,Type
MH-01-01,2011-05-04,2011-77,BIRCH HOMES LLC,"DIAZ, JO",Deed
MH-01-01,2020-03-01,2020-410,"DIAZ, JO",ALDER RELOCATION LLC,Deed
MH-01-01,2020-03-01,2020-411,ALDER RELOCATION LLC,"RIVERA, ANA M",Deed
`,
				indexPlan,
			)
		).apply();
		const { db, operator, act } = kit;
		const actor = await operator([
			"migration.manage",
			"properties.view",
			"properties.correct",
			"properties.transfer",
		]);
		const [found] = (await readOwnership(db, actor)).changes;
		expect(found.former).toMatchObject([
			{ on: "2011-05-04", until: "2020-03-01" },
			{ on: "2020-03-01", until: "2020-03-01" },
		]);
		const plan = options.parse({
			sourceId: found.sourceId,
			agreement: "Reviewed by the secretary",
			plan: {
				type: "titles",
				homes: [
					{
						home: found.id,
						transfer: found.last?.id,
						ends: [],
						starts: [],
						past: found.former.map(({ like: _like, ...f }, i) => ({
							...f,
							kind: i ? "entity" : "individual",
							match: null,
						})),
					},
				],
			},
		});
		const owners = async () =>
			(await db.select().from(schema.propertyRelationships))
				.filter((r) => r.propertyId === found.id)
				.map((r) => [r.startsOn, r.endsOn])
				.sort((a, b) => `${a}`.localeCompare(`${b}`));
		const before = await owners();
		const preview = await act({ kind: "rehearse", options: plan }, actor);
		expect(preview).toMatchObject({ blockers: [] });
		const applied = await act(
			{
				kind: "apply",
				options: plan,
				confirmation: {
					snapshot: preview?.snapshot ?? "",
					rows: 1,
					debits: "0",
					archived: "0",
					attachments: 0,
				},
			},
			actor,
		);
		expect(await owners()).toEqual([
			["2011-05-04", "2020-03-01"],
			["2020-03-01", null],
			["2020-03-01", "2020-03-01"],
		]);
		expect((await readOwnership(db, actor)).changes).toEqual([]);
		await act(
			{ kind: "undo", id: applied?.id ?? "", reason: "Wrong deed" },
			actor,
		);
		expect(await owners()).toEqual(before);
	}));
