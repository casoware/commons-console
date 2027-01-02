import { expect, it } from "vitest";
import { cycleAfter, cycleDue, cycleSettings, noCycle } from "./cycle";

it("finds the cycle days of short months, and only the last one missed", () => {
	expect(cycleAfter(31, "2025-01-31", [])).toBe("2025-02-28");
	expect(cycleAfter(31, "2025-02-28", [])).toBe("2025-03-31");
	expect(cycleAfter(15, "2025-12-15", [])).toBe("2026-01-15");
	expect(cycleAfter("due", "2025-01-10", ["2025-04-01", "2025-02-01"])).toBe(
		"2025-02-01",
	);
	expect(cycleAfter(null, "2025-01-10", ["2025-04-01"])).toBeNull();
	// Saved on the 15th: the first one is a month later.
	expect(cycleDue(15, "2025-01-15", "2025-02-14", [])).toBeNull();
	expect(cycleDue(15, "2025-01-15", "2025-02-15", [])).toBe("2025-02-15");
	expect(cycleDue(15, "2025-01-15", "2025-04-20", [])).toBe("2025-04-15");
});
it("accepts no settings at all, and no day without who gets a statement", () => {
	expect(cycleSettings.safeParse(noCycle).success).toBe(true);
	expect(cycleSettings.safeParse({ ...noCycle, on: 15 }).success).toBe(false);
});
