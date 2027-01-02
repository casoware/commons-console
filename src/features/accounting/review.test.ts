import { expect, test } from "vitest";
import type { BookLine } from "#/features/reports/model";
import { kindOf, type Line, pairOf, reviewOf } from "./review";

const line = (
	id: string,
	occurredOn: string,
	cents: number,
	description: string,
	more: Partial<Line> = {},
) =>
	({
		id,
		bankId: "checking",
		occurredOn,
		cents,
		description,
		pending: false,
		candidateId: null,
		resolution: null,
		checkNumber: null,
		...more,
	}) as Line;
const entry = (
	id: string,
	day: string,
	amount: number,
	reference: string,
	more: Partial<BookLine> = {},
): BookLine => ({
	id,
	entryId: `of ${id}`,
	day,
	amount,
	reference,
	type: "manual",
	party: "",
	...more,
});
const review = (
	transactions: Line[],
	checking: BookLine[],
	savings: BookLine[] = [],
) =>
	reviewOf(
		{
			transactions,
			book: { checking, savings },
			matches: [],
			payouts: [],
			rules: [],
			banks: [],
		},
		"checking",
	).review;
const found = (rows: ReturnType<typeof review>) =>
	Object.fromEntries(
		rows.map((row) => [
			row.line.id,
			[kindOf(row.suggestion), pairOf(row)?.lineIds[0]],
		]),
	);

test("one entry has to lead, and no other can have the amount on its day", () => {
	expect(
		found(
			review(
				[
					line("day", "2025-03-10", 5000, "DEPOSIT"),
					line("name", "2025-04-10", 6000, "ACH CREDIT HARPER"),
					line("number", "2025-05-10", -7000, "CHECK 1042"),
					line("same day", "2025-06-10", 8000, "DEPOSIT HARPER"),
					line("far", "2025-08-30", 9000, "DEPOSIT"),
				],
				[
					entry("day before", "2025-03-09", 5000, "Deposit 1"),
					entry("that day", "2025-03-10", 5000, "Deposit 2"),
					entry("nearer", "2025-04-09", 6000, "Reed, 4 Oak Row"),
					entry("named", "2025-04-06", 6000, "Harper, 12 Oak Row"),
					entry("other check", "2025-05-10", -7000, "Check 1043"),
					entry("the check", "2025-04-20", -7000, "Check 1042"),
					entry("one", "2025-06-10", 8000, "Harper, 12 Oak Row"),
					entry("two", "2025-06-10", 8000, "Reed, 4 Oak Row"),
					entry("months ago", "2025-07-01", 9000, "Deposit 3"),
				],
			),
		),
	).toEqual({
		day: ["clear", "that day"],
		name: ["clear", "named"],
		number: ["clear", "the check"],
		"same day": ["one", undefined],
		far: ["one", undefined],
	});
});

test("as many lines as entries of one amount on a day go together, each once", () => {
	const lines = [
		line("a", "2025-02-06", 30000, "DEPOSIT"),
		line("b", "2025-02-06", 30000, "DEPOSIT REED"),
		line("c", "2025-02-06", 30000, "DEPOSIT"),
	];
	const entries = ["Harper", "Nair", "Reed"].map((name) =>
		entry(name, "2025-02-06", 30000, `Dues ${name}`),
	);
	const rows = review(lines, entries);
	expect(found(rows)).toEqual({
		a: ["group", "Harper"],
		// The one that says a name goes with it.
		b: ["group", "Reed"],
		c: ["group", "Nair"],
	});
	for (const { suggestion } of rows) {
		if (suggestion.kind !== "group") throw new Error(suggestion.kind);
		expect(suggestion.items).toHaveLength(3);
		expect(new Set(suggestion.items.map((row) => row.transactionId)).size).toBe(
			3,
		);
		expect(new Set(suggestion.items.flatMap((row) => row.lineIds)).size).toBe(
			3,
		);
	}
	// One line or entry more, and nobody can say which one is left.
	for (const rows of [
		review([...lines, line("d", "2025-02-06", 30000, "DEPOSIT")], entries),
		review(lines, [...entries, entry("Pell", "2025-02-06", 30000, "Dues")]),
	])
		expect(rows.some((row) => pairOf(row))).toBe(false);
});

test("money between two accounts of our own is offered as a transfer", () => {
	const out = (description: string) =>
		line("out", "2025-05-04", -90000, description);
	const into = (on: string, id = "in") =>
		line(id, on, 90000, "DEPOSIT", { bankId: "savings" });
	const suggestion = (lines: Line[], ...books: BookLine[][]) =>
		review(lines, books[0] ?? [], books[1])[0].suggestion;
	expect(suggestion([out("WITHDRAWAL"), into("2025-05-06")])).toMatchObject({
		kind: "transfer",
		pair: { id: "in" },
		recorded: false,
	});
	// The bank's wording lets the days be further apart.
	expect(suggestion([out("WITHDRAWAL"), into("2025-05-11")]).kind).toBe("none");
	expect(
		suggestion([out("ONLINE TRANSFER TO 8765"), into("2025-05-11")]).kind,
	).toBe("transfer");
	expect(
		suggestion([
			out("ONLINE TRANSFER"),
			into("2025-05-05"),
			into("2025-05-03", "other"),
		]).kind,
	).toBe("none");
	// A bill of that amount is not what the bank calls a transfer, and it is the
	// reason not to offer to record one in passing.
	const bill = entry("bill", "2025-05-04", -90000, "Paving");
	expect(
		suggestion([out("ONLINE TRANSFER"), into("2025-05-05")], [bill]),
	).toMatchObject({ kind: "transfer", recorded: true });
	// One that is in the books already is.
	const held = entry("held", "2025-05-03", -90000, "Reserve contribution", {
		between: ["checking", "savings"],
	});
	expect(
		suggestion([out("ONLINE TRANSFER"), into("2025-05-05")], [bill, held]),
	).toMatchObject({
		kind: "match",
		exact: true,
		candidate: { lines: [{ id: "held" }] },
	});
});

test("whatever the lines and entries are, no two suggestions use the same one", () => {
	let seed = 7;
	const pick = (n: number) => {
		seed = (seed * 48271) % 2147483647;
		return seed % n;
	};
	const day = () => `2025-03-${String(1 + pick(12)).padStart(2, "0")}`;
	const names = ["", " HARPER", " REED", " CHECK 101", " CHECK 102"];
	for (let round = 0; round < 60; round++) {
		const lines = Array.from({ length: 14 }, (_, index) =>
			line(
				`line ${index}`,
				day(),
				100 * (1 + pick(2)),
				`D${names[pick(names.length)]}`,
			),
		);
		const entries = Array.from({ length: 14 }, (_, index) =>
			entry(
				`entry ${index}`,
				day(),
				100 * (1 + pick(2)),
				`D${names[pick(names.length)]}`,
			),
		);
		const pairs = review(lines, entries).flatMap((row) => pairOf(row) ?? []);
		const used = pairs.flatMap((row) => row.lineIds);
		expect(new Set(used).size).toBe(used.length);
		for (const row of pairs)
			expect(
				row.lineIds.reduce(
					(sum, id) =>
						sum + (entries.find((one) => one.id === id)?.amount ?? 0),
					0,
				),
			).toBe(lines.find((one) => one.id === row.transactionId)?.cents);
	}
});
