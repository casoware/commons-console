// The periods somebody picks for a report. Dates are civil dates as text.
import { type FiscalEnd, fiscalYear, yearFrom } from "../accounting/fiscal";
import { plusDays } from "../payments/model";

export type Range = { from: string; to: string };
export type Choice = Range & { id: string; label: string };

const pad = (n: number) => String(n).padStart(2, "0");
const monthStart = (day: string, months = 0) => {
	const at = new Date(`${day.slice(0, 7)}-01T00:00:00Z`);
	at.setUTCMonth(at.getUTCMonth() + months);
	return `${at.getUTCFullYear()}-${pad(at.getUTCMonth() + 1)}-01`;
};
export const monthEnd = (day: string, months = 0) =>
	plusDays(monthStart(day, months + 1), -1);
/** The same day so many months earlier, or the last day of that month. */
const monthsBefore = (day: string, months: number) => {
	const end = monthEnd(day, -months);
	// The end of a month stays the end of a month.
	if (day === monthEnd(day)) return end;
	const same = `${end.slice(0, 8)}${day.slice(8)}`;
	return same < end ? same : end;
};
export const yearBefore = (day: string) => monthsBefore(day, 12);

/**
 * What a report offers, by name. `first` is the first day of the books: every
 * fiscal year since then is in the list.
 */
export function periodChoices(
	today: string,
	fiscal: FiscalEnd,
	first?: string,
): Choice[] {
	const now = fiscalYear(today, fiscal);
	// Three months at a time from the start of the fiscal year.
	const months =
		(Number(today.slice(0, 4)) - Number(now.startsOn.slice(0, 4))) * 12 +
		Number(today.slice(5, 7)) -
		Number(now.startsOn.slice(5, 7));
	const quarter = monthStart(now.startsOn, Math.floor(months / 3) * 3);
	const label = ({ from, to }: Range) =>
		from.slice(0, 4) === to.slice(0, 4)
			? to.slice(0, 4)
			: `${from.slice(0, 4)}–${to.slice(2, 4)}`;
	const years: Choice[] = [];
	for (let back = 2; back < 100; back++) {
		const year = fiscalYear(yearFrom(now.endsOn, -back, fiscal), fiscal);
		if (!first || year.endsOn < first) break;
		const range = { from: year.startsOn, to: year.endsOn };
		years.push({ id: `year-${label(range)}`, label: label(range), ...range });
	}
	const last = fiscalYear(plusDays(now.startsOn, -1), fiscal);
	return [
		{
			id: "ytd",
			label: "This year to date",
			from: now.startsOn,
			to: today,
		},
		{
			id: "last-year",
			label: "Last year",
			from: last.startsOn,
			to: last.endsOn,
		},
		...years,
		{
			id: "month",
			label: "This month",
			from: monthStart(today),
			to: today,
		},
		{
			id: "last-month",
			label: "Last month",
			from: monthStart(today, -1),
			to: monthEnd(today, -1),
		},
		{
			id: "quarter",
			label: "This quarter",
			from: quarter,
			to: today,
		},
		{
			id: "last-quarter",
			label: "Last quarter",
			from: monthStart(quarter, -3),
			to: plusDays(quarter, -1),
		},
	];
}

/** The period to compare with: the one just before, or the same a year ago. */
export function compared(range: Range, how: "prior" | "year"): Range {
	if (how === "year")
		return { from: yearBefore(range.from), to: yearBefore(range.to) };
	const to = plusDays(range.from, -1);
	// Whole months stay whole months.
	if (range.from.endsWith("-01")) {
		const span =
			(Number(range.to.slice(0, 4)) - Number(range.from.slice(0, 4))) * 12 +
			Number(range.to.slice(5, 7)) -
			Number(range.from.slice(5, 7)) +
			1;
		return {
			from: monthStart(range.from, -span),
			to: range.to === monthEnd(range.to) ? to : monthsBefore(range.to, span),
		};
	}
	const days = (Date.parse(range.to) - Date.parse(range.from)) / 86400000;
	return { from: plusDays(to, -days), to };
}

/** Every month of a period, or every year of a long one. */
export function stretches({ from, to }: Range) {
	const found: Range[] = [];
	for (let at = from; at <= to; ) {
		const end = monthEnd(at);
		found.push({ from: at, to: end < to ? end : to });
		at = plusDays(end, 1);
	}
	if (found.length <= 36) return found;
	const years = new Map<string, Range>();
	for (const one of found) {
		const year = one.from.slice(0, 4);
		years.set(year, { from: years.get(year)?.from ?? one.from, to: one.to });
	}
	return [...years.values()];
}
