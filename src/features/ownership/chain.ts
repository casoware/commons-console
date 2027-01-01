// Derives the record of title of a home from what each source said, and compares
// it with the roster. Nothing here reads or writes.
import {
	type Basis,
	continues,
	referenceKey,
	type TransferKind,
} from "./model";
import {
	compareNames,
	isTrust,
	listed,
	related,
	sameName,
	union,
} from "./names";

export type SourceFacts = {
	basis: Basis;
	recordedOn: string | null;
	closedOn: string | null;
	contractOn: string | null;
	cents: number | null;
	instrument: string | null;
	book: string | null;
	grantors: string[];
	grantees: string[];
	mailing: string | null;
	kind: TransferKind;
	chosen: boolean;
	newHome: boolean;
	memo: string | null;
};
export type Source = SourceFacts & {
	// The batch and its place in the order of batches, and the name of the file.
	run: string;
	order: number;
	file: string;
};
type Fact<T> = { value: T; file: string } | null;
export type Transfer = {
	id: string;
	kind: TransferKind;
	recorded: Fact<string>;
	closed: Fact<string>;
	contract: Fact<string>;
	price: Fact<number>;
	instrument: string | null;
	book: string | null;
	grantors: string[];
	grantees: string[];
	mailing: string | null;
	newHome: boolean;
	memo: string | null;
	// The day the home changed hands.
	day: string;
	files: string[];
};
const factsOf = (s: SourceFacts) => [
	s.recordedOn,
	s.closedOn,
	s.contractOn,
	s.cents,
	s.instrument && referenceKey(s.instrument),
	s.book && referenceKey(s.book),
	s.mailing?.toLowerCase(),
];

export function combine(
	id: string,
	override: TransferKind | null,
	sources: readonly Source[],
): Transfer {
	// The better witness first, and the newest file first among equals.
	const by = (basis: Basis) =>
		[...sources].sort(
			(a, b) =>
				Number(b.basis === basis) - Number(a.basis === basis) ||
				b.order - a.order,
		);
	const [index, sales] = [by("index"), by("sales")];
	function fact<T>(
		list: readonly Source[],
		read: (s: Source) => T | null,
	): Fact<T> {
		for (const source of list) {
			const value = read(source);
			if (value !== null) return { value, file: source.file };
		}
		return null;
	}
	// An index can list one deed in several rows, one for each name.
	const named = (read: (s: Source) => string[]) => {
		const best = index.find((s) => read(s).length);
		return best
			? index
					.filter((s) => s.run === best.run && s.basis === best.basis)
					.reduce<string[]>((all, s) => union(all, read(s)), [])
			: [];
	};
	const recorded = fact(index, (s) => s.recordedOn);
	const closed = fact(sales, (s) => s.closedOn);
	const newest = [...sources].sort((a, b) => b.order - a.order);
	const kind =
		override ?? (newest.find((s) => s.chosen) ?? sales[0])?.kind ?? "other";
	return {
		id,
		kind,
		recorded,
		closed,
		contract: fact(sales, (s) => s.contractOn),
		price: fact(sales, (s) => s.cents),
		instrument: fact(index, (s) => s.instrument)?.value ?? null,
		book: fact(index, (s) => s.book)?.value ?? null,
		grantors: named((s) => s.grantors),
		grantees: named((s) => s.grantees),
		mailing: fact(sales, (s) => s.mailing)?.value ?? null,
		newHome: sources.some((s) => s.newHome),
		memo: fact(sales, (s) => s.memo)?.value ?? null,
		day: closed?.value ?? recorded?.value ?? "",
		files: [...new Set(newest.map((s) => s.file))],
	};
}
export const byDay = (a: Transfer, b: Transfer) =>
	(a.recorded?.value ?? a.day).localeCompare(b.recorded?.value ?? b.day) ||
	a.day.localeCompare(b.day);

const apart = (a: string, b: string) =>
	Math.abs(Date.parse(a) - Date.parse(b)) / 86400000;
// A deed can reach the recording office this long after the closing.
const recordingDays = 120;
const shareName = (a: readonly string[], b: readonly string[]) =>
	a.some((name) => listed(name, b));
// Whether two descriptions are of one conveyance of the same home. A reference
// decides where both give one. Otherwise close dates and a shared buyer do.
export function match(
	row: SourceFacts,
	known: Pick<
		Transfer,
		"instrument" | "book" | "recorded" | "closed" | "grantees"
	>,
): "same" | "likely" | null {
	const refs = [
		[row.instrument, known.instrument],
		[row.book, known.book],
		// One file calls "book and page" what the other calls an instrument.
		[row.instrument, known.book],
		[row.book, known.instrument],
	].flatMap(([a, b]) => (a && b ? [[referenceKey(a), referenceKey(b)]] : []));
	if (refs.some(([a, b]) => a === b)) return "same";
	const recorded =
		row.recordedOn && known.recorded
			? apart(row.recordedOn, known.recorded.value)
			: null;
	const closed =
		row.closedOn && known.closed
			? apart(row.closedOn, known.closed.value)
			: null;
	const across = [
		[row.closedOn, known.recorded?.value],
		[known.closed?.value, row.recordedOn],
	].flatMap(([close, record]) =>
		close && record && close <= record ? [apart(close, record)] : [],
	);
	const near =
		(recorded !== null && recorded <= 7) ||
		(closed !== null && closed <= 7) ||
		(recorded === null &&
			closed === null &&
			across.some((d) => d <= recordingDays));
	if (!near || !shareName(row.grantees, known.grantees)) return null;
	// Two references that differ may be a slip of the pen or two deeds.
	const conflict =
		(row.instrument && known.instrument) || (row.book && known.book);
	return conflict ? "likely" : "same";
}
// What a later file says differently about a transfer already on record.
export function changes(row: SourceFacts, earlier: readonly SourceFacts[]) {
	const known = earlier.filter((s) => s.basis === row.basis);
	if (!known.length) return null;
	const facts = JSON.stringify(factsOf(row));
	const names = (a: readonly string[], b: readonly string[]) =>
		a.every((name) => b.some((other) => sameName(name, other)));
	if (
		known.some(
			(s) =>
				JSON.stringify(factsOf(s)) === facts &&
				names(row.grantees, s.grantees) &&
				names(row.grantors, s.grantors),
		)
	)
		return [];
	const last = known[known.length - 1];
	const labels = [
		"recording date",
		"closing date",
		"contract date",
		"price",
		"instrument number",
		"book and page",
		"mailing address",
	];
	const before = factsOf(last);
	const result = factsOf(row).flatMap((value, i) =>
		value !== null && value !== undefined && value !== before[i]
			? [labels[i]]
			: [],
	);
	if (
		!names(row.grantees, last.grantees) ||
		!names(row.grantors, last.grantors)
	)
		result.push("names");
	return result;
}

// The kind a person would most likely choose, from the words and names.
export function suggestKind({
	grantors,
	grantees,
	cents,
	ordinary,
	memo,
}: {
	grantors: readonly string[];
	grantees: readonly string[];
	cents: number | null;
	// The source's own mark for a sale between strangers.
	ordinary: boolean | null;
	memo: string;
}): TransferKind {
	if (/\bcorrect/i.test(memo)) return "correction";
	const paid = cents === null || cents >= 100000;
	if (ordinary && paid) return "sale";
	const kin = grantees.some((buyer) =>
		grantors.some(
			(seller) => listed(buyer, [seller]) || related(buyer, seller),
		),
	);
	if (grantees.some(isTrust) && (kin || /\btrust/i.test(memo))) return "trust";
	if (kin || /\b(?:relative|famil|spous|divorc|co-?owner)/i.test(memo))
		return "family";
	return ordinary === false || !paid ? "other" : "sale";
}

export type RosterOwner = {
	id: string;
	personId: string;
	name: string;
	kind: "individual" | "trust" | "entity";
	startsOn: string | null;
};
export type Proposal = {
	transfer: string;
	// The same household keeps the home after a trust or family transfer.
	household: "continues" | "new";
	ends: {
		link: string;
		personId: string;
		name: string;
		on: string | null;
		transfer: string;
		// The person very likely still lives there.
		stays: boolean;
	}[];
	starts: { name: string; on: string; transfer: string }[];
};
// What older deeds say that the roster does not. Neither changes who owns the
// home now.
export type Former = {
	name: string;
	on: string;
	transfer: string;
	until: string;
	left: string;
};
export type Correction = {
	link: string;
	name: string;
	was: string | null;
	on: string;
	transfer: string;
};
export type Title = {
	owners: string[];
	// When the newest owner of record and the household came.
	since: string | null;
	householdSince: string | null;
	last: Transfer | null;
	// agrees: same names. ahead: every owner on the roster came after the newest
	// deed on file, so the record of title is the older one.
	state: "none" | "agrees" | "differs" | "ahead";
	spelled: { roster: string; title: string }[];
	missing: string[];
	extra: string[];
	proposal: Proposal | null;
	former: Former[];
	corrections: Correction[];
};
// People a deed named as buyers and a later one left out, by the order of the
// deeds. Nobody the roster already knows as an owner, now or before.
function departed(chain: readonly Transfer[], known: readonly string[]) {
	const found: Former[] = [];
	chain.forEach((left, at) => {
		const before = at ? chain[at - 1].grantees : [];
		// Sellers who never bought here mean that a deed in between is missing.
		// Nobody knows then when the earlier owners left.
		if (left.grantors.length && !shareName(before, left.grantors)) return;
		for (const name of before) {
			if (!left.grantees.length || listed(name, left.grantees)) continue;
			let from = at - 1;
			while (from > 0 && listed(name, chain[from - 1].grantees)) from--;
			if (listed(name, known) || chain[from].day >= left.day) continue;
			found.push({
				name,
				on: chain[from].day,
				transfer: chain[from].id,
				until: left.day,
				left: left.id,
			});
		}
	});
	return found;
}
export function examine(
	transfers: readonly Transfer[],
	roster: readonly RosterOwner[],
	// Owners the roster lists as former ones.
	past: readonly string[] = [],
): Title {
	const chain = [...transfers].sort(byDay);
	const last = chain.at(-1) ?? null;
	if (!last)
		return {
			owners: [],
			since: null,
			householdSince: null,
			last,
			state: "none",
			spelled: [],
			missing: [],
			extra: [],
			proposal: null,
			former: [],
			corrections: [],
		};
	// Where a name last joined the title and stayed on it.
	const joined = (name: string) => {
		let at = chain.length - 1;
		while (at > 0 && listed(name, chain[at - 1].grantees)) at--;
		return chain[at];
	};
	let first = chain.length - 1;
	while (first > 0 && continues(chain[first].kind)) first--;
	const spelled: Title["spelled"] = [];
	const missing = last.grantees.filter((name) => {
		const same = roster.find((r) => compareNames(name, r.name));
		if (same && !sameName(name, same.name))
			spelled.push({ roster: same.name, title: name });
		return !same;
	});
	const extra = roster.filter((r) => !listed(r.name, last.grantees));
	const state =
		!missing.length && !extra.length
			? "agrees"
			: roster.length && roster.every((r) => (r.startsOn ?? "") > last.day)
				? "ahead"
				: "differs";
	// A deed without names cannot say who the owners are.
	const proposal: Proposal | null =
		state !== "differs" || !last.grantees.length
			? null
			: {
					transfer: last.id,
					household: continues(last.kind) ? "continues" : "new",
					ends: extra.map((r) => {
						const held = chain.filter((t) => listed(r.name, t.grantees)).at(-1);
						const left =
							chain
								.slice(held ? chain.indexOf(held) + 1 : 0)
								.find((t) => t.day > (r.startsOn ?? "")) ?? last;
						return {
							link: r.id,
							personId: r.personId,
							name: r.name,
							// Somebody who came after every deed never left by one.
							on: left.day > (r.startsOn ?? "") ? left.day : null,
							transfer: left.id,
							stays: left.kind === "trust" && r.kind === "individual",
						};
					}),
					starts: missing.map((name) => {
						const from = joined(name);
						return { name, on: from.day, transfer: from.id };
					}),
				};
	const corrections =
		state === "ahead"
			? []
			: roster.flatMap((r): Correction[] => {
					const name = last.grantees.find((g) => compareNames(g, r.name));
					const from = name && joined(name);
					// Somebody who also signed as a seller owned the home before, and no
					// deed here says since when.
					if (!from || listed(name, from.grantors)) return [];
					const { startsOn } = r;
					const days = [from.day, from.closed?.value, from.recorded?.value];
					// Without a closing date, a first day shortly before the recording
					// is the closing.
					const closing =
						!from.closed &&
						!!startsOn &&
						startsOn < from.day &&
						apart(startsOn, from.day) <= recordingDays;
					return closing || days.includes(startsOn ?? "")
						? []
						: [
								{
									link: r.id,
									name: r.name,
									was: r.startsOn,
									on: from.day,
									transfer: from.id,
								},
							];
				});
	return {
		former: departed(chain, [...roster.map((r) => r.name), ...past]),
		corrections,
		owners: last.grantees,
		since:
			last.grantees
				.map((name) => joined(name).day)
				.sort()
				.at(-1) ?? last.day,
		// A household that only passes the title on came before the first deed here.
		householdSince: continues(chain[first].kind) ? null : chain[first].day,
		last,
		state,
		spelled,
		missing,
		extra: extra.map((r) => r.name),
		proposal,
	};
}
