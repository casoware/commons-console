import { expect, it } from "vitest";
import {
	changes,
	combine,
	examine,
	match,
	type Source,
	suggestKind,
} from "./chain";
import { referenceKey } from "./model";
import { compareNames, parties } from "./names";

const source = (facts: Partial<Source>): Source => ({
	basis: "index",
	recordedOn: null,
	closedOn: null,
	contractOn: null,
	cents: null,
	instrument: null,
	book: null,
	grantors: [],
	grantees: [],
	mailing: null,
	kind: "sale",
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
		spelled: [{ roster: "Kofi Ossei", title: "Kofi Osei" }],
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
		examine(chain, [owner("Ana Rivera", "2020-03-10")], ["Lee Park"]),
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
