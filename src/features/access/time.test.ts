import { expect, it } from "vitest";
import { zonedFormat, zonedInstant } from "./time";

it("reads entered times as the association's wall clock across clock changes", () => {
	const zone = "America/New_York";
	expect(zonedInstant("2026-01-15T09:00", zone)).toBe(
		"2026-01-15T14:00:00.000Z",
	);
	expect(zonedInstant("2026-07-15T09:00", zone)).toBe(
		"2026-07-15T13:00:00.000Z",
	);
	expect(zonedInstant("2026-03-08T01:30", zone)).toBe(
		"2026-03-08T06:30:00.000Z",
	);
	expect(zonedInstant("2026-03-08T02:30", zone)).toBe(
		"2026-03-08T07:30:00.000Z",
	);
	expect(zonedInstant("2026-03-08T03:30", zone)).toBe(
		"2026-03-08T07:30:00.000Z",
	);
	expect(zonedFormat(zone).format(new Date("2026-01-15T14:00:00Z"))).toBe(
		"Jan 15, 2026, 9:00 AM EST",
	);
});
