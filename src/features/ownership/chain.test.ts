import { expect, it } from "vitest";
import { history } from "./bulk";
import {
	changes,
	combine,
	examine,
	inOrder,
	match,
	type Source,
	suggestKind,
} from "./chain";
import { compareReferences, isPaper, referenceKey } from "./model";
import { compareNames, isLender, judge, parties } from "./names";

const source = (facts: Partial<Source>): Source => ({
	basis: "index",
	recordedOn: null,
	deedOn: null,
	closedOn: null,
	contractOn: null,
	cents: null,
	instrument: null,
	book: null,
	grantors: [],
	grantees: [],
	mailing: null,
	kind: "sale",
	stated: false,
	chosen: false,
	newHome: false,
	memo: null,
	run: "1",
	order: 1,
	file: "Deed index",
	...facts,
});
const deed = (id: string, facts: Partial<Source>) =>
	combine(id, null, [source(facts)]);
const owner = (name: string, startsOn: string, kind = "individual") => ({
	id: `link ${name}`,
	personId: `person ${name}`,
	name,
	kind: kind as "individual" | "trust",
	startsOn,
});

it("reads the names of a public record as people write them", () => {
	expect(parties("RIVERA, ANA M & LUIS")).toEqual([
		"Ana M Rivera",
		"Luis Rivera",
	]);
	expect(parties("Ana and Luis Rivera")).toEqual(["Ana Rivera", "Luis Rivera"]);
	expect(parties("OSEI KOFI & ABENA", true)).toEqual([
		"Kofi Osei",
		"Abena Osei",
	]);
	expect(parties("BIRCH & SONS BUILDERS LLC")).toEqual([
		"Birch & Sons Builders LLC",
	]);
	expect(parties("O'NEIL-KANE, MARA; DIAZ, JO")).toEqual([
		"Mara O'Neil-Kane",
		"Jo Diaz",
	]);
	expect(compareNames("Rivera Ana", "Ana M. Rivera")).toBe("same");
	expect(compareNames("Ana Rivera", "Ana Rivero")).toBe("similar");
	expect(compareNames("Ana Rivera", "Luis Rivera")).toBeNull();
	// A trust that carries a name is another owner than the person.
	expect(compareNames("Ana Rivera", "Ana Rivera Living Trust")).toBeNull();
	expect(compareNames("Kim", "Kim Lane")).toBeNull();
	expect(referenceKey("2031-00012045")).toBe(referenceKey("2031/12045"));
});

it("suggests what a deed did", () => {
	const kind = (
		grantors: string[],
		grantees: string[],
		cents: number | null,
		ordinary: boolean | null = null,
		memo = "",
	) => suggestKind({ grantors, grantees, cents, ordinary, memo });
	expect(kind(["Birch Homes LLC"], ["Ana Rivera"], 30000000, true)).toBe(
		"sale",
	);
	expect(kind(["Ana Rivera"], ["Ana Rivera Living Trust"], 100)).toBe("trust");
	expect(kind(["Ana Rivera"], ["Ana Rivera", "Jo Diaz"], 0)).toBe("family");
	expect(kind(["Ana Rivera"], ["Kofi Osei"], 100)).toBe("other");
	expect(
		kind(["Ana Rivera"], ["Ana Rivera"], 0, false, "Correction deed"),
	).toBe("correction");
});

it("joins two sources of one transfer and keeps each date's witness", () => {
	const recorded = source({
		recordedOn: "2031-05-20",
		instrument: "2031-00012045",
		grantors: ["Birch Homes LLC"],
		grantees: ["Ana M Rivera"],
	});
	const sold = source({
		basis: "sales",
		closedOn: "2031-05-02",
		cents: 41250000,
		grantees: ["Ana Rivera"],
		file: "Sales list",
		order: 2,
	});
	const known = combine("a", null, [recorded]);
	expect(match(sold, known)).toBe("same");
	expect(combine("a", null, [recorded, sold])).toMatchObject({
		recorded: { value: "2031-05-20", file: "Deed index" },
		closed: { value: "2031-05-02", file: "Sales list" },
		price: { value: 41250000, file: "Sales list" },
		day: "2031-05-02",
		grantees: ["Ana M Rivera"],
	});
	// The same book and page under another heading.
	expect(
		match(source({ recordedOn: "2040-01-01", book: "2031/12045" }), known),
	).toBe("same");
	// Same day and buyer, other number: a person decides.
	expect(match({ ...recorded, instrument: "2031-12046" }, known)).toBe(
		"likely",
	);
	// A later sale by somebody else is its own transfer.
	expect(
		match(source({ recordedOn: "2031-05-21", grantees: ["Kofi Osei"] }), known),
	).toBeNull();
	expect(changes(recorded, [recorded])).toEqual([]);
	expect(changes({ ...sold, cents: 41500000 }, [recorded, sold])).toEqual([
		"price",
	]);
	expect(changes(sold, [recorded])).toBeNull();
});

it("proposes roster changes from the record of title", () => {
	const first = deed("sale", {
		recordedOn: "2020-03-10",
		closedOn: "2020-03-01",
		grantees: ["Ana Rivera", "Luis Rivera"],
	});
	const trust = deed("trust", {
		recordedOn: "2024-06-01",
		grantors: ["Ana Rivera", "Luis Rivera"],
		grantees: ["Rivera Family Trust"],
		kind: "trust",
	});
	const roster = [
		owner("Ana Rivera", "2020-03-01"),
		owner("Luis Rivera", "2020-03-01"),
	];
	expect(examine([first], roster)).toMatchObject({
		state: "agrees",
		proposal: null,
		householdSince: "2020-03-01",
	});
	const moved = examine([trust, first], roster);
	expect(moved).toMatchObject({
		state: "differs",
		owners: ["Rivera Family Trust"],
		since: "2024-06-01",
		// A trust is not a new household.
		householdSince: "2020-03-01",
		proposal: {
			household: "continues",
			starts: [{ name: "Rivera Family Trust", on: "2024-06-01" }],
		},
	});
	// Without the deed before it, nobody knows when the household came.
	expect(examine([trust], roster).householdSince).toBeNull();
	expect(moved.proposal?.ends).toMatchObject([
		{ name: "Ana Rivera", on: "2024-06-01", stays: true },
		{ name: "Luis Rivera", on: "2024-06-01", stays: true },
	]);
	const sold = deed("sold", {
		closedOn: "2027-02-01",
		grantors: ["Rivera Family Trust"],
		grantees: ["Kofi Osei"],
	});
	// The roster never heard of the trust. Each date still comes from its deed.
	expect(examine([first, trust, sold], roster).proposal).toMatchObject({
		household: "new",
		ends: [
			{ on: "2024-06-01", transfer: "trust" },
			{ on: "2024-06-01", transfer: "trust" },
		],
		starts: [{ name: "Kofi Osei", on: "2027-02-01", transfer: "sold" }],
	});
	// The office already knows a sale that the file does not have yet.
	expect(examine([first], [owner("Mara Kane", "2026-01-01")])).toMatchObject({
		state: "ahead",
		proposal: null,
	});
	// One letter off is the same owner with a spelling to check.
	expect(examine([sold], [owner("Kofi Ossei", "2027-02-01")])).toMatchObject({
		state: "agrees",
		questions: [{ other: "Kofi Ossei", name: "Kofi Osei" }],
	});
});

it("names former owners and first days that only older deeds know", () => {
	const older = deed("older", {
		recordedOn: "2011-05-04",
		grantors: ["Birch Homes LLC"],
		grantees: ["Jo Diaz", "Lee Park"],
	});
	const split = deed("split", {
		recordedOn: "2015-02-02",
		grantors: ["Jo Diaz", "Lee Park"],
		grantees: ["Jo Diaz"],
		kind: "family",
	});
	const sold = deed("sold", {
		recordedOn: "2020-03-10",
		closedOn: "2020-03-01",
		grantors: ["Jo Diaz"],
		grantees: ["Ana Rivera"],
	});
	const chain = [sold, split, older];
	const found = examine(chain, [owner("Ana M Rivera", "2021-01-01")]);
	expect(found).toMatchObject({
		state: "agrees",
		former: [
			// Each left by another deed. Jo stayed through the first one.
			{ name: "Lee Park", on: "2011-05-04", until: "2015-02-02" },
			{ name: "Jo Diaz", on: "2011-05-04", until: "2020-03-01", left: "sold" },
		],
		corrections: [{ was: "2021-01-01", on: "2020-03-01", transfer: "sold" }],
	});
	// Either day of the deed is right, and nobody is added twice.
	expect(
		examine(chain, [owner("Ana Rivera", "2020-03-10")], {
			past: ["Lee Park"],
		}),
	).toMatchObject({ former: [{ name: "Jo Diaz" }], corrections: [] });
	// Only the recording is known. A first day shortly before it is the closing.
	const index = [
		deed("index", { recordedOn: "2020-03-10", grantees: ["Ana"] }),
	];
	const starts = (day: string) =>
		examine(index, [owner("Ana", day)]).corrections.length;
	expect(starts("2020-02-20")).toBe(0);
	expect(starts("2020-04-20")).toBe(1);
	expect(starts("2018-02-20")).toBe(1);
	// Somebody else sold it, so a deed is missing and the last day is unknown.
	const gap = { ...sold, grantors: ["Mara Kane"] };
	expect(examine([gap, older], []).former).toEqual([]);
	// A seller who also buys owned the home before. No deed here says since when.
	expect(examine([split], [owner("Jo Diaz", "2001-01-01")])).toMatchObject({
		former: [],
		corrections: [],
	});
});

const day = "2031-05-20";
const order = (...deeds: ReturnType<typeof deed>[]) => {
	const { chain, ties } = inOrder(deeds);
	// The order of the input never decides.
	expect(inOrder([...deeds].reverse())).toEqual({ chain, ties });
	return {
		ids: chain.map((t) => t.id).join(" "),
		unclear: ties.some((t) => t.unclear),
	};
};
it("orders the deeds of one day by who sold to whom", () => {
	const facts = { recordedOn: day };
	const land = deed("land", {
		...facts,
		grantors: ["Hollow Land Company"],
		grantees: ["Birch Homes LLC"],
	});
	const bought = deed("bought", {
		...facts,
		grantors: ["BIRCH HOMES LLC"],
		grantees: ["Ana Rivera"],
	});
	const trust = deed("trust", {
		...facts,
		grantors: ["Rivera, Ana M"],
		grantees: ["Rivera Family Trust"],
		kind: "trust",
	});
	expect(order(bought, land)).toEqual({ ids: "land bought", unclear: false });
	expect(order(trust, land, bought)).toEqual({
		ids: "land bought trust",
		unclear: false,
	});
	// The owner who bought that day stays, and the builder is a former one.
	expect(examine([bought, land], [owner("Ana Rivera", day)])).toMatchObject({
		state: "agrees",
		owners: ["Ana Rivera"],
		proposal: null,
	});
	// Somebody the home passed through in one day held title for that day.
	expect(
		examine([bought, land, trust], [owner("Rivera Family Trust", day)]).former,
	).toMatchObject([
		{ name: "Birch Homes LLC", on: day, until: day, left: "bought" },
		{ name: "Ana Rivera", on: day, until: day, left: "trust" },
	]);
	expect(
		examine([bought, land], [owner("Birch Homes LLC", day)]).proposal,
	).toMatchObject({
		ends: [{ name: "Birch Homes LLC", on: day, transfer: "bought" }],
		starts: [{ name: "Ana Rivera", on: day }],
	});
	// The chain outranks the numbers of the office.
	expect(
		order(
			{ ...land, instrument: "2031-200" },
			{ ...bought, instrument: "2031-100" },
		).ids,
	).toBe("land bought");
});

it("orders by correction, number and closing where the names say nothing", () => {
	const sale = { recordedOn: day, grantors: ["Birch Homes LLC"] };
	const first = deed("first", { ...sale, grantees: ["Ana Rivera"] });
	const fixed = deed("fixed", {
		...sale,
		grantees: ["Ana Rivera", "Luis Rivera"],
		kind: "correction",
	});
	expect(order(fixed, first)).toEqual({ ids: "first fixed", unclear: false });
	const [a, b] = [
		deed("a", { recordedOn: day, grantees: ["Ana Rivera"] }),
		deed("b", { recordedOn: day, grantees: ["Kofi Osei"] }),
	];
	expect(order(a, b).unclear).toBe(true);
	expect(
		order({ ...a, instrument: "2031-0102" }, { ...b, instrument: "2031/99" }),
	).toEqual({ ids: "b a", unclear: false });
	expect(order({ ...a, book: "512 / 110" }, { ...b, book: "512/98" })).toEqual({
		ids: "b a",
		unclear: false,
	});
	const closed = (on: string) => ({ value: on, file: "Sales" });
	expect(
		order(
			{ ...a, closed: closed("2031-05-04") },
			{ ...b, closed: closed("2031-05-02") },
		),
	).toEqual({ ids: "b a", unclear: false });
	// A person outranks everything else.
	expect(
		order(
			{ ...a, instrument: "2031-0102", position: 0 },
			{ ...b, instrument: "2031-99", position: 1 },
		).ids,
	).toBe("a b");
	// A third deed that arrives later is open again.
	expect(
		order(
			{ ...a, position: 0 },
			{ ...b, position: 1 },
			{
				...deed("c", { recordedOn: day, grantees: ["Mara Kane"] }),
			},
		).unclear,
	).toBe(true);
	expect(compareReferences("2031-5", "512/98/1")).toBeNull();
	expect(compareReferences("A-5", "B-4")).toBeNull();
});

it("proposes nothing while the order of two deeds is unclear", () => {
	// Out of a trust and back into it on one day: each side leads to the other.
	const out = deed("out", {
		recordedOn: day,
		grantors: ["Rivera Family Trust"],
		grantees: ["Ana Rivera"],
	});
	const back = deed("back", {
		recordedOn: day,
		grantors: ["Ana Rivera"],
		grantees: ["Rivera Family Trust"],
		kind: "trust",
	});
	const older = deed("older", {
		recordedOn: "2020-03-10",
		grantors: ["Birch Homes LLC"],
		grantees: ["Jo Diaz"],
	});
	for (const roster of [
		[owner("Ana Rivera", "2019-01-01")],
		[owner("Rivera Family Trust", "2019-01-01", "trust")],
		[owner("Mara Kane", "2019-01-01")],
		[],
	])
		for (const chain of [
			[out, back],
			[back, out, older],
		])
			expect(examine(chain, roster)).toMatchObject({
				state: "unclear",
				owners: [],
				proposal: null,
				former: [],
				corrections: [],
				ties: [{ unclear: true, set: false }],
			});
	// A person sets it, and the newest deed counts again.
	const set = examine(
		[
			{ ...out, position: 0 },
			{ ...back, position: 1 },
		],
		[owner("Ana Rivera", "2019-01-01")],
	);
	expect(set).toMatchObject({
		owners: ["Rivera Family Trust"],
		ties: [{ ids: ["out", "back"], unclear: false, set: true }],
		proposal: { starts: [{ name: "Rivera Family Trust" }] },
	});
	// Two index rows of one sale to the same people need no order.
	expect(order(out, { ...out, id: "twin" }).unclear).toBe(false);
});

it("does not take a mortgage for a sale", () => {
	const sale = deed("sale", {
		recordedOn: day,
		grantors: ["Birch Homes LLC"],
		grantees: ["Ana Rivera"],
	});
	const mortgage = deed("mortgage", {
		recordedOn: day,
		grantors: ["Ana Rivera"],
		grantees: ["Hollow Savings Bank"],
		kind: "none",
	});
	expect(examine([mortgage, sale], [owner("Ana Rivera", day)])).toMatchObject({
		state: "agrees",
		owners: ["Ana Rivera"],
		ties: [],
	});
	expect(["Mortgage", "Deed of Trust", "Lien"].every(isPaper)).toBe(true);
	expect(["Warranty Deed", "Release Deed"].some(isPaper)).toBe(false);
	expect(isLender("HOLLOW SAVINGS BANK")).toBe(true);
	expect(isLender("Ana Banks")).toBe(false);
});

it("keeps what a file states when a later one guesses or is blank", () => {
	const index = source({
		recordedOn: day,
		instrument: "2031-5",
		grantors: ["Ana Rivera"],
		grantees: ["Rivera Family Trust"],
		kind: "trust",
		stated: true,
	});
	const sales = source({
		basis: "sales",
		deedOn: "2031-05-01",
		closedOn: "2031-05-02",
		grantees: ["Rivera Family Trust"],
		kind: "sale",
		order: 2,
		file: "Sales list",
	});
	const both = combine("a", null, [index, sales]);
	expect(both).toMatchObject({
		kind: "trust",
		kindBy: "file",
		from: { kind: "Deed index", instrument: "Deed index" },
		recorded: { value: day, file: "Deed index" },
		deeded: { value: "2031-05-01", file: "Sales list" },
		closed: { value: "2031-05-02", file: "Sales list" },
		grantors: ["Ana Rivera"],
	});
	// In either order of arrival, and for a guess that says more than another.
	const early = { ...sales, order: 0 };
	expect(combine("a", null, [early, index]).kind).toBe("trust");
	const guess = { ...index, stated: false };
	expect(combine("a", null, [guess, sales])).toMatchObject({
		kind: "trust",
		kindBy: "guess",
	});
	// A statement replaces a guess, and a person replaces both.
	expect(combine("a", null, [guess, { ...sales, stated: true }]).kind).toBe(
		"sale",
	);
	expect(
		combine("a", null, [index, { ...sales, kind: "family", chosen: true }]),
	).toMatchObject({ kind: "family", kindBy: "import" });
	expect(combine("a", "other", [index, sales]).kindBy).toBe("person");
	// A deed date alone finds the recorded deed and is not a recording date.
	const signed = { ...sales, closedOn: null };
	expect(match(signed, combine("a", null, [index]))).toBe("same");
	expect(combine("a", null, [signed])).toMatchObject({
		recorded: null,
		day: "2031-05-01",
	});
	// The list was once read with its deed date as the recording date.
	const misread = { ...signed, recordedOn: "2031-05-01", deedOn: null };
	expect(combine("a", null, [misread]).recorded).not.toBeNull();
	expect(combine("a", null, [misread, { ...signed, order: 3 }])).toMatchObject({
		recorded: null,
		deeded: { value: "2031-05-01" },
	});
});

it("compares the names one home can have for a person", () => {
	for (const [a, b] of [
		["DOLE, KATHERINE M", "Katherine Dole"],
		["Dole Katherine", "katherine dole"],
		["Katherine Dole, Jr.", "Katherine Dole"],
		["Lena & Tomas Reed", "Tomas Reed"],
		["Mary Ann Lee", "Maryann Lee"],
		["Maple Hollow Homeowners Assn", "Maple Hollow HOA"],
	])
		expect([a, b, compareNames(a, b)]).toEqual([a, b, "same"]);
	for (const [a, b] of [
		["Kate Dole", "Katherine Dole"],
		["K Dole", "Katherine Dole"],
		["Thomas R Reed", "Tomas Reed"],
		["John Reed Jr", "John Reed Sr"],
		["Birch Homes", "Birch Homes LLC"],
		[
			"Maple Hollow Homeowners Assoc",
			"Maple Hollow Homeowners Association, Inc.",
		],
		["Maple Hollow Homeowners Ass", "Maple Hollow Homeowners Association"],
	])
		expect([a, b, compareNames(a, b)]).toEqual([a, b, "similar"]);
	for (const [a, b] of [
		["Lena Reed", "Tomas Reed"],
		["Ana Rivera", "Ana Rivera LLC"],
		["Birch Homes LLC", "Birch Holdings LLC"],
		["Maple Hollow Homes LLC", "Maple Hollow Homeowners Association"],
		["Jo Diaz", "Lee Diaz"],
	])
		expect([a, b, compareNames(a, b)]).toEqual([a, b, null]);
});

it("remembers what a person said about two names", () => {
	const answers = [
		{ home: "h", name: "Kate Dole", other: "Katherine Dole", same: false },
		{ home: null, name: "Birch Homes LLC", other: "BH Sales", same: true },
	];
	const compare = judge(answers);
	expect(compare("DOLE, KATHERINE M", "Dole, Kate")).toBeNull();
	expect(compare("BH SALES", "Birch Homes, LLC")).toBe("same");
	expect(judge([])("Kate Dole", "Katherine Dole")).toBe("similar");
	// The answer for the home outranks the one for every home.
	expect(
		judge([{ ...answers[1] }, { ...answers[1], home: "h", same: false }])(
			"BH Sales",
			"Birch Homes LLC",
		),
	).toBeNull();
	// Two names on one deed are two people, however much they look alike.
	expect(
		judge([], [["Dana Reed", "Dan Reed"]])("Reed, Dana", "Dan Reed"),
	).toBeNull();
});

it("asks about a like name before it adds or removes anybody", () => {
	const sale = deed("sale", {
		recordedOn: "2015-06-01",
		grantors: ["Birch Homes LLC"],
		grantees: ["Katherine Dole"],
	});
	const again = deed("again", {
		recordedOn: "2021-06-01",
		grantors: ["Katherine Dole"],
		grantees: ["Kate Dole", "Lee Park"],
		kind: "family",
	});
	const roster = [
		owner("Katherine Dole", "2015-06-01"),
		owner("Lee Park", "2021-06-01"),
	];
	expect(examine([sale, again], roster)).toMatchObject({
		state: "agrees",
		questions: [{ other: "Katherine Dole", name: "Kate Dole" }],
		former: [],
		corrections: [],
		proposal: null,
	});
	const answer = (same: boolean) => ({
		answers: [{ home: "h", name: "Katherine Dole", other: "Kate Dole", same }],
	});
	expect(examine([sale, again], roster, answer(true))).toMatchObject({
		state: "agrees",
		questions: [],
		former: [],
		corrections: [],
	});
	expect(examine([sale, again], roster, answer(false))).toMatchObject({
		state: "differs",
		questions: [],
		missing: ["Kate Dole"],
		extra: ["Katherine Dole"],
	});
	// The roster can hold a couple under one name.
	expect(
		examine([again], [owner("Katherine Dole & Lee Park", "2021-06-01")]),
	).toMatchObject({ state: "agrees", missing: [], extra: [] });
});

it("dates a co-owner whom only a correction names from the deed it corrects", () => {
	const sale = deed("sale", {
		recordedOn: "2020-03-10",
		grantors: ["Birch Homes LLC"],
		grantees: ["Ana Rivera"],
	});
	const fixed = deed("fixed", {
		recordedOn: "2020-09-01",
		grantors: ["Birch Homes LLC"],
		grantees: ["Ana Rivera", "Luis Rivera"],
		kind: "correction",
	});
	const roster = [owner("Ana Rivera", "2020-03-10")];
	expect(examine([sale, fixed], roster).proposal?.starts).toEqual([
		{ name: "Luis Rivera", on: "2020-03-10", transfer: "sale" },
	]);
	expect(
		examine([sale, fixed], [...roster, owner("Luis Rivera", "2020-03-10")]),
	).toMatchObject({ state: "agrees", former: [], corrections: [] });
	// A name a correction takes back never owned the home.
	const typo = deed("typo", {
		recordedOn: "2020-03-10",
		grantors: ["Birch Homes LLC"],
		grantees: ["Mara Kane"],
	});
	expect(examine([typo, fixed], roster)).toMatchObject({ former: [] });
});

it("keeps the first day of an owner whose home went to a trust and back", () => {
	const into = (kind: "sale" | "family") => [
		deed("bought", {
			recordedOn: "2012-01-09",
			grantors: ["Birch Homes LLC"],
			grantees: ["Mara Kane"],
		}),
		deed("out", {
			recordedOn: "2020-03-03",
			grantors: ["Mara Kane"],
			grantees: ["Kane Family Trust"],
			kind: "trust",
		}),
		deed("back", {
			recordedOn: "2022-04-04",
			grantors: ["Kane Family Trust"],
			grantees: ["Mara Kane"],
			kind,
		}),
	];
	const roster = [owner("Mara Kane", "2012-01-09")];
	expect(examine(into("family"), roster).corrections).toEqual([]);
	// Selling it and buying it back later does start again.
	expect(examine(into("sale"), roster).corrections).toMatchObject([
		{ on: "2022-04-04" },
	]);
	expect(
		examine(into("family"), [owner("Mara Kane", "2013-01-01")]).corrections,
	).toHaveLength(1);
});

it("leaves a neighbor on a deed of two homes out of this one", () => {
	const line = deed("line", {
		recordedOn: "2024-02-01",
		grantees: ["Ana Rivera", "Kofi Osei"],
		kind: "family",
	});
	const roster = [owner("Ana Rivera", "2020-03-10")];
	const neighbors = [{ transfer: "line", home: "next", names: ["Kofi Osei"] }];
	expect(examine([line], roster, { neighbors })).toMatchObject({
		state: "agrees",
		proposal: null,
		elsewhere: [{ name: "Kofi Osei", home: "next" }],
	});
	// Somebody who buys both homes at once does own this one.
	const sold = { ...line, grantees: ["Kofi Osei"] };
	expect(examine([sold], roster, { neighbors })).toMatchObject({
		missing: ["Kofi Osei"],
		elsewhere: [],
	});
});

it("says when a deed does not show that an owner gave up everything", () => {
	const roster = [
		owner("Ana Rivera", "2020-03-10"),
		owner("Luis Rivera", "2020-03-10"),
	];
	const into = (kind: "trust" | "sale", grantors: string[]) =>
		examine(
			[
				deed("t", {
					recordedOn: "2024-06-01",
					grantors,
					grantees: [kind === "trust" ? "Rivera Family Trust" : "Kofi Osei"],
					kind,
				}),
			],
			roster,
		).proposal?.ends.map((e) => e.unsure);
	expect(into("trust", ["Ana Rivera", "Luis Rivera"])).toEqual([true, true]);
	expect(into("sale", ["Ana Rivera"])).toEqual([false, true]);
	expect(into("sale", ["Ana Rivera", "Luis Rivera"])).toEqual([false, false]);
});

it("includes at once only what adds history", () => {
	const former = [
		{
			name: "Jo Diaz",
			on: "2011-05-04",
			transfer: "a",
			until: "2020-03-01",
			left: "b",
			like: [] as unknown[],
		},
	];
	const corrections = [
		{ link: "l", name: "Ana", was: null, on: "2020-03-01", transfer: "b" },
	];
	const home = {
		id: "home",
		pending: false,
		unclear: false,
		questions: [],
		last: { id: "b" },
		former,
		corrections,
	};
	expect(history(home)).toMatchObject({
		bulk: true,
		ends: [],
		starts: [],
		past: [{ name: "Jo Diaz" }],
		corrected: [{ link: "l" }],
	});
	for (const open of [
		{ pending: true },
		{ unclear: true },
		{ questions: [{}] },
		{ last: null },
		{ former: [{ ...former[0], like: [{}] }] },
		{ former: [], corrections: [] },
	])
		expect(history({ ...home, ...open })).toBeUndefined();
});
