// Civil days of a calendar, as text such as `2027-01-20`.
export const at = (day: string) => new Date(`${day}T00:00:00Z`);
const shift = (day: string, days: number) =>
	new Date(at(day).getTime() + days * 86400000).toISOString().slice(0, 10);
/** Another month as `2027-01`. */
export function monthFrom(month: string, step: number) {
	const day = at(`${month}-01`);
	day.setUTCMonth(day.getUTCMonth() + step);
	return day.toISOString().slice(0, 7);
}
/** The weeks that show a month, from Sunday to Saturday. */
export function weeksOf(month: string) {
	const first = `${month}-01`;
	const weeks: string[][] = [];
	for (
		let day = shift(first, -at(first).getUTCDay());
		day.slice(0, 7) <= month;
		day = shift(day, 7)
	)
		weeks.push(Array.from({ length: 7 }, (_, n) => shift(day, n)));
	return weeks;
}
