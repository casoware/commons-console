// Several entries that together are one bank line: checks that were collected
// and deposited at once, a processor's payout for several payments, or bills
// that one withdrawal paid. It only looks. Somebody accepts what it finds.
import { total } from "#/features/billing/model";
import { dayDistance } from "#/features/payments/model";
import type { BookLine } from "#/features/reports/model";
import { checkOf, nearDays } from "./statements";

/**
 * How many days before the bank an entry of a set can be. A processor pays out
 * after two or three business days, and checks wait for the next trip to the
 * bank. With a weekend between, both are five days.
 */
export const setDays = 5;
// The search stays small: up to this many entries put together in every way,
// from up to this many nearest ones, until so many sets are found. Everything
// that was recorded on one day is tried as well, however many entries it is.
export const setSize = 4;
export const setPool = 60;
const mostFound = 200;
// As many register lines as one line can be accepted with among others.
const mostLines = 20;

/** An entry with what it did in this account, which can be a line per fund. */
export type Unit = {
	lines: BookLine[];
	cents: number;
	day: number;
	check?: string;
};
export type EntrySet = {
	units: Unit[];
	lineIds: string[];
	/** The furthest one from the bank's date. Never after it, so never positive. */
	days: number;
};
export type Found = {
	/** The likeliest first. */
	sets: EntrySet[];
	/** Only the first one can be meant. */
	exact: boolean;
	/** All of them name the number of the line's check. */
	numbered?: true;
};
type Wanted = { cents: number; occurredOn: string; check?: string };

const count = (day: string) => dayDistance("2000-01-01", day);
/** The entries of a register that no bank line explains. */
export function unitsOf(book: BookLine[]): Unit[] {
	const entries = new Map<string, BookLine[]>();
	for (const line of book)
		if (!line.matched && !line.reversed)
			entries.set(line.entryId, [...(entries.get(line.entryId) ?? []), line]);
	return [...entries.values()].map((lines) => ({
		lines,
		cents: total(lines.map((line) => line.amount)),
		day: count(lines[0].day),
		check: checkOf({ description: lines[0].reference }),
	}));
}
const toward = (line: Wanted, units: Unit[], from: number, to: number) => {
	const day = count(line.occurredOn);
	return units.filter(
		(unit) =>
			unit.cents > 0 === line.cents > 0 &&
			unit.cents !== 0 &&
			unit.day >= day + from &&
			unit.day <= day + to &&
			// Another check is another payment.
			!(line.check && unit.check && unit.check !== line.check),
	);
};
/** What is unmatched on the line's side near its date. */
export const nearby = (line: Wanted, units: Unit[]) =>
	toward(line, units, -setDays, nearDays);

/** Every way to put two to four of these together to an amount. */
function adding(units: Unit[], goal: number) {
	const sorted = units
		.map((unit) => ({ unit, cents: Math.abs(unit.cents) }))
		.filter(({ cents }) => cents < goal)
		.sort((a, b) => b.cents - a.cents);
	const at = new Map<number, number[]>();
	for (const [index, { cents }] of sorted.entries())
		at.set(cents, [...(at.get(cents) ?? []), index]);
	const least = sorted[sorted.length - 1]?.cents ?? 0;
	const found: Unit[][] = [];
	const picked: Unit[] = [];
	const walk = (from: number, left: number, size: number) => {
		for (let i = from; i < sorted.length; i++) {
			const { unit, cents } = sorted[i];
			// The rest is no larger than this one, and cannot reach the amount.
			if (cents * size < left || found.length >= mostFound) return;
			const rest = left - cents;
			if (rest < least * (size - 1)) continue;
			if (size > 2) {
				picked.push(unit);
				walk(i + 1, rest, size - 1);
				picked.pop();
			} else
				for (const index of at.get(rest) ?? [])
					if (index > i) found.push([...picked, unit, sorted[index].unit]);
		}
	};
	for (let size = 2; size <= setSize; size++) walk(0, goal, size);
	return found;
}

/**
 * The sets of entries that add up to a line. Those of the line's own day go
 * before all others, then the fewest entries, then the nearest days. One can be
 * meant alone when no other set adds up within the same days.
 */
export function addingUp(line: Wanted, units: Unit[]): Found {
	const goal = Math.abs(line.cents);
	const day = count(line.occurredOn);
	// A check leaves the bank on its own, never together with another payment.
	const isOne = (some: Unit[]) =>
		line.cents > 0 ||
		new Set(
			some
				.map(({ check }) => check)
				.filter((one) => !line.check || one !== line.check),
		).size < 2;
	const isWhole = (some: Unit[]) =>
		some.length > 1 &&
		isOne(some) &&
		total(some.map((unit) => unit.cents)) === line.cents &&
		some.flatMap((unit) => unit.lines).length <= mostLines;
	const setOf = (some: Unit[]): EntrySet => {
		const sorted = [...some].sort((a, b) => b.day - a.day);
		return {
			units: sorted,
			lineIds: sorted.flatMap((unit) => unit.lines.map((row) => row.id)),
			days: sorted[sorted.length - 1].day - day,
		};
	};
	// One check that paid several bills.
	const numbered = units.filter(
		(unit) =>
			line.check &&
			unit.check === line.check &&
			unit.cents > 0 === line.cents > 0,
	);
	if (isWhole(numbered))
		return { sets: [setOf(numbered)], exact: true, numbered: true };
	const near = toward(line, units, -setDays, 0);
	const days = Array.from({ length: setDays + 1 }, (_, back) =>
		near.filter((unit) => unit.day === day - back),
	);
	const search = (from: Unit[][]) => {
		// Whole days, the nearest first, so that nothing nearer is left out.
		const pool: Unit[] = [];
		let searched = 0;
		for (const some of from) {
			if (pool.length + some.length > setPool) break;
			pool.push(...some);
			searched += 1;
		}
		const found = adding(pool, goal);
		const sets = [
			...found.filter(isWhole),
			...from.filter((some) => some.length > setSize && isWhole(some)),
		].map(setOf);
		return { sets, all: found.length < mostFound, searched };
	};
	const today = search(days.slice(0, 1));
	if (today.sets.length)
		return {
			sets: ranked(today.sets, day),
			exact: today.sets.length === 1 && today.all && today.searched === 1,
		};
	const { sets, all, searched } = search(days);
	const [first, ...others] = ranked(sets, day);
	if (!first) return { sets: [], exact: false };
	return {
		sets: [first, ...others],
		exact:
			all &&
			-first.days < searched &&
			others.every(
				(one) => one.days < first.days && order(first, one, day) < 0,
			),
	};
}
const apart = ({ units }: EntrySet, day: number) =>
	units.reduce((sum, unit) => sum + day - unit.day, 0);
const order = (a: EntrySet, b: EntrySet, day: number) =>
	a.units.length - b.units.length || apart(a, day) - apart(b, day);
const ranked = (sets: EntrySet[], day: number) =>
	[...sets].sort((a, b) => order(a, b, day));
