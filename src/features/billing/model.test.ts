import { expect, test } from "vitest";
import {
	allocate,
	besides,
	itemCents,
	nextDebit,
	type Part,
	type Policy,
	splitInstallments,
} from "./model";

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
const part = (
	invoiceId: string,
	position: number,
	dueOn: string,
	remaining: number,
	late = false,
): Part => ({ invoiceId, position, dueOn, remaining, late });
test("allocations respect approved partial and ordering choices and preserve overpayment", () => {
	const rows = [
		part("later", 0, "2024-02-01", 50),
		part("first", 0, "2024-01-01", 25),
	];
	const day = "2024-01-15";
	expect(() => allocate(40, rows, policy, day)).toThrow(/Partial/);
	const earlier = allocate(40, rows, { ...policy, partial: true }, day);
	expect(earlier.applied.map((r) => r.cents)).toEqual([25, 15]);
	expect(
		allocate(40, rows, { ...policy, partial: true, order: "listed" }, day)
			.applied[0].invoiceId,
	).toBe("later");
	const result = allocate(100, rows, policy, day);
	expect(result.excess).toBe(25);
	expect(
		result.excess + result.applied.reduce((sum, r) => sum + r.cents, 0),
	).toBe(100);
	expect(allocate(10, [], policy, day).excess).toBe(10);
});

// Money: the order decides what stays open, and what is charged for it again.
test("a payment covers late charges where the association puts them", () => {
	const bill = [
		part("a", 0, "2024-01-01", 100),
		part("a", 2, "2024-01-15", 10, true),
		part("a", 1, "2024-02-01", 100),
		part("a", 3, "2024-03-15", 10, true),
	];
	const covered = (late: Policy["late"], day: string, order = policy.order) =>
		allocate(205, bill, { partial: true, order, late }, day).applied.map(
			(row) => [row.position, row.cents],
		);
	const byDate = [
		[0, 100],
		[2, 10],
		[1, 95],
	];
	expect(covered(undefined, "2024-04-01")).toEqual(byDate);
	expect(covered("dated", "2024-04-01")).toEqual(byDate);
	expect(covered("dated", "2024-04-01", "listed")).toEqual(byDate);
	expect(covered("first", "2024-04-01")).toEqual([
		[2, 10],
		[3, 10],
		[0, 100],
		[1, 85],
	]);
	expect(covered("last", "2024-04-01")).toEqual([
		[0, 100],
		[1, 100],
		[2, 5],
	]);
	// An installment that is not due yet waits for what is.
	expect(covered("last", "2024-01-20")).toEqual(byDate);
	// Money from before a late charge pays everything else first.
	expect(covered("first", "2024-01-10")).toEqual([
		[0, 100],
		[1, 100],
		[2, 5],
	]);
	const beside = besides(bill, 105, { order: "oldest" }, "2024-04-01");
	expect(beside.map((row) => row.remaining)).toEqual([0, 5, 100, 10]);
	// Automatic payment takes what is due by then, and never a later part.
	expect(nextDebit(beside, "2024-01-20")).toMatchObject({
		position: 1,
		dueOn: "2024-02-01",
		cents: 105,
	});
	expect(nextDebit([bill[1]], "2024-01-20")).toBeNull();
});
