import { expect, it } from "vitest";
import { allowed, actions as known, type Role } from "./permissions";
import { heldUntil, open, type Span } from "./spans";

const day = (n: number) => new Date(Date.UTC(2030, 0, n));
const span = (from: number, to?: number): Span => ({
	startsAt: day(from),
	endsAt: to ? day(to) : null,
});

it("grants only the time nobody granted before", () => {
	const now = day(1);
	expect(open([], span(1), now)).toEqual([span(1)]);
	expect(open([span(1)], span(5, 9), now)).toEqual([]);
	expect(open([span(1, 9)], span(1, 9), now)).toEqual([]);
	// Longer than what is held: the rest begins where that ends.
	expect(open([span(1, 9)], span(3, 20), now)).toEqual([span(9, 20)]);
	expect(open([span(1, 9)], span(3), now)).toEqual([span(9)]);
	// Around and between grants, in any order.
	expect(open([span(12, 14), span(4, 6)], span(2, 20), now)).toEqual([
		span(2, 4),
		span(6, 12),
		span(14, 20),
	]);
	expect(open([span(1, 5), span(5, 9), span(3, 7)], span(2, 9), now)).toEqual(
		[],
	);
	// A start in the past adds no grant for time that is over.
	expect(open([span(8)], span(2, 20), day(9))).toEqual([]);
});

it("says until when a right goes on", () => {
	expect(heldUntil([span(1, 5), span(5, 9)], day(2))).toEqual(day(9));
	expect(heldUntil([span(1, 5), span(6, 9)], day(2))).toEqual(day(5));
	expect(heldUntil([span(1, 5), span(4)], day(2))).toBeNull();
	expect(heldUntil([span(3, 5)], day(2))).toBeUndefined();
});

it("keeps administration out of every office", () => {
	for (const role of ["officer", "committee"] satisfies Role[])
		for (const action of known.filter(
			(a) => a === "access.manage" || a === "account.recover",
		))
			expect(allowed(role, action)).toBe(false);
});
