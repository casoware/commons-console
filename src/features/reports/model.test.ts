import { expect, test } from "vitest";
import {
	type BookLine,
	calculate,
	isBalanced,
	type Reconciliation,
	suggest,
} from "./model";

const bank = [
	{ id: "deposit", day: "2024-02-01", description: "Receipt 100", amount: 300 },
];
const line = (id: string, amount: number): BookLine => ({
	id,
	day: "2024-02-01",
	reference: "Receipt 100",
	type: "deposit",
	party: "",
	entryId: "deposit",
	amount,
});
const book = [
	line("a", 100),
	line("b", 200),
	{ ...line("c", -50), entryId: "withdrawal" },
];
const statement: Reconciliation = {
	bankId: "bank",
	importId: "source",
	startsOn: "2024-02-01",
	endsOn: "2024-02-29",
	opening: 50,
	closing: 350,
	matches: [{ transactionId: "deposit", lineIds: ["a", "b"] }],
};
test("the check, the day and the name order entries of the same amount before the distance does", () => {
	const entry = (id: string, day: string, reference: string) => ({
		...line(id, 300),
		entryId: id,
		day,
		reference,
	});
	const offers = suggest(
		{
			id: "bank",
			day: "2024-02-10",
			description: "CHECK DEPOSIT HARPER FEBRUARY",
			check: "1044",
			amount: 300,
		},
		[
			entry("far", "2024-02-14", "Receipt 98"),
			entry("other check", "2024-02-10", "Check 1050"),
			// Words that only say what it is, or when, are no name.
			entry("near", "2024-02-09", "February deposit"),
			entry("named", "2024-02-04", "Harper, 12 Oak Row"),
			entry("same day", "2024-02-10", "Receipt 99"),
			entry("check", "2024-01-20", "Check 1044"),
		],
	);
	expect(offers.map((offer) => offer.lines[0].id)).toEqual([
		"check",
		"same day",
		"named",
		"near",
		"far",
		"other check",
	]);
});
test("combined deposits preserve outstanding checks and require exact opening and closing balances", () => {
	const suggested = suggest(bank[0], book);
	expect(suggested[0].reasons).toContain("Split");
	const result = calculate(statement, bank, book, 50, 50);
	expect(result?.checks.map((r) => r.id)).toEqual(["c"]);
	expect(result?.bookBalance).toBe(300);
	expect(result && isBalanced(result)).toBe(true);
	expect(
		calculate({ ...statement, closing: 349 }, bank, book, 50, 50)?.bookVariance,
	).toBe(-1);
	expect(calculate(statement, bank, book, 49, 50)?.openingVariance).toBe(1);
	expect(
		calculate(
			{ ...statement, matches: [...statement.matches, ...statement.matches] },
			bank,
			book,
			50,
			50,
		),
	).toBeNull();
	expect(
		calculate(
			statement,
			[{ ...bank[0], payoutEntry: "different" }],
			book,
			50,
			50,
		),
	).toBeNull();
	expect(book.every((b) => !b.matched)).toBe(true);
});
