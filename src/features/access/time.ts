// A date and time without an offset, read as a wall clock in the given zone.
export function zonedInstant(local: string, zone: string) {
	const wall = Date.parse(`${local}Z`);
	const shown = (at: number) =>
		Date.parse(
			`${new Date(at).toLocaleString("sv-SE", { timeZone: zone }).replace(" ", "T")}Z`,
		);
	const first = wall - (shown(wall) - wall);
	const second = first - (shown(first) - wall);
	// A time skipped by the spring change moves forward with the clock.
	return new Date(shown(second) === wall ? second : first).toISOString();
}
export const zonedFormat = (zone: string) =>
	new Intl.DateTimeFormat("en-US", {
		timeZone: zone,
		year: "numeric",
		month: "short",
		day: "numeric",
		hour: "numeric",
		minute: "2-digit",
		timeZoneName: "short",
	});
