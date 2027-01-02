import { expect, test } from "vitest";
import { postingGaps, type Uses } from "./posting";

test("an account is missing only where something would fail without it", () => {
	const gaps = (uses: Partial<Uses>, online = false, ...set: string[]) =>
		[
			...postingGaps(
				set.map((purpose) => ({ purpose: purpose as never, accountId: "a" })),
				{ billing: false, bills: false, transfers: false, ...uses },
				online,
			),
		].sort();
	expect(postingGaps([], undefined).size).toBe(0);
	expect(gaps({})).toEqual([]);
	expect(gaps({ bills: true })).toEqual(["payables"]);
	expect(gaps({ bills: true }, false, "payables")).toEqual([]);
	expect(gaps({ transfers: true })).toEqual(["balance"]);
	expect(gaps({ billing: true })).toEqual([
		"receivables",
		"unapplied",
		"undeposited",
	]);
	expect(gaps({ billing: true }, true, "receivables")).toEqual([
		"clearing",
		"processorFees",
		"unapplied",
		"undeposited",
	]);
});
