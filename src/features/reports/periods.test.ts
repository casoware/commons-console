import { expect, test } from "vitest";
import { compared, periodChoices } from "./periods";
import { readClosing, readDay } from "./statement-text";

test("offers every fiscal year of the books and compares like with like", () => {
	const calendar = { month: 12, day: 31 };
	const choices = periodChoices("2027-05-20", calendar, "2024-07-01");
	const range = (id: string) => {
		const found = choices.find((one) => one.id === id);
		return [found?.from, found?.to];
	};
	expect(range("ytd")).toEqual(["2027-01-01", "2027-05-20"]);
	expect(range("last-year")).toEqual(["2026-01-01", "2026-12-31"]);
	expect(
		choices.filter((one) => one.id.startsWith("year-")).map((one) => one.label),
	).toEqual(["2025", "2024"]);
	expect(range("last-month")).toEqual(["2027-04-01", "2027-04-30"]);
	expect(range("quarter")).toEqual(["2027-04-01", "2027-05-20"]);
	expect(range("last-quarter")).toEqual(["2027-01-01", "2027-03-31"]);
	// The quarters follow a fiscal year that starts in July.
	const july = periodChoices("2027-02-10", { month: 6, day: 30 });
	expect(july.find((one) => one.id === "ytd")?.from).toBe("2026-07-01");
	expect(july.find((one) => one.id === "quarter")?.from).toBe("2027-01-01");

	expect(compared({ from: "2027-02-01", to: "2027-02-28" }, "prior")).toEqual({
		from: "2027-01-01",
		to: "2027-01-31",
	});
	expect(compared({ from: "2028-02-01", to: "2028-02-29" }, "year")).toEqual({
		from: "2027-02-01",
		to: "2027-02-28",
	});
	expect(compared({ from: "2027-01-01", to: "2027-05-20" }, "prior")).toEqual({
		from: "2026-08-01",
		to: "2026-12-20",
	});
});

test("finds the closing date and balance in the text of a statement", () => {
	expect(
		readClosing(
			"Statement period 03/01/26 through 03/31/26 Beginning balance $1,000.00 Deposits 250.00 Ending balance $1,250.00 Page 1 of 3",
		),
	).toEqual({ day: "2026-03-31", cents: 125000 });
	expect(
		readClosing(
			"Beginning Balance on March 1, 2026 $12.00 Ending Balance on March 31, 2026 $12,345.67",
		),
	).toEqual({ day: "2026-03-31", cents: 1234567 });
	expect(
		readClosing("Statement Ending 03/31/2026 New balance (45.10)"),
	).toEqual({ day: "2026-03-31", cents: -4510 });
	expect(readClosing("Dear member, thank you.")).toEqual({
		day: undefined,
		cents: undefined,
	});
	expect(readDay("02/30/2026")).toBeUndefined();
});
