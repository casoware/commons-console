import { describe, expect, it } from "vitest";
import {
	describeThreshold,
	type Fraction,
	fraction,
	meets,
	type Question,
	type Rules,
	tally,
	turnout,
} from "./model";

const at = (
	numerator: number,
	denominator: number,
	comparison: Fraction["comparison"] = "at least",
): Fraction => ({ numerator, denominator, comparison });
const rules = (changes: Partial<Rules> = {}): Rules => ({
	electorate: "membership",
	cutoff: "2030-01-01",
	opens: "2030-01-02T00:00:00.000Z",
	closes: "2030-01-03T00:00:00.000Z",
	quorum: 1,
	presence: "participation",
	abstentionCounts: true,
	threshold: at(1, 2, "more than"),
	denominator: "decisive",
	tie: "runoff",
	proxy: "disabled",
	joint: "either",
	representatives: false,
	channels: ["online"],
	authority: "Synthetic rule",
	...changes,
});
const resolution: Question = {
	title: "Adopt",
	description: "Vote",
	kind: "resolution",
	seats: 1,
	limit: 1,
	options: [
		{ name: "Yes", biography: "" },
		{ name: "No", biography: "" },
	],
};
const election = (names: string[], seats: number): Question => ({
	...resolution,
	kind: "election",
	seats,
	limit: names.length,
	options: names.map((name) => ({ name, biography: "Nominee" })),
});
const ballot = (...choices: number[]) => ({
	voted: true,
	present: false,
	contested: false,
	abstain: choices[0] === -1,
	choices,
});
const absent = { ...ballot(), voted: false };
const many = <T>(count: number, row: T) => Array<T>(count).fill(row);
const poll = (yes: number, no: number, abstain = 0, missing = 0) => [
	...many(yes, ballot(0)),
	...many(no, ballot(1)),
	...many(abstain, ballot(-1)),
	...many(missing, absent),
];
const winners = (r: Rules, rows: ReturnType<typeof poll>) =>
	tally(r, resolution, rows).winners;

describe("exact approval shares", () => {
	it("passes two thirds at 66 of 99 and 67 of 100, not below", () => {
		const r = rules({ threshold: at(2, 3) });
		expect(winners(r, poll(66, 33))).toEqual(["Yes"]);
		expect(winners(r, poll(65, 34))).toEqual([]);
		expect(winners(r, poll(67, 33))).toEqual(["Yes"]);
		expect(winners(r, poll(66, 34))).toEqual([]);
		expect(meets(at(2, 3), 75, 113)).toBe(false);
		expect(meets(at(2, 3), 76, 113)).toBe(true);
	});
	it("needs more than half for a majority and exactly half for at least half", () => {
		const majority = rules();
		expect(winners(majority, poll(50, 50))).toEqual([]);
		expect(tally(majority, resolution, poll(50, 50)).tie).toEqual([]);
		expect(winners(majority, poll(51, 49))).toEqual(["Yes"]);
		expect(meets(at(1, 2), 50, 100)).toBe(true);
		expect(meets(at(1, 2), 49, 100)).toBe(false);
	});
	it("passes three quarters at the boundary", () => {
		const r = rules({ threshold: at(3, 4) });
		expect(winners(r, poll(75, 25))).toEqual(["Yes"]);
		expect(winners(r, poll(74, 26))).toEqual([]);
		expect(meets(at(3, 4), 75, 101)).toBe(false);
		expect(meets(at(3, 4), 76, 101)).toBe(true);
	});
	it("keeps the meaning of an earlier whole percentage", () => {
		for (const percent of [0, 1, 33, 50, 67, 100])
			for (const base of [3, 99, 100, 113])
				for (let votes = 0; votes <= base; votes++)
					expect(meets(at(percent, 100), votes, base)).toBe(
						votes * 100 >= base * percent,
					);
	});
	it("rejects shares that cannot be met or are not fractions", () => {
		for (const rule of [
			at(1, 0),
			at(5, 4),
			at(1, 1, "more than"),
			at(-1, 2),
			at(0.5, 1),
		])
			expect(fraction.safeParse(rule).success).toBe(false);
		expect(fraction.safeParse(at(1, 1)).success).toBe(true);
	});
	it("names common rules in words", () => {
		expect(describeThreshold(rules())).toBe(
			"Majority: more than 1/2 of ballots cast, abstentions excluded",
		);
		expect(describeThreshold(rules({ threshold: at(75, 100) }))).toBe(
			"Three quarters: at least 75/100 of ballots cast, abstentions excluded",
		);
		expect(describeThreshold(rules({ threshold: at(0, 100) }))).toBe(
			"No minimum share",
		);
	});
});
describe("counting", () => {
	it("applies the configured base to abstentions and absent entitlements", () => {
		const rows = poll(51, 29, 20, 20);
		expect(tally(rules(), resolution, rows)).toMatchObject({
			base: 80,
			abstentions: 20,
			winners: ["Yes"],
		});
		const participants = rules({ denominator: "participants" });
		expect(tally(participants, resolution, rows)).toMatchObject({
			base: 100,
			winners: ["Yes"],
		});
		expect(winners(participants, poll(50, 30, 20, 20))).toEqual([]);
		const eligible = rules({ denominator: "eligible" });
		expect(tally(eligible, resolution, rows)).toMatchObject({
			base: 120,
			winners: [],
		});
		expect(winners(eligible, poll(61, 19, 20, 20))).toEqual(["Yes"]);
	});
	it("selects nobody when every ballot abstains", () => {
		const r = rules({ threshold: at(0, 1) });
		expect(tally(r, resolution, poll(0, 0, 5))).toMatchObject({
			base: 0,
			winners: [],
			tie: [],
		});
	});
	it("ranks several seats and leaves only the tied boundary open", () => {
		const r = rules({ threshold: at(0, 1) });
		const q = election(["A", "B", "C", "D"], 2);
		const rows = [
			...many(5, ballot(0, 1)),
			...many(3, ballot(2)),
			...many(1, ballot(1)),
		];
		expect(tally(r, q, rows)).toMatchObject({ winners: ["B", "A"], tie: [] });
		const level = [...many(5, ballot(0)), ...many(3, ballot(1, 2))];
		expect(tally(r, q, level)).toMatchObject({
			winners: ["A"],
			tie: ["B", "C"],
		});
		expect(
			tally(r, election(["A", "B"], 1), [...many(2, ballot(0, 1))]),
		).toMatchObject({ winners: [], tie: ["A", "B"] });
	});
	it("yields no winner without quorum and counts presence as configured", () => {
		expect(tally(rules({ quorum: 11 }), resolution, poll(10, 0))).toMatchObject(
			{ quorum: false, winners: [] },
		);
		expect(tally(rules({ quorum: 10 }), resolution, poll(10, 0))).toMatchObject(
			{ quorum: true, winners: ["Yes"] },
		);
		const rows = [
			...poll(2, 0, 1),
			{ ...absent, present: true },
			{ ...ballot(0), contested: true },
		];
		const represented = (changes: Partial<Rules>) =>
			turnout(rules(changes), rows).represented;
		expect(represented({})).toBe(3);
		expect(represented({ abstentionCounts: false })).toBe(2);
		expect(represented({ presence: "checked in" })).toBe(1);
		expect(represented({ presence: "either" })).toBe(4);
	});
});
