import { expect, test } from "vitest";
import { allocate, itemCents, type Policy, splitInstallments } from "./model";

const policy: Policy = {
	prefix: "I",
	title: "Bill",
	terms: "Terms",
	instructions: "Instructions",
	partial: false,
	order: "oldest",
};
test("fractional item quantities, negative credits and installments conserve cents", () => {
	const item = {
		kind: "other" as const,
		quantity: 1500,
		unitCents: 101,
		description: "Charge",
		accountId: "income",
	};
	expect(itemCents(item)).toBe(152);
	expect(itemCents({ ...item, kind: "credit" })).toBe(-152);
	const parts = splitInstallments(10001, "2024-01-01", [
		"2024-02-01",
		"2024-03-01",
		"2024-04-01",
	]);
	expect(parts.map((p) => p.cents)).toEqual([3334, 3334, 3333]);
});
test("allocations respect approved partial and ordering choices and preserve overpayment", () => {
	const rows = [
		{ invoiceId: "later", position: 0, dueOn: "2024-02-01", remaining: 50 },
		{ invoiceId: "first", position: 0, dueOn: "2024-01-01", remaining: 25 },
	];
	expect(() => allocate(40, rows, policy)).toThrow(/Partial/);
	const earlier = allocate(40, rows, { ...policy, partial: true });
	expect(earlier.applied.map((r) => r.cents)).toEqual([25, 15]);
	expect(
		allocate(40, rows, { ...policy, partial: true, order: "listed" }).applied[0]
			.invoiceId,
	).toBe("later");
	const result = allocate(100, rows, policy);
	expect(result.excess).toBe(25);
	expect(
		result.excess + result.applied.reduce((sum, r) => sum + r.cents, 0),
	).toBe(100);
	expect(allocate(10, [], policy).excess).toBe(10);
});
