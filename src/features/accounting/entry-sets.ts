// Several entries that together are one bank line: checks that were collected
// and deposited at once, a processor's payout for several payments, less the fee
// that it kept, or bills that one withdrawal paid. It only looks, and says how
// sure it is.
import { total } from "#/features/billing/model";
import { dayDistance } from "#/features/payments/model";
import type { BookLine } from "#/features/reports/model";
import { checkDays, checkOf, nearDays } from "./statements";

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
// Chance puts some amount together from many entries. With up to this many ways
// to try, a set that adds up is no coincidence.
const fewWays = 1000;
// What a processor kept is a small part of what was paid. Up to this share of it
// nobody has to look, and no more than the nearest few entries are tried.
const keptShare = 0.1;
const mostKept = 20;
// As many register lines as one line can be accepted with among others.
const mostLines = 20;

/** `kin` is the same for entries that post the same to the same accounts. */
export type Register = BookLine & { kin?: string };
/** An entry with what it did in this account, which can be a line per fund. */
export type Unit = {
	lines: Register[];
	cents: number;
	day: number;
	check?: string;
	/** For the books, units with the same one can take each other's place. */
	kin: string;
};
export type EntrySet = {
	units: Unit[];
	lineIds: string[];
	/** The furthest one from the bank's date, negative when it is earlier. */
	days: number;
	/** What an entry of the other direction takes off, such as a fee. */
	kept?: number;
	/** Others would do as well, because they post the same. */
	equal?: boolean;
};
export type Found = {
	/** The likeliest first. */
	sets: EntrySet[];
	/** Only the first one can be meant. */
	exact: boolean;
	/** All of them name the number of the line's check. */
	numbered?: true;
	/** Good enough to act on: nothing else adds up, and not by chance. */
	sure?: boolean;
};
const none: Found = { sets: [], exact: false };
type Wanted = { cents: number; occurredOn: string; check?: string };

const count = (day: string) => dayDistance("2000-01-01", day);
/** The entries of a register that no bank line explains. */
export function unitsOf(book: Register[]): Unit[] {
	const entries = new Map<string, Register[]>();
	for (const line of book)
		if (!line.matched && !line.reversed)
			entries.set(line.entryId, [...(entries.get(line.entryId) ?? []), line]);
	return [...entries.values()].map((lines) => {
		const [{ entryId, kin, day, reference }] = lines;
		const check = checkOf({ description: reference });
		return {
			lines,
			cents: total(lines.map((line) => line.amount)),
			day: count(day),
			check,
			kin: kin && !check ? `${day}/${lines.length}/${kin}` : entryId,
		};
	});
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

/** What is unmatched on the other side near its date, the nearest first. */
export const opposite = (line: Wanted, units: Unit[]) => {
	const day = count(line.occurredOn);
	return toward(
		{ ...line, cents: -line.cents, check: undefined },
		units,
		-setDays,
		nearDays,
	).sort((a, b) => Math.abs(a.day - day) - Math.abs(b.day - day));
};
/**
 * The entry for a fee that a processor kept, when the books have it already. A
 * second one would count it twice.
 */
export const feeEntry = (line: Wanted, units: Unit[], fee: number) =>
	fee > 0 && line.cents > 0
		? opposite(line, units).find((unit) => unit.cents === -fee)
		: undefined;

/**
 * Every way to put up to four of these together to an amount. Of units that can
 * take each other's place the first ones stand for all, so that each way is
 * there once, whatever the order of the entries was.
 */
function adding(units: Unit[], goal: number, fewest = 2, most = setSize) {
	const sorted = units
		.map((unit) => ({ unit, cents: Math.abs(unit.cents) }))
		.filter(({ cents }) => (fewest === 1 ? cents <= goal : cents < goal))
		.sort(
			(a, b) =>
				b.cents - a.cents ||
				b.unit.day - a.unit.day ||
				compare(a.unit.kin, b.unit.kin) ||
				compare(a.unit.lines[0].id, b.unit.lines[0].id),
		);
	const at = new Map<number, number[]>();
	for (const [index, { cents }] of sorted.entries())
		at.set(cents, [...(at.get(cents) ?? []), index]);
	const least = sorted[sorted.length - 1]?.cents ?? 0;
	const found: Unit[][] = [];
	const picked: Unit[] = [];
	/** The same way was tried with the one before it. */
	const again = (index: number, from: number) =>
		index > from && sorted[index].unit.kin === sorted[index - 1].unit.kin;
	const last = (from: number, rest: number) => {
		for (const index of at.get(rest) ?? [])
			if (index >= from && !again(index, from))
				found.push([...picked, sorted[index].unit]);
	};
	const walk = (from: number, left: number, size: number) => {
		if (size === 1) return last(from, left);
		for (let i = from; i < sorted.length; i++) {
			const { unit, cents } = sorted[i];
			// The rest is no larger than this one, and cannot reach the amount.
			if (cents * size < left || found.length >= mostFound) return;
			const rest = left - cents;
			if (rest < least * (size - 1) || again(i, from)) continue;
			picked.push(unit);
			walk(i + 1, rest, size - 1);
			picked.pop();
		}
	};
	for (let size = fewest; size <= most; size++) walk(0, goal, size);
	return found;
}
const compare = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

/** How many different sets of up to `size` there are among these entries. */
function ways(units: Unit[], size: number, fewest = 2) {
	const alike = new Map<string, number>();
	for (const { kin } of units) alike.set(kin, (alike.get(kin) ?? 0) + 1);
	let sets = [1, ...Array<number>(size).fill(0)];
	for (const many of alike.values())
		sets = sets.map((_, k) => total(sets.slice(Math.max(0, k - many), k + 1)));
	return total(sets.slice(fewest));
}

/**
 * The sets of entries that add up to a line. Those of the line's own day go
 * before all others, then the fewest entries, then the nearest days. One can be
 * meant alone when no other set adds up within the same days. Only when there is
 * none, and only for money in, an entry of the other direction can take
 * something off: the fee that a processor kept.
 */
export function addingUp(line: Wanted, units: Unit[], kept = true): Found {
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
		const less = sorted.filter((unit) => unit.cents > 0 !== line.cents > 0);
		return {
			units: sorted,
			lineIds: sorted.flatMap((unit) => unit.lines.map((row) => row.id)),
			days: sorted
				.map((unit) => unit.day - day)
				.reduce((a, b) => (Math.abs(b) > Math.abs(a) ? b : a)),
			...(less.length
				? { kept: Math.abs(total(less.map((unit) => unit.cents))) }
				: {}),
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
		return {
			sets: [setOf(numbered)],
			exact: true,
			numbered: true,
			sure: numbered.every((unit) => Math.abs(unit.day - day) <= checkDays),
		};
	const near = toward(line, units, -setDays, 0);
	// The payments of a payout less what the processor kept, which the books have
	// as an entry of its own, or as one for each payment.
	const lessFees = (): Found => {
		const fees = opposite(line, units).filter(({ cents }) => -cents < goal);
		const few = fees.slice(0, mostKept);
		const options = [
			...few.map((unit) => [unit]),
			...[...new Set(fees.map((unit) => unit.day))]
				.map((one) => fees.filter((unit) => unit.day === one))
				.filter((some) => some.length > 1),
		];
		// Each of them is a search of its own, so a full one has to be small.
		const most = pool.length > setPool / 2 ? setSize - 1 : setSize;
		const seen = new Set<string>();
		const found: Unit[][] = [];
		let complete =
			most === setSize &&
			few.length === fees.length &&
			pool.length === near.length;
		for (const option of options) {
			const gross = goal - total(option.map((unit) => unit.cents));
			const some = [
				...adding(pool, gross, 1, most),
				...days.filter(
					(one) =>
						one.length > setSize &&
						total(one.map((unit) => unit.cents)) === gross,
				),
			];
			complete &&= some.length < mostFound;
			for (const payments of some) {
				const all = [...payments, ...option];
				// Fees that can take each other's place are one way as well.
				const key = all
					.map((unit) => unit.kin)
					.sort()
					.join();
				if (seen.has(key) || !isWhole(all)) continue;
				seen.add(key);
				found.push(all);
			}
		}
		if (!found.length) return none;
		const sets = ranked(found.map(setOf), day);
		const [{ units: first, kept = 0 }] = sets;
		const sure =
			complete &&
			sets.length === 1 &&
			kept <= (goal + kept) * keptShare &&
			options.length * ways(pool, setSize, 1) <= fewWays &&
			// A check or the payment of a bill reaches the bank on its own.
			first.every(
				(unit) =>
					unit.cents > 0 ||
					(!unit.check &&
						unit.lines.every(
							(row) => !row.between && row.type !== "payable.payment",
						)),
			);
		return { sets, exact: sure, sure };
	};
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
		// One that is all of a day, or was found among few.
		const certain = sets.every(
			({ units }) =>
				from.some(
					(some) =>
						some.length === units.length &&
						some.every((unit) => units.includes(unit)),
				) || ways(pool, units.length) <= fewWays,
		);
		return { sets, all: found.length < mostFound, searched, certain, pool };
	};
	const today = search(days.slice(0, 1));
	if (today.sets.length) {
		const exact = today.sets.length === 1 && today.all && today.searched === 1;
		return {
			sets: ranked(today.sets, day),
			exact,
			sure: exact && today.certain,
		};
	}
	const { sets, all, searched, certain, pool } = search(days);
	const [first, ...others] = ranked(sets, day);
	if (!first) return kept && line.cents > 0 ? lessFees() : none;
	return {
		sets: [first, ...others],
		exact:
			all &&
			-first.days < searched &&
			others.every(
				(one) => one.days < first.days && order(first, one, day) < 0,
			),
		sure: all && certain && !others.length && searched === days.length,
	};
}
const apart = ({ units }: EntrySet, day: number) =>
	units.reduce((sum, unit) => sum + Math.abs(day - unit.day), 0);
const order = (a: EntrySet, b: EntrySet, day: number) =>
	a.units.length - b.units.length || apart(a, day) - apart(b, day);
const ranked = (sets: EntrySet[], day: number) =>
	[...sets].sort((a, b) => order(a, b, day));
