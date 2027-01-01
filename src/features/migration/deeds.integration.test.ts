import { asc, eq } from "drizzle-orm";
import { expect, it } from "vitest";
import * as schema from "#/db/schema";
import { history } from "../ownership/bulk";
import { command } from "../ownership/input";
import {
	changeOwnership,
	readHome,
	readOwnership,
} from "../ownership/ownership.server";
import { grids, MigrationError } from "./files.server";
import { type Options, options } from "./history-model";
import { maxColumns } from "./input";
import type { PublicPlan, RowChoice } from "./public-model";
import { associations } from "./testing";

const association = associations();
const earlier = associations("_ownership_gaps");
type Kit = Parameters<Parameters<typeof association>[0]>[0];

// Each home reproduces one way in which real files once led to a wrong or
// doubtful proposal.
const roster = `Lot,Address,Owner,Start,Kind
1,1 Cedar Way,Marcus Ellery,2021-05-10,person
2,3 Cedar Way,Ana Rivera,2018-04-02,person
3,5 Cedar Way,Kofi Osei,2017-08-21,person
4,7 Cedar Way,Lena Reed,2023-04-10,person
4,7 Cedar Way,Tomas Reed,2023-04-10,person
5,9 Cedar Way,Helen Carver,2016-02-03,person
5,9 Cedar Way,Samir Haddad,2016-02-03,person
6,11 Cedar Way,Katherine Dole,2015-06-01,person
6,11 Cedar Way,Lee Park,2015-06-01,person
7,13 Cedar Way,Mara Kane,2012-01-09,person
`;
const layout = {
	end: 11,
	sheet: 0,
	header: 0,
	mapping: { lot: 0, street: 1, name: 2, starts: 3, kind: 4 },
};
// The sale to the buyer stands before the deed to the builder, as some offices
// list the newest number first.
const index = `Address,Recorded,Number,From,To,Kind
1 Cedar Wy,2021-05-10,2021-1401,BIRCH HOMES LLC,"ELLERY, MARCUS",
1 Cedar Wy,2021-05-10,2021-1400,HOLLOW LAND COMPANY,BIRCH HOMES LLC,
3 Cedar Way,2018-04-02,2018-0200,BIRCH HOMES LLC,"RIVERA, ANA",
5 Cedar Way,2017-08-21,2017-0900,BIRCH HOMES LLC,"OSEI, KOFI",
3 Cedar Way,2024-02-01,2024-0055,"RIVERA, ANA; OSEI, KOFI","RIVERA, ANA; OSEI, KOFI",Between relatives
5 Cedar Way,2024-02-01,2024-0055,"RIVERA, ANA; OSEI, KOFI","RIVERA, ANA; OSEI, KOFI",Between relatives
7 Cedar Way,2023-04-10,2023-0410,BIRCH HOMES LLC,"REED, LENA & TOM",
9 Cedar Way,2016-02-03,2016-0101,BIRCH HOMES LLC,"CARVER, HELEN; HADDAD, SAMIR",
9 Cedar Way,2025-03-03,2025-0300,"CARVER, HELEN",CARVER FAMILY TRUST,Trust transfer
11 Cedar Way,2015-06-01,2015-0600,BIRCH HOMES LLC,"DOLE, KATHERINE M",
11 Cedar Way,2015-09-15,2015-0950,BIRCH HOMES LLC,"DOLE, KATE; PARK, LEE",Correction deed
13 Cedar Way,2012-01-09,2012-0033,BIRCH HOMES LLC,"KANE, MARA",
13 Cedar Way,2020-07-07,2020-0707,"KANE, MARA","KANE, MARA",Between relatives
13 Cedar Way,2020-07-07,2020-0708,"KANE, MARA",HOLLOW SAVINGS BANK,Mortgage
`;
const indexPlan: PublicPlan = {
	type: "transfers",
	sheet: 0,
	header: 0,
	basis: "index",
	mapping: {
		street: 0,
		recorded: 1,
		instrument: 2,
		grantor: 3,
		grantee: 4,
		transferKind: 5,
	},
};
function importer({ stage, rehearse, apply }: Kit) {
	return async (body: string, plan: PublicPlan, rows?: RowChoice[]) => {
		const sourceId = await stage(body, `${plan.type}-${body.length}.csv`);
		const input: Options = options.parse({
			sourceId,
			agreement: "Downloaded by the secretary",
			plan: { ...plan, ...(rows && { rows }) },
		});
		return { preview: () => rehearse(input), apply: () => apply(input) };
	};
}
const at = async ({ db, a }: Kit, street: string) => {
	const data = await readOwnership(db, a);
	const home = data.homes.find((h) => h.street === street);
	if (!home) throw new Error(`No home ${street}`);
	return {
		home,
		change: data.changes.find((h) => h.id === home.id),
		title: await readHome(db, a, home.id),
	};
};
const save = ({ db, a }: Kit, input: unknown, by = a) =>
	changeOwnership(db, by, command.parse(input));

it("proposes no wrong owner from five kinds of misleading deeds", () =>
	association(async (kit) => {
		const { db, a } = kit;
		await kit.addRoster(roster, layout);
		const load = importer(kit);
		const first = await load(index, indexPlan);
		const preview = await first.preview();
		expect(preview.blockers).toEqual([]);
		// The mortgage is no transfer.
		expect(preview.rows.at(-1)?.outcome).toBe(
			"Left out · Mortgage, not a transfer of the home",
		);
		await first.apply();
		const look = async () => {
			const data = await readOwnership(db, a);
			return {
				states: data.homes.map((h) => [h.street, h.state, h.asks]),
				waiting: data.changes.map((h) => [
					h.street,
					h.proposal?.starts.map((s) => s.name),
					h.proposal?.ends.map((e) => [e.name, e.unsure]),
					h.questions.length,
				]),
			};
		};
		const found = await look();
		expect(found).toEqual({
			states: [
				// Two deeds of one day, in either order of the file.
				["1 Cedar Way", "agrees", false],
				// One deed about two homes names both neighbors.
				["3 Cedar Way", "agrees", false],
				["5 Cedar Way", "agrees", false],
				// A short first name, and below a spelling of each of two deeds.
				["7 Cedar Way", "agrees", true],
				["9 Cedar Way", "pending", false],
				["11 Cedar Way", "agrees", true],
				["13 Cedar Way", "agrees", false],
			],
			waiting: [
				// The builder held it for one day: history, and no owner now.
				["1 Cedar Way", undefined, undefined, 0],
				["7 Cedar Way", undefined, undefined, 1],
				// Helen's deed says nothing about Samir, and her interest may have
				// stayed in part: a person has to say so for each of them.
				[
					"9 Cedar Way",
					["Carver Family Trust"],
					[
						["Helen Carver", true],
						["Samir Haddad", true],
					],
					0,
				],
				["11 Cedar Way", undefined, undefined, 1],
			],
		});
		const { changes } = await readOwnership(db, a);
		const day = "2021-05-10";
		expect(changes.flatMap((h) => history(h) ?? [])).toMatchObject([
			{
				starts: [],
				ends: [],
				past: [{ name: "Birch Homes LLC", on: day, until: day }],
			},
		]);
		// The same rows in another file, and again after the answers below.
		const again = async (body: string) => {
			const copy = await (await load(body, indexPlan)).preview();
			expect(copy.blockers).toEqual([
				"Every row is already recorded. There is nothing to add.",
			]);
		};
		await again(`${index}\n`);
		expect(await db.select().from(schema.titleTransfers)).toHaveLength(13);
		const next = `${index}1 Cedar Way,2026-01-05,2026-0005,"ELLERY, MARCUS","DIAZ, JO",\n`;
		const later = await load(next, indexPlan);
		expect((await later.preview()).totals.counts).toMatchObject({
			known: 13,
			transfer: 1,
		});
		const run = await later.apply();
		expect((await at(kit, "1 Cedar Way")).change?.proposal).toMatchObject({
			starts: [{ name: "Jo Diaz" }],
			ends: [{ name: "Marcus Ellery", unsure: false }],
		});
		await kit.act({ kind: "undo", id: run, reason: "Wrong file" });
		expect(await look()).toEqual(found);
	}));

it("remembers a name for later files and asks only once", () =>
	association(async (kit) => {
		const { db, operator } = kit;
		await kit.addRoster(roster, layout);
		const load = importer(kit);
		await (await load(index, indexPlan)).apply();
		const { home, change } = await at(kit, "7 Cedar Way");
		const question = change?.questions[0];
		expect(question).toEqual({ name: "Tom Reed", other: "Tomas Reed" });
		const answer = {
			action: "name",
			propertyId: home.id,
			...question,
			same: true,
		};
		const viewer = await operator(["properties.view"]);
		await expect(save(kit, answer, viewer)).rejects.toThrow();
		await save(kit, answer);
		expect((await at(kit, "7 Cedar Way")).change).toBeUndefined();
		// A later deed with the short name again finds the same person.
		await (
			await load(
				`Address,Recorded,Number,From,To,Kind\n7 Cedar Way,2025-05-05,2025-0505,"REED, TOM & LENA","REED, TOM",\n`,
				indexPlan,
			)
		).apply();
		expect((await at(kit, "7 Cedar Way")).change?.proposal).toMatchObject({
			starts: [],
			ends: [{ name: "Lena Reed" }],
		});
		// Two people after all: now the deed does name somebody else.
		await save(kit, { ...answer, same: false });
		const { change: apart, title } = await at(kit, "7 Cedar Way");
		expect(apart?.proposal?.starts).toMatchObject([{ name: "Tom Reed" }]);
		expect(title.names).toMatchObject([{ same: false }]);
		await save(kit, { action: "forget", id: title.names[0].id });
		expect((await at(kit, "7 Cedar Way")).change?.questions).toHaveLength(1);
		// Only an organization can have a name for every home.
		await expect(save(kit, { ...answer, propertyId: "" })).rejects.toThrow(
			"Only the name of an organization holds for every home.",
		);
		const events = await db
			.select({ action: schema.auditEvents.action })
			.from(schema.auditEvents);
		expect(
			events.filter((e) => /^ownership\.(?:name|forget)$/.test(e.action)),
		).toHaveLength(3);
	}));

it("waits for a person when the order of two deeds is unclear", () =>
	association(async (kit) => {
		const { db, a, operator, act } = kit;
		await kit.addRoster(roster, layout);
		const load = importer(kit);
		const body = `Address,Recorded,From,To
13 Cedar Way,2022-03-03,Kane Family Trust,Mara Kane
13 Cedar Way,2022-03-03,Mara Kane,Kane Family Trust
`;
		const plan = {
			...indexPlan,
			mapping: { street: 0, recorded: 1, grantor: 2, grantee: 3 },
		};
		await (await load(body, plan)).apply();
		const { home, change } = await at(kit, "13 Cedar Way");
		expect(home).toMatchObject({ state: "unclear", owners: [] });
		expect(change).toMatchObject({
			unclear: true,
			pending: false,
			proposal: null,
			former: [],
			corrections: [],
		});
		if (!change?.last) throw new Error("No review");
		expect(history(change)).toBeUndefined();
		const [link] = change.roster;
		const mover = await operator([
			"migration.manage",
			"properties.view",
			"properties.correct",
			"properties.transfer",
		]);
		const review = (choice: object, last = change.last?.id) =>
			act(
				{
					kind: "rehearse",
					options: {
						sourceId: change.sourceId,
						agreement: "Reviewed by the secretary",
						plan: {
							type: "titles",
							homes: [{ home: home.id, transfer: last, ...choice }],
						},
					},
				},
				mover,
			);
		const replace = (transfer = change.last?.id) => ({
			ends: [{ link: link.id, on: "2022-03-03", transfer }],
			starts: [
				{
					name: "Kane Family Trust",
					kind: "trust",
					match: null,
					on: "2022-03-03",
					transfer,
				},
			],
		});
		// Not even a request written by hand gets past it.
		const open = "The order of the deeds of Mar 3, 2022 is unclear";
		for (const choice of [
			replace(),
			{ ...replace(), bulk: true },
			{ keep: "Nothing changed" },
		])
			expect((await review(choice))?.blockers.join()).toContain(open);

		const [tie] = change.ties;
		const byId = new Map(change.transfers.map((t) => [t.id, t]));
		const trustLast = tie.ids
			.map((id) => byId.get(id) as (typeof change.transfers)[number])
			.sort(
				(x, y) =>
					Number(x.grantees[0] === "Kane Family Trust") -
					Number(y.grantees[0] === "Kane Family Trust"),
			)
			.map(({ id, revision }) => ({ id, revision }));
		const order = {
			action: "order",
			propertyId: home.id,
			transfers: trustLast,
		};
		const viewer = await operator(["properties.view"]);
		await expect(save(kit, order, viewer)).rejects.toThrow();
		const { homes } = await readOwnership(db, a);
		await expect(
			save(kit, { ...order, propertyId: homes[0].id }),
		).rejects.toThrow("The deeds of this home changed");
		await save(kit, order);
		// Somebody else set it meanwhile.
		await expect(save(kit, order)).rejects.toThrow();
		const set = await at(kit, "13 Cedar Way");
		expect(set.home).toMatchObject({
			state: "pending",
			owners: ["Kane Family Trust"],
		});
		expect(set.title.title.ties).toMatchObject([{ unclear: false, set: true }]);
		// Many at once still never replaces an owner.
		const last = trustLast[1].id;
		const many = await review({ ...replace(last), bulk: true }, last);
		expect(many?.blockers).toEqual([
			expect.stringContaining("needs a decision of its own"),
		]);
		expect((await review(replace(last), last))?.blockers).toEqual([]);
		const events = await db
			.select()
			.from(schema.auditEvents)
			.where(eq(schema.auditEvents.action, "ownership.order"));
		expect(events).toMatchObject([{ actorId: a.userId, subjectId: home.id }]);
	}));

it("keeps stated values and reads a sheet again with a better mapping", () =>
	association(async (kit) => {
		const { db } = kit;
		await kit.addRoster(roster, layout);
		const load = importer(kit);
		// The list is read first with its deed date as the recording date.
		const sales = `Address,Deed Date,Price,Seller,Buyer
9 Cedar Way,2025-02-20,100,Helen Carver,Carver Family Trust
3 Cedar Way,2018-03-28,301000,Birch Homes LLC,Ana Rivera
`;
		const plan: PublicPlan = {
			...indexPlan,
			basis: "sales",
			mapping: { street: 0, recorded: 1, price: 2, grantor: 3, grantee: 4 },
		};
		await (await load(sales, plan)).apply();
		await (await load(index, indexPlan)).apply();
		const joined = await db.select().from(schema.titleTransfers);
		expect(joined).toHaveLength(13);
		const deed = async (street: string, day: string) =>
			(await at(kit, street)).title.transfers.find(
				(t) => t.recorded?.value === day,
			);
		// The index stated the kind and knows the recording date.
		expect(await deed("9 Cedar Way", "2025-03-03")).toMatchObject({
			kind: "trust",
			kindBy: "file",
			price: { value: 10000 },
		});
		const { recorded, ...mapping } = plan.mapping;
		const better = { ...plan, mapping: { ...mapping, deedDate: recorded } };
		const again = await load(sales, better);
		expect((await again.preview()).totals.counts).toMatchObject({
			changed: 2,
		});
		await again.apply();
		expect(await db.select().from(schema.titleTransfers)).toHaveLength(13);
		expect(await deed("9 Cedar Way", "2025-03-03")).toMatchObject({
			kind: "trust",
			deeded: { value: "2025-02-20" },
			day: "2025-02-20",
		});
		expect(
			(await at(kit, "9 Cedar Way")).title.transfers.some(
				(t) => t.recorded?.value === "2025-02-20",
			),
		).toBe(false);
		// The same mapping a second time is the batch that already applied.
		await expect(
			(
				await load(sales, better, [{ row: 2, skip: "Changed my mind" }])
			).preview(),
		).rejects.toThrow("This sheet is already applied");
	}));

it("asks about a lender and never leaves it as an owner", () =>
	association(async (kit) => {
		await kit.addRoster(roster, layout);
		const load = importer(kit);
		const body = `Address,Recorded,From,To
13 Cedar Way,2020-07-07,Mara Kane,Hollow Savings Bank
`;
		const plan = {
			...indexPlan,
			mapping: { street: 0, recorded: 1, grantor: 2, grantee: 3 },
		};
		const open = await (await load(body, plan)).preview();
		expect(open.rows[0]).toMatchObject({
			ask: { kind: "none" },
			issues: [expect.stringContaining("may be a lender")],
		});
		const out = await (
			await load(body, plan, [{ row: 2, kind: "none" }])
		).preview();
		expect(out.rows[0].outcome).toContain("not a transfer of the home");
		const taken = await load(body, plan, [{ row: 2, kind: "other" }]);
		expect((await taken.preview()).blockers).toEqual([]);
	}));

const roll = (owner: string, years: number[]) =>
	`Parcel,Site,Owner,Year\n${years
		.flatMap((year) => [
			`MH-1,1 CEDAR WY,"ELLERY, MARCUS",${year}`,
			`MH-2,3 CEDAR,${year < 2026 ? "BIRCH HOMES LLC" : '"RIVERA, ANA"'},${year}`,
			`MH-9,Cedar Way,${owner},${year}`,
		])
		.join("\n")}\n`;
const rollPlan: PublicPlan = {
	type: "parcels",
	sheet: 0,
	header: 0,
	mapping: { parcel: 0, street: 1, taxOwner: 2, year: 3 },
};
it("learns another name of the association from one row", () =>
	association(async (kit) => {
		const { db, a, operator } = kit;
		await kit.addRoster(roster, layout);
		const load = importer(kit);
		// An abbreviation needs no answer.
		const short = await (
			await load(roll("MAPLE HOLLOW HMWNRS ASSN", [2026]), rollPlan)
		).preview();
		expect(short.rows[2]).toMatchObject({ issues: [], ask: { common: true } });
		// The builder is not the association, although it has the name of the place.
		const builder = await (
			await load(roll("MAPLE HOLLOW HOMES LLC", [2026]), rollPlan)
		).preview();
		expect(builder.rows[2]).toMatchObject({
			issues: [expect.stringContaining("No home matches")],
			ask: {
				owner: "Maple Hollow Homes LLC",
				like: [{ what: "parcel", key: "mh-9" }],
			},
		});
		const years = roll("MHHA", [2025, 2026]);
		const batch = await load(years, rollPlan, [
			{ row: 4, common: true, alias: true },
		]);
		const preview = await batch.preview();
		// The other year follows, and so does the change of owners between them.
		expect(preview.blockers).toEqual([]);
		expect(preview.totals.counts).toMatchObject({ alias: 1, sold: 1 });
		expect(preview.rows[4].notes).toEqual([
			"Only the end of the street differs from 3 Cedar Way. Check the home",
			"The 2025 roll named Birch Homes LLC as owner",
		]);
		const run = await batch.apply();
		expect((await readOwnership(db, a)).aliases).toMatchObject([
			{ other: "Mhha" },
		]);
		const next = await (await load(roll("MHHA", [2027]), rollPlan)).preview();
		expect(next.blockers).toEqual([]);
		expect(next.totals.counts.alias).toBeUndefined();
		const other = await operator(["accounting.view"]);
		await expect(readOwnership(db, other)).rejects.toThrow();
		await kit.act({ kind: "undo", id: run, reason: "Wrong file" });
		expect(await db.select().from(schema.ownershipNames)).toEqual([]);
	}));

it("links a document to every document it refers to", () =>
	association(async (kit) => {
		const { db, a } = kit;
		const load = importer(kit);
		const plan: PublicPlan = {
			type: "instruments",
			sheet: 0,
			header: 0,
			mapping: {
				documentKind: 0,
				recorded: 1,
				instrument: 2,
				book: 3,
				subject: 4,
				related: 5,
			},
		};
		const body = (related: string) => `Type,Recorded,Number,Book,Title,Refers
Declaration,2018-05-01,2018-900,"Book 512, Page 101",Declaration,
Amendment,2021-06-11,2021-1300,,First amendment,2018-900
Amendment,2021-08-01,2021-1700,,Correction,"${related}"
`;
		// An earlier version kept only one reference.
		await (await load(body("2018-900"), plan)).apply();
		const more = await load(
			body("2021/1300; Book 512, Page 101; 1999-1"),
			plan,
		);
		const preview = await more.preview();
		expect(preview.blockers).toEqual([]);
		expect(preview.totals.counts).toEqual({ known: 2, linked: 1 });
		expect(preview.rows[2].notes).toEqual([
			"The register has no document 1999-1",
		]);
		const run = await more.apply();
		const register = async () => (await readOwnership(db, a)).instruments;
		const names = (list: { title: string }[]) => list.map((r) => r.title);
		const [correction, amendment, declaration] = await register();
		expect(names(correction.refersTo)).toEqual([
			"Declaration",
			"First amendment",
		]);
		expect(names(amendment.referredBy)).toEqual(["Correction"]);
		expect(names(declaration.referredBy)).toEqual([
			"First amendment",
			"Correction",
		]);
		await kit.act({ kind: "undo", id: run, reason: "Wrong file" });
		expect(names((await register())[0].refersTo)).toEqual(["Declaration"]);
		const edit = (refersTo: string[]) => ({
			action: "instrument",
			existing: { id: correction.id, revision: 1 },
			kind: "amendment",
			title: "Correction",
			recordedOn: "2021-08-01",
			instrument: "2021-1700",
			book: "",
			grantors: [],
			grantees: [],
			propertyId: "",
			parcelId: "",
			refersTo,
			documentId: "",
		});
		await expect(save(kit, edit([correction.id]))).rejects.toThrow();
		await save(kit, edit([amendment.id]));
		expect(names((await register())[0].refersTo)).toEqual(["First amendment"]);
	}));

it("reads wide files and says why it refuses one", async () => {
	const line = (n: number) =>
		Array.from({ length: n }, (_, i) => `c${i}`).join(",");
	const csv = (n: number) => grids("csv", Buffer.from(`${line(n)}\n`));
	expect((await csv(78))[0].data[0]).toHaveLength(78);
	await expect(csv(maxColumns + 1)).rejects.toThrow(
		new MigrationError(
			"The table has more than 512 columns. Delete columns you do not need and add the file again.",
		),
	);
	await expect(grids("csv", Buffer.from("a\n".repeat(5001)))).rejects.toThrow(
		"more than 5,000 rows",
	);
});

it(
	"carries stated kinds and references over from the version before",
	() =>
		earlier(async ({ db, a, upgrade }) => {
			const ids = Array.from({ length: 6 }, () => crypto.randomUUID());
			const [source, run, home, transfer, declaration, amendment] = ids;
			const sql = (text: string, values: unknown[] = []) =>
				db.$client.query(text, values);
			await sql(
				"insert into migration_source(id,actor_id,storage_key,name,label,kind,digest,bytes) values ($1,$2,'migration/x','a.csv','Index','csv','x',1)",
				[source, a.userId],
			);
			await sql(
				`insert into migration_run(id,actor_id,options,source_id,segment,financial,snapshot,totals) values ($1,$2,'{"plan":{"type":"transfers","mapping":{"grantee":1,"transferKind":2}}}',$3,'transfers-0',false,'x','{}')`,
				[run, a.userId, source],
			);
			await sql(
				"insert into property(id,lot_id,street_address,status,created_by) values ($1,'1','1 Cedar Way','active',$2)",
				[home, a.userId],
			);
			await sql(
				"insert into title_transfer(id,actor_id,run_id,property_id) values ($1,$2,$3,$4)",
				[transfer, a.userId, run, home],
			);
			await sql(
				"insert into title_transfer_source(actor_id,run_id,source_id,row_number,transfer_id,basis,recorded_on,grantors,grantees,kind) values ($1,$2,$3,2,$4,'index','2020-01-01','{}','{Ana}','trust')",
				[a.userId, run, source, transfer],
			);
			for (const [id, title, related] of [
				[declaration, "Declaration", null],
				[amendment, "Amendment", declaration],
			])
				await sql(
					"insert into recorded_instrument(id,actor_id,kind,title,recorded_on,grantors,grantees,related_id) values ($1,$2,'other',$3,'2020-01-01','{}','{}',$4)",
					[id, a.userId, title, related],
				);
			await upgrade();
			expect(await db.select().from(schema.titleSources)).toMatchObject([
				{ stated: true },
			]);
			expect(await db.select().from(schema.instrumentLinks)).toEqual([
				{ instrumentId: amendment, refersTo: declaration, runId: null },
			]);
			const kept = await db
				.select({ related: schema.instruments.relatedId })
				.from(schema.instruments)
				.orderBy(asc(schema.instruments.title));
			expect(kept).toEqual([{ related: null }, { related: null }]);
		}),
	30000,
);
