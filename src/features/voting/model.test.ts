import { describe, expect, it } from "vitest";
import {
	answerSheet,
	certified,
	consistent,
	describeThreshold,
	type Fraction,
	fraction,
	input,
	meets,
	type Question,
	question,
	type Rules,
	refusal,
	settled,
	shareKnown,
	tally,
	turnout,
	validSelection,
} from "./model";
import { certificateFigures, onlineResult, pilot } from "./pilot.fixture";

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

const cumulative = (names: string[], seats: number): Question => ({
	...election(names, seats),
	cumulative: true,
});
const open = at(0, 1);
describe("cumulative voting", () => {
	const q = cumulative(["A", "B", "C", "D"], 3);
	it("spreads the seats times the votes of an entitlement and no more", () => {
		expect(validSelection(q, [0, 0, 0])).toBe(true);
		expect(validSelection(q, [0, 1, 1])).toBe(true);
		expect(validSelection(q, [2])).toBe(true);
		expect(validSelection(q, [-1])).toBe(true);
		expect(validSelection(q, [0, 0, 0, 0])).toBe(false);
		expect(validSelection(q, [-1, 0])).toBe(false);
		expect(validSelection(q, [4])).toBe(false);
		expect(validSelection(q, [0, 0, 0, 1, 1, 1], 2)).toBe(true);
		expect(validSelection(q, [0, 0, 0, 1, 1, 1, 1], 2)).toBe(false);
		// Without the setting a nominee gets one mark from a ballot.
		expect(validSelection(election(["A", "B"], 1), [0, 0])).toBe(false);
	});
	it("counts the votes, fills the seats and leaves a tie open", () => {
		const r = rules({ threshold: open, tie: "chair" });
		expect(
			tally(r, q, [ballot(0, 0, 0), ballot(1, 1, 2), ballot(-1)]),
		).toMatchObject({
			totals: [
				{ name: "A", votes: 3 },
				{ name: "B", votes: 2 },
				{ name: "C", votes: 1 },
				{ name: "D", votes: 0 },
			],
			winners: ["A", "B", "C"],
			tie: [],
			abstentions: 1,
		});
		const level = tally(r, q, [
			ballot(0, 0, 0),
			ballot(1, 1, 2),
			ballot(2, 3, 3),
		]);
		expect(level).toMatchObject({ winners: ["A"], tie: ["B", "C", "D"] });
		const decision = { tied: ["D", "C", "B"], chosen: ["D", "B"] };
		expect(settled(level, [])).toMatchObject({
			selected: ["A"],
			undecided: ["B", "C", "D"],
		});
		expect(settled(level, [decision])).toMatchObject({
			selected: ["A", "D", "B"],
			undecided: [],
		});
		// A decision about another tie, or without a quorum, changes nothing.
		for (const [result, made] of [
			[level, { tied: ["B", "C"], chosen: ["B"] }],
			[{ ...level, quorum: false, winners: [] }, decision],
		] as [Parameters<typeof settled>[0], typeof decision][])
			expect(settled(result, [{ ...made }]).undecided).toHaveLength(3);
	});
	it("is off unless the contest sets it, and needs a chair for ties", () => {
		const mode = "recorded" as const;
		const chair = rules({ threshold: open, tie: "chair" });
		expect(consistent({ mode, question: q, rules: chair })).toBe(true);
		expect(
			consistent({ mode, question: q, rules: { ...chair, tie: "runoff" } }),
		).toBe(false);
		expect(
			consistent({
				mode,
				question: q,
				rules: { ...chair, threshold: at(1, 2) },
			}),
		).toBe(false);
		expect(question.safeParse({ ...q, kind: "choice", seats: 1 }).success).toBe(
			false,
		);
		expect(
			question.safeParse(election(["A", "B"], 1)).data?.cumulative,
		).toBeUndefined();
	});
	it("weighs the votes an entitlement carries", () => {
		const rows = [
			{ ...ballot(0), votes: 3 },
			{ ...ballot(1), votes: 1 },
			ballot(1),
		];
		expect(tally(rules(), resolution, rows)).toMatchObject({
			base: 5,
			voted: 3,
			winners: ["Yes"],
		});
	});
});
describe("a certificate counted outside", () => {
	const homes = (count: number, votes = 1) => Array<number>(count).fill(votes);
	const figures = {
		totals: [6, 3],
		issued: 12,
		returned: 11,
		spoiled: 1,
		abstained: 1,
	};
	it("accepts figures that add up and names what does not", () => {
		const refused = (changes: Partial<typeof figures>, votes = homes(12)) =>
			refusal(resolution, votes, { ...figures, ...changes });
		expect(refused({})).toBeNull();
		expect(refused({ totals: [6, 4] })).toContain(
			"10 votes is more than the 9",
		);
		expect(refused({ issued: 13 })).toContain("more than the 12 entitled");
		expect(refused({ returned: 13 })).toContain("more than the 12 issued");
		expect(refused({ spoiled: 11, totals: [0, 0] })).toContain("Spoiled");
		expect(refused({ totals: [6] })).toContain("every option");
		// Fewer votes than ballots is possible. Somebody left a question out.
		expect(refused({ totals: [0, 3] })).toBeNull();
	});
	it("limits one option to one mark from each ballot unless cumulative", () => {
		const votes = homes(3);
		const all = { issued: 3, returned: 3, spoiled: 0, abstained: 0 };
		const two = election(["A", "B", "C"], 2);
		expect(
			refusal({ ...two, limit: 2 }, votes, { ...all, totals: [4, 0, 0] }),
		).toContain("A has more votes");
		const spread = cumulative(["A", "B", "C"], 2);
		expect(refusal(spread, votes, { ...all, totals: [6, 0, 0] })).toBeNull();
		expect(refusal(spread, votes, { ...all, totals: [6, 1, 0] })).toContain(
			"7 votes",
		);
	});
	it("bounds unequal votes by the heaviest ballots that can be in the box", () => {
		const votes = [5, 1, 1];
		const some = { issued: 2, returned: 2, spoiled: 0, abstained: 0 };
		expect(refusal(resolution, votes, { ...some, totals: [6, 0] })).toBeNull();
		expect(refusal(resolution, votes, { ...some, totals: [6, 1] })).toContain(
			"7 votes",
		);
		expect(shareKnown(rules(), votes)).toBe(false);
		expect(shareKnown(rules({ denominator: "eligible" }), votes)).toBe(true);
		expect(shareKnown(rules({ threshold: open }), votes)).toBe(true);
		expect(shareKnown(rules(), homes(3, 2))).toBe(true);
	});
	it("takes the quorum from the register and the outcome from the totals", () => {
		const rows = Array.from({ length: 12 }, (_, i) => ({
			voted: i < 11,
			abstain: false,
			present: false,
			contested: false,
			votes: 1,
		}));
		expect(
			certified(rules({ quorum: 11 }), resolution, rows, figures),
		).toMatchObject({
			voted: 11,
			quorum: true,
			base: 9,
			abstentions: 1,
			winners: ["Yes"],
		});
		expect(
			certified(rules({ quorum: 12 }), resolution, rows, figures).winners,
		).toEqual([]);
		expect(
			certified(
				rules({ threshold: at(2, 3, "more than") }),
				resolution,
				rows,
				figures,
			).winners,
		).toEqual([]);
	});
	it("counts the invented pilot election the same way twice", () => {
		const sheet = answerSheet(pilot.question);
		expect(sheet.answers).toHaveLength(12);
		expect(sheet.answers[1]).toBe("Ann Alder, vote 2");
		expect(sheet.most).toBe(3);
		const first = certificateFigures();
		expect(certificateFigures()).toEqual(first);
		expect(onlineResult().reduce((a, b) => a + b, 0)).toBe(15);
		expect(first).toEqual({
			totals: [7, 8, 6, 3],
			issued: 12,
			returned: 10,
			spoiled: 1,
			abstained: 1,
		});
		expect(refusal(pilot.question, homes(12), first)).toBeNull();
	});
	it("has no place for a choice in any step about one home", () => {
		const id = "00000000-0000-4000-8000-000000000000";
		for (const step of [
			{ action: "issue", id, seatIds: [id], channel: "paper" },
			{ action: "return", id, issueIds: [id], receivedOn: "2030-01-01" },
			{
				action: "void issue",
				id,
				issueIds: [id],
				reason: "marked by mistake",
			},
		]) {
			expect(input.safeParse(step).success).toBe(true);
			for (const extra of [{ note: "x" }, { choices: [0] }, { choice: "Yes" }])
				expect(input.safeParse({ ...step, ...extra }).success).toBe(false);
		}
		expect(
			input.safeParse({
				action: "void issue",
				id,
				issueIds: [id],
				reason: "voted Yes",
			}).success,
		).toBe(false);
	});
});
