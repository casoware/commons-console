import { eq, sql } from "drizzle-orm";
import { expect, it } from "vitest";
import * as schema from "#/db/schema";
import { roster as billed } from "../billing/context.server";
import { createRegister } from "../properties/register.server";
import { suggested } from "./files.server";
import type { Options } from "./history-model";
import type { Decision, Layout } from "./input";
import { associations } from "./testing";

const association = associations(undefined, ["access.manage"]);

const fixed = (otherwise: string) => ({
	parts: [],
	join: " " as const,
	otherwise,
});

it("recognises headings whatever their case, separators and common synonyms", () => {
	const read = (heading: string) =>
		Object.keys(
			suggested(
				[heading.split(","), heading.split(",").map(() => "x")],
				"roster",
			).mapping,
		).sort();
	expect(
		read(
			"STREET_ADDRESS,owner-name,E_Mail,Primary_Phone,Owner_Mailing_Address,Ownership-Start,Date_Sold,Preferred_Contact_Method",
		),
	).toEqual(
		[
			"street",
			"name",
			"email",
			"phone",
			"mailing",
			"starts",
			"ends",
			"preference",
		].sort(),
	);
	expect(read("Property Street Address:,Homeowner,lot_no,person_id")).toEqual([
		"lot",
		"name",
		"person",
		"street",
	]);
});

const layout: Layout = {
	sheet: 0,
	header: 0,
	end: 6,
	sequence: { prefix: "", start: 1 },
	recipients: true,
	mapping: {
		street: 0,
		name: 1,
		starts: {
			parts: [{ column: 2 }],
			join: " ",
			otherwise: "2024-01-01",
		},
		ends: 3,
		phone: 4,
		preference: 5,
	},
};
const body = `Address,Name,Start,End,Phone,Preference
12 Alder Lane,Ada Birch,2015-03-01,,555-0100,Text
12 Alder Lane,Former Cedar,2001-05-01,2015-03-01,,
12 Alder Lane,Early Elm,,2001-05-01,,
14 Alder Lane,Ada Birch,,,,Phone/Text
16 Alder Lane,Finn Fir,,,555-0101,Phone
`;

it("imports former owners as history only, and asks whether a name is one person", async () => {
	await association(async (kit) => {
		const { db, a, stage, change, review, confirm } = kit;
		const source = await stage(body);
		const id = await change({ kind: "map", id: source, layout });
		const found = await review(source, id);
		expect(found.rows.map((r) => r.relation)).toEqual([
			"owner",
			"former",
			"former",
			"owner",
			"owner",
		]);
		// The date set for blank rows is not given to a former owner.
		expect(found.rows[2]).toMatchObject({
			startsOn: null,
			endsOn: "2001-05-01",
			issues: [],
			notes: ["Start date not recorded"],
		});
		expect(found.controls).toMatchObject({ lots: 3, unowned: 0 });
		const [first, , , second] = found.rows;
		for (const row of [first, second])
			expect(row.issues.join()).toContain("Possible duplicate person");
		expect(second.candidates).toEqual([
			expect.objectContaining({ row: first.key, home: "12 Alder Lane" }),
		]);
		await expect(confirm(source, id)).rejects.toThrow("Resolve");
		let revision = 1;
		const decide = (changes: Partial<Decision>) =>
			change({
				kind: "decide",
				id,
				revision: revision++,
				row: second.key,
				decision: {
					kind: "include",
					reason: "Asked the owner",
					lot: "",
					street: second.street,
					name: second.name,
					person: "",
					match: null,
					...changes,
				} as Decision,
			});
		// A decision about something else does not answer the question.
		await decide({});
		expect((await review(source, id)).unresolved).toBe(2);
		await decide({ separate: true });
		const apart = await review(source, id);
		expect(apart.unresolved).toBe(1);
		// Ada of 14 Alder Lane is now somebody else, who left no number to call.
		expect(apart.rows[3].issues).toEqual([
			"Phone is preferred but no number is given",
		]);
		expect(apart.controls.people).toBe(5);
		await decide({ person: first.person });
		const joined = await review(source, id);
		expect(joined.controls.people).toBe(4);
		expect(joined.unresolved).toBe(0);
		await confirm(source, id);
		const options: Options = {
			sourceId: source,
			agreement: "Board minutes",
			plan: { type: "roster", previewId: id },
		};
		const rehearsal = await kit.rehearse(options);
		expect(rehearsal.created).toMatchObject({
			homes: { length: 3 },
			people: { length: 4 },
			links: { length: 5 },
			past: { length: 2 },
			recipients: { length: 3 },
		});
		const batch = await kit.apply(options);
		const data = await createRegister(db).read(a);
		const named = (name: string) => data.parties.find((p) => p.name === name);
		const ada = named("Ada Birch");
		expect(
			data.relationships.filter((r) => r.personId === ada?.id),
		).toHaveLength(2);
		const past = data.relationships.filter((r) => r.endsOn);
		expect(past.map((r) => [r.role, r.startsOn, r.endsOn])).toEqual([
			["owner", "2001-05-01", "2015-03-01"],
			["owner", null, "2001-05-01"],
		]);
		// A former owner is on nobody's bill, gets no mail and holds no contact role.
		const bills = await db.transaction((tx) => billed(tx, sql`true`));
		expect(bills.map((b) => [b.property, b.recipient?.name])).toEqual([
			["12 Alder Lane", "Ada Birch"],
			["14 Alder Lane", "Ada Birch"],
			["16 Alder Lane", "Finn Fir"],
		]);
		expect(named("Former Cedar")?.homeAddress).toBeNull();
		const choices = await db.select().from(schema.contactChoices);
		expect(
			choices.map((c) => [c.contactBy, c.postal, c.emailNotice]).sort(),
		).toEqual([
			["phone", false, false],
			["text", false, false],
		]);

		// The same file again adds nothing, and the roster now offers the match.
		const again = await stage(body.replace("16 Alder Lane", "18 Alder Lane"));
		const next = await change({ kind: "map", id: again, layout });
		const repeat = await review(again, next);
		expect(repeat.rows.map((r) => !!r.present)).toEqual([
			true,
			true,
			true,
			true,
			false,
		]);
		expect(repeat.rows[4].candidates[0]).toMatchObject({
			id: named("Finn Fir")?.id,
			home: "16 Alder Lane",
		});

		// Ownership that had ended before the import does not block the undo.
		await kit.act({ kind: "undo", id: batch, reason: "Wrong file" });
		expect(await db.select().from(schema.propertyRelationships)).toEqual([]);
		expect(
			await db
				.select()
				.from(schema.people)
				.where(eq(schema.people.name, "Former Cedar")),
		).toEqual([]);
	});
}, 30000);

it("refuses former owners whose dates are missing, reversed or contradicted", async () => {
	await association(async (kit) => {
		const source = await kit.stage(`Address,Name,Start,End,Role
12 Alder Lane,Ada Birch,2015-03-01,,Owner
12 Alder Lane,Former Cedar,,,Former owner
12 Alder Lane,Early Elm,2002-01-01,2001-05-01,Former owner
12 Alder Lane,Late Larch,,2999-01-01,Former owner
12 Alder Lane,Ada Birch,2010-01-01,2016-01-01,Former owner
12 Alder Lane,Pass Poplar,2015-03-01,2015-03-01,Former owner
12 Alder Lane,Ada Birch,2015-03-01,2015-03-01,Former owner
12 Alder Lane,Twice Teak,2012-04-02,2012-04-02,Former owner
12 Alder Lane,Twice Teak,2011-01-01,2013-01-01,Former owner
`);
		const id = await kit.change({
			kind: "map",
			id: source,
			layout: {
				...layout,
				end: 10,
				mapping: {
					street: 0,
					name: 1,
					starts: 2,
					ends: 3,
					relation: 4,
					person: 1,
					kind: fixed("individual"),
				},
			},
		});
		const { rows } = await kit.review(source, id);
		expect(rows.map((r) => r.issues)).toEqual([
			[],
			["Enter the date the former owner's ownership ended"],
			["The end date is before the start date"],
			["The end date is in the future"],
			["Another row has this person as an owner for part of that time"],
			// Bought and sold on the day the next owner begins.
			[],
			["Another row has this person as an owner for part of that time"],
			["Another row has this person as an owner for part of that time"],
			["Another row has this person as an owner for part of that time"],
		]);
	});
}, 30000);
