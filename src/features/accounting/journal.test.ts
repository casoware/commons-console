import { expect, test } from "vitest";
import {
	balanceError,
	formatAmount,
	nextOccurrence,
	parseAmount,
	roundCents,
} from "./journal";
import { fiscalYearEnd } from "./setup";

test("journal amounts stay exact through entry, rounding and display", () => {
	expect(parseAmount("0.10")).toBe(10);
	expect(parseAmount("90071992547409.91")).toBe(Number.MAX_SAFE_INTEGER);
	expect(formatAmount(Number.MAX_SAFE_INTEGER)).toBe("$90,071,992,547,409.91");
	for (const input of ["0", "-1", "1.001", "1e2", "90071992547409.92"])
		expect(parseAmount(input)).toBeNull();
	expect(roundCents(5n, 2n)).toBe(3);
	expect(roundCents(-5n, 2n)).toBe(-3);
	expect(roundCents(49n, 100n)).toBe(0);
});

test("fund imbalances cannot offset or disappear in floating-point totals", () => {
	const debit = {
		side: "debit",
		fundId: "one",
		cents: Number.MAX_SAFE_INTEGER,
	} as const;
	const credit = { ...debit, side: "credit" } as const;
	expect(balanceError([debit, credit])).toBeNull();
	expect(balanceError([debit, { ...credit, fundId: "two" }])).toBeTruthy();
	expect(
		balanceError([
			debit,
			debit,
			{ ...debit, cents: 1 },
			credit,
			credit,
			{ ...credit, cents: 2 },
		]),
	).toBeTruthy();
});

test("period boundaries and month-end recurrences use civil dates", () => {
	expect(fiscalYearEnd("2024-06-30", 6, 30)).toBe("2024-06-30");
	expect(fiscalYearEnd("2024-07-01", 6, 30)).toBe("2025-06-30");
	expect(nextOccurrence("2024-01-31", "2024-01-31", "monthly")).toBe(
		"2024-02-29",
	);
	expect(nextOccurrence("2024-01-31", "2024-02-29", "monthly")).toBe(
		"2024-03-31",
	);
});
