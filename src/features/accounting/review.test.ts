import { expect, test } from "vitest";
import type { BookLine } from "#/features/reports/model";
import { setDays, setPool } from "./entry-sets";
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
	more: Partial<Parameters<typeof reviewOf>[0]> = {},
) =>
	reviewOf(
		{
			transactions,
			book: { checking, savings },
			matches: [],
			payouts: [],
			rules: [],
			banks: [],
			...more,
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
	let sets = 0;
	for (let round = 0; round < 60; round++) {
		const lines = Array.from({ length: 14 }, (_, index) =>
			line(
				`line ${index}`,
				day(),
				100 * (1 + pick(6)),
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
		const rows = review(lines, entries);
		const pairs = rows.flatMap((row) => pairOf(row) ?? []);
		const used = pairs.flatMap((row) => row.lineIds);
		sets += pairs.filter((row) => row.lineIds.length > 1).length;
		// A set that is only offered leaves the clear matches of others alone.
		for (const { suggestion } of rows)
			if (suggestion.kind === "set" && !suggestion.exact)
				for (const { lineIds } of suggestion.sets)
					expect(lineIds.some((id) => used.includes(id))).toBe(false);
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
	expect(sets).toBeGreaterThan(10);
});

test("a deposit of several payments goes with the entries that add up to it", () => {
	const rows = review(
		[
			line("today", "2025-03-10", 65000, "DEPOSIT"),
			line("payout", "2025-04-09", 90000, "QUICKPAY PAYOUT"),
			line("bills", "2025-05-12", -41250, "ONLINE BILLPAY"),
			line("dues", "2025-06-30", 180000, "DEPOSIT"),
			line("single", "2025-06-30", 12345, "DEPOSIT"),
		],
		[
			entry("a", "2025-03-10", 30000, "Harper"),
			entry("b", "2025-03-10", 35000, "Reed"),
			// Adds up as well, but not on the day.
			entry("c", "2025-03-08", 25000, "Nair"),
			entry("d", "2025-03-07", 40000, "Pell"),
			entry("e", "2025-04-04", 29900, "Cole"),
			entry("f", "2025-04-05", 30100, "Marsh"),
			entry("g", "2025-04-07", 30000, "Vance"),
			// Too early, and too late.
			entry("h", "2025-04-03", 60000, "Boone"),
			entry("i", "2025-04-10", 60000, "Teague"),
			entry("j", "2025-05-12", -30000, "Greenline"),
			entry("k", "2025-05-12", -11250, "Lakeside Electric"),
			// Money in does not explain money out.
			entry("l", "2025-05-12", 11250, "Ferris"),
			// More than a search puts together, but all of one day.
			...Array.from({ length: 6 }, (_, index) =>
				entry(`due ${index}`, "2025-06-28", 30000, `Dues ${index}`),
			),
			entry("its own", "2025-06-30", 12345, "Okafor"),
		],
	);
	expect(
		rows.map(({ line, suggestion }) => [
			line.id,
			kindOf(suggestion),
			suggestion.kind === "set" && suggestion.sets[0].lineIds,
		]),
	).toEqual([
		["today", "clear", ["b", "a"]],
		["payout", "clear", ["g", "f", "e"]],
		["bills", "clear", ["j", "k"]],
		["dues", "clear", [0, 1, 2, 3, 4, 5].map((index) => `due ${index}`)],
		["single", "clear", false],
	]);
});

test("a set is a choice when another one, or another line, could be meant", () => {
	const deposit = line("deposit", "2025-03-10", 60000, "DEPOSIT");
	const dues = ["Harper", "Reed", "Nair"].map((name) =>
		entry(name, "2025-03-10", 30000, name),
	);
	const only = (...given: Parameters<typeof review>) => {
		const [{ suggestion }] = review(...given);
		if (suggestion.kind !== "set") throw new Error(suggestion.kind);
		return suggestion;
	};
	const several = only([deposit], dues);
	expect(several.exact).toBe(false);
	expect(several.sets).toHaveLength(3);
	expect(pairOf(review([deposit], dues)[0])).toBeUndefined();
	// Fewer entries lead, but more of them within the same days add up too.
	const apart = [
		entry("x", "2025-03-09", 20000, "x"),
		entry("y", "2025-03-09", 40000, "y"),
		entry("z", "2025-03-09", 15000, "z"),
		entry("v", "2025-03-09", 25000, "v"),
	];
	const ranked = only([deposit], apart);
	expect(ranked.sets.map(({ lineIds }) => lineIds)).toEqual([
		["y", "x"],
		["v", "x", "z"],
	]);
	expect(ranked.exact).toBe(false);
	expect(
		only(
			[deposit],
			apart.map((one) =>
				one.id === "z" ? { ...one, day: "2025-03-06" } : one,
			),
		).exact,
	).toBe(true);
	// Two deposits want the same entries, and a third line one of them alone.
	const two = dues.slice(0, 2);
	expect(only([deposit], two).exact).toBe(true);
	for (const other of [
		line("same", "2025-03-11", 60000, "DEPOSIT"),
		line("one", "2025-03-12", 30000, "DEPOSIT"),
	])
		expect(only([deposit, other], two).exact).toBe(false);
	// The clear match of another line is not part of any set.
	expect(
		review(
			[deposit, line("one", "2025-03-10", 20000, "DEPOSIT")],
			apart.slice(0, 2),
		).map(({ suggestion }) => kindOf(suggestion)),
	).toEqual(["near", "clear"]);
});

test("for a check the number decides, and without it only a day close by", () => {
	const check = (id: string, number?: string) =>
		line(id, "2025-03-14", -52000, number ? "CHECK" : "CHECK PAID", {
			checkNumber: number ?? null,
		});
	const books = (day: string, reference: string) => [
		entry("it", day, -52000, reference),
	];
	const kind = (one: Line, book: BookLine[]) =>
		found(review([one], book))[one.id];
	expect(kind(check("a", "1042"), books("2025-03-07", "Check 1042"))).toEqual([
		"clear",
		"it",
	]);
	for (const [one, reference] of [
		[check("b", "1042"), "Greenline"],
		[check("c"), "Check 1042"],
		[check("d"), "Greenline"],
		// The name does not make up for the number.
		[line("e", "2025-03-14", -52000, "CHECK GREENLINE"), "Greenline"],
		[line("f", "2025-03-14", -52000, "WITHDRAWAL"), "Check 1042"],
	] as const)
		expect([one.id, ...kind(one, books("2025-03-07", reference))]).toEqual([
			one.id,
			"one",
			undefined,
		]);
	expect(kind(check("g", "1042"), books("2025-03-12", "Greenline"))[0]).toBe(
		"clear",
	);
	// A card payment is no check.
	expect(
		kind(
			line("h", "2025-03-14", -52000, "CHECK CARD GREENLINE"),
			books("2025-03-07", "Greenline"),
		)[0],
	).toBe("clear");
	// One check can pay several bills, and two checks are never one line.
	const parts = (...references: string[]) => [
		entry("one", "2025-02-20", -20000, references[0]),
		entry("two", "2025-02-20", -32000, references[1]),
	];
	expect(
		pairOf(review([check("i", "1042")], parts("Check 1042", "Check 1042"))[0])
			?.lineIds,
	).toEqual(["one", "two"]);
	expect(
		review(
			[line("j", "2025-02-20", -52000, "WITHDRAWAL")],
			parts("Check 1042", "Check 1043"),
		)[0].suggestion.kind,
	).toBe("near");
});

test("entries that nobody has matched come before recording one more", () => {
	const deposit = line("deposit", "2025-03-10", 60000, "DEPOSIT 7741");
	const rule = {
		id: "rule",
		bankId: null,
		wording: "deposit",
		direction: "in" as const,
		accountId: "income",
		fundId: "operating",
	};
	const near = [
		entry("a", "2025-03-05", 25000, "Harper"),
		entry("b", "2025-03-13", 30000, "Reed"),
	];
	const away = [
		entry("c", "2025-03-04", 25000, "Nair"),
		entry("d", "2025-03-14", 30000, "Pell"),
		entry("e", "2025-03-10", -60000, "Paving"),
	];
	const only = (book: BookLine[], rules = [rule], one = deposit) =>
		review([one], book, [], { rules })[0];
	expect(only([...near, ...away], [])).toMatchObject({
		near: { count: 2, cents: 55000 },
		suggestion: { kind: "near", near: { count: 2, cents: 55000 } },
	});
	expect(only(near).suggestion).toMatchObject({
		kind: "near",
		idea: { kind: "record", because: "rule", accountId: "income" },
	});
	expect(only(away).suggestion).toMatchObject({ kind: "record" });
	expect(only(away, []).suggestion).toEqual({ kind: "none" });
	// The bank says itself that this is no payment of an owner.
	const interest = line("interest", "2025-03-10", 42, "INTEREST PAID");
	expect(only(near, [], interest).suggestion).toMatchObject({
		kind: "record",
		as: "interest",
	});
});

test("the search for sets stays quick with hundreds of open entries", () => {
	let seed = 5;
	const pick = (n: number) => {
		seed = (seed * 48271) % 2147483647;
		return seed % n;
	};
	const day = (n: number) => `2025-03-${String(1 + (n % 28)).padStart(2, "0")}`;
	// As many entries within the days of a line as a search takes at most.
	const entries = Array.from({ length: 500 }, (_, index) =>
		entry(
			`entry ${index}`,
			day(Math.floor(index / (setPool / (setDays + 1)))),
			20000 + pick(30000),
			`Dues ${index}`,
		),
	);
	const lines = Array.from({ length: 100 }, (_, index) =>
		line(`line ${index}`, day(index), 60000 + pick(90000), "DEPOSIT"),
	);
	review(lines.slice(0, 5), entries);
	const start = performance.now();
	const rows = review(lines, entries);
	const time = performance.now() - start;
	expect(rows.some(({ suggestion }) => suggestion.kind === "set")).toBe(true);
	expect(time).toBeLessThan(300);
	if (process.env.TIMED) console.log(time);
});
