// The fiscal year of an association. A year is named for its last day. Dates are
// civil dates as text, compared without a time zone.
import { plusDays } from "#/features/payments/model";

/** The last day of a fiscal year, as the association keeps it. */
export type FiscalEnd = { month: number; day: number };

const two = (n: number) => String(n).padStart(2, "0");
const lastDay = (year: number, month: number) =>
	new Date(Date.UTC(year, month, 0)).getUTCDate();
const endIn = (year: number, { month, day }: FiscalEnd) =>
	// The last of February is the 28th or the 29th.
	`${String(year).padStart(4, "0")}-${two(month)}-${two(day === lastDay(2001, month) ? lastDay(year, month) : day)}`;

/** The end of the fiscal year that holds the date. */
export function fiscalYearEnd(date: string, fiscal: FiscalEnd) {
	const year = Number(date.slice(0, 4));
	const end = endIn(year, fiscal);
	return date <= end ? end : endIn(year + 1, fiscal);
}
/** The end of the fiscal year so many years before or after this one. */
export const yearFrom = (yearEnd: string, years: number, fiscal: FiscalEnd) =>
	endIn(Number(yearEnd.slice(0, 4)) + years, fiscal);
/** The first and the last day of the fiscal year that holds the date. */
export function fiscalYear(date: string, fiscal: FiscalEnd) {
	const endsOn = fiscalYearEnd(date, fiscal);
	return { startsOn: plusDays(yearFrom(endsOn, -1, fiscal), 1), endsOn };
}
/** The month a fiscal year starts with, if it starts with one. */
export const startMonth = ({ month, day }: FiscalEnd) =>
	day === lastDay(2001, month) ? (month % 12) + 1 : undefined;
export const endBefore = (start: number): FiscalEnd => {
	const month = ((start + 10) % 12) + 1;
	return { month, day: lastDay(2001, month) };
};

export type Range = { startsOn: string; endsOn: string };
/** The first day from this one on that no closed range holds, up to `last`. */
export function firstOpenDay(
	day: string,
	closed: readonly Range[],
	last: string,
) {
	let open = day;
	for (const range of [...closed].sort((a, b) =>
		a.startsOn.localeCompare(b.startsOn),
	))
		if (range.startsOn <= open && range.endsOn >= open)
			open = plusDays(range.endsOn, 1);
	return open <= last ? open : undefined;
}
/**
 * The days a new year covers, so that it holds the date and touches none of the
 * ranges that exist. Nothing when one of them holds the date already.
 */
export function missingYear(
	date: string,
	fiscal: FiscalEnd,
	existing: readonly Range[],
) {
	if (existing.some((r) => r.startsOn <= date && r.endsOn >= date)) return;
	let { startsOn, endsOn } = fiscalYear(date, fiscal);
	const yearEnd = endsOn;
	for (const range of existing) {
		if (range.endsOn < date && range.endsOn >= startsOn)
			startsOn = plusDays(range.endsOn, 1);
		if (range.startsOn > date && range.startsOn <= endsOn)
			endsOn = plusDays(range.startsOn, -1);
	}
	return { startsOn, endsOn, yearEnd };
}
