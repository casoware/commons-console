import { expect, it } from "vitest";
import {
	finder,
	fullAddress,
	namedHomes,
	recordedAddress,
	shortAddress,
	sortHomes,
	streetKey,
} from "./address";

it("names a home by number, street and unit", () => {
	for (const [address, short] of [
		["12 Alder Lane", "12 Alder Lane"],
		["12  Alder Lane, Mapleton, NY 10001", "12 Alder Lane"],
		["12 Alder Lane\nMapleton, NY", "12 Alder Lane"],
		["12 Alder Lane, Unit 3, Mapleton", "12 Alder Lane, Unit 3"],
		["12 Alder Lane #3", "12 Alder Lane #3"],
		["12, Alder Lane, Mapleton", "12 Alder Lane"],
		["Lot 5, Alder Lane, Mapleton", "Lot 5, Alder Lane"],
		["Clubhouse", "Clubhouse"],
	])
		expect(shortAddress(address)).toBe(short);
	expect(fullAddress("12 Alder Lane\nMapleton,  NY")).toBe(
		"12 Alder Lane, Mapleton, NY",
	);
	// Labels recorded while homes were still named by lot.
	expect(recordedAddress("Lot 7 · 12 Alder Lane")).toBe("12 Alder Lane");
	expect(recordedAddress("7 · 12 Alder Lane")).toBe("12 Alder Lane");
});

it("sorts by street, then by house number and unit as numbers", () => {
	const sorted = [
		"2 Birch Court",
		"112 Alder Lane",
		"12B Alder Ln",
		"9 Alder Lane, Unit 10",
		"12 Alder Lane",
		"9 Alder Lane Unit 2",
		"9 Alder Lane",
	];
	expect(sortHomes(sorted, (a) => a)).toEqual([
		"9 Alder Lane",
		"9 Alder Lane Unit 2",
		"9 Alder Lane, Unit 10",
		"12 Alder Lane",
		"12B Alder Ln",
		"112 Alder Lane",
		"2 Birch Court",
	]);
});

it("tells homes with one address apart, by lot ID only for an office", () => {
	const homes = [
		{ id: "c", street: "14 Alder Lane", lot: "3" },
		{ id: "a", street: "Alder Lane", lot: "1" },
		{ id: "b", street: "ALDER LN", lot: "2" },
	];
	expect(namedHomes(homes).map((h) => h.name)).toEqual([
		"Alder Lane (1)",
		"ALDER LN (2)",
		"14 Alder Lane",
	]);
	expect(namedHomes(homes, { lots: true })).toEqual([
		{ id: "a", name: "Alder Lane (lot 1)" },
		{ id: "b", name: "ALDER LN (lot 2)" },
		{ id: "c", name: "14 Alder Lane" },
	]);
});

it("finds addresses and names whatever their spacing, case and abbreviation", () => {
	const home = "12 Alder Lane, Mapleton";
	for (const term of [
		"12  alder ln",
		"12 ALDER LANE",
		"alder lane 12",
		"12 Ald",
		"12 alder ln.",
		"lder",
		"",
	])
		expect(finder(term)(home), term).toBe(true);
	for (const term of ["2 alder lane", "12 alder court", "112 alder"])
		expect(finder(term)(home), term).toBe(false);
	expect(finder("obrien")("Ada O'Brien-Birch", null)).toBe(true);
	expect(finder("brien  birch")("Ada O'Brien-Birch")).toBe(true);
	expect(streetKey("12 oak dr")).toBe(
		streetKey("12 Oak Drive, Mapleton, NY 10001"),
	);
	expect(streetKey("12 Oak Drive, Unit 3")).not.toBe(streetKey("12 Oak Drive"));
	expect(streetKey("12 Oak Drive")).toBe(streetKey("12  OAK DR."));
});
