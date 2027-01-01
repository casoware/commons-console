// Derives the record of title of a home from what each source said, and compares
// it with the roster. Nothing here reads or writes.
import {
	type Basis,
	compareReferences,
	continues,
	referenceKey,
	type TransferKind,
} from "./model";
import {
	type Answer,
	type Compare,
	compareNames,
	isCouple,
	isTrust,
	judge,
	listed,
	nameKey,
	related,
	sameName,
	union,
} from "./names";

export type SourceFacts = {
	basis: Basis;
	recordedOn: string | null;
	// The day on the deed itself. It is neither the closing nor the recording.
	deedOn: string | null;
	closedOn: string | null;
	contractOn: string | null;
	cents: number | null;
	instrument: string | null;
	book: string | null;
	grantors: string[];
	grantees: string[];
	mailing: string | null;
	kind: TransferKind;
	// The file itself gives the kind, rather than the words and names around it.
	stated: boolean;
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
	// Who says what the deed did: a person in the register or in the import, the
	// file, or only the names and the price.
	kindBy: "person" | "import" | "file" | "guess";
	recorded: Fact<string>;
	// Whether the recording office itself gives the recording date.
	attested: boolean;
	deeded: Fact<string>;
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
	// The file behind each value that carries none itself.
	from: Partial<
		Record<
			| "kind"
			| "instrument"
			| "book"
			| "grantors"
			| "grantees"
			| "mailing"
			| "memo",
			string
		>
	>;
	// The place a person gave it among the deeds of one day.
	position: number | null;
	// The day the home changed hands.
	day: string;
	files: string[];
};
const factsOf = (s: SourceFacts) => [
	s.recordedOn,
	s.deedOn,
	s.closedOn,
	s.contractOn,
	s.cents,
	s.instrument && referenceKey(s.instrument),
	s.book && referenceKey(s.book),
	s.mailing?.toLowerCase(),
	s.stated ? s.kind : null,
];
// A guess from the names says more than a guess from their absence.
const telling: TransferKind[] = ["correction", "trust", "family", "other"];

export function combine(
	id: string,
	override: TransferKind | null,
	sources: readonly Source[],
	position: number | null = null,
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
		return {
			file: best?.file,
			names: best
				? index
						.filter((s) => s.run === best.run && s.basis === best.basis)
						.reduce<string[]>((all, s) => union(all, read(s)), [])
				: [],
		};
	};
	// A list of sales once read with its deed date as the recording date. Read
	// again with a deed date of its own, it takes that day back.
	const misread = (s: Source) =>
		s.basis === "sales" &&
		sales.some(
			(o) =>
				o.basis === "sales" &&
				o.order > s.order &&
				!o.recordedOn &&
				o.deedOn === s.recordedOn,
		);
	const recorded = fact(index, (s) => (misread(s) ? null : s.recordedOn));
	const deeded = fact(sales, (s) => s.deedOn);
	const closed = fact(sales, (s) => s.closedOn);
	const newest = [...sources].sort((a, b) => b.order - a.order);
	const chosen = newest.find((s) => s.chosen);
	// What a file states stands, whatever a later one guesses or leaves blank.
	const stated = index.find((s) => s.stated);
	const guessed =
		telling.flatMap((k) => sales.find((s) => s.kind === k) ?? [])[0] ??
		sales[0];
	const kind = override ?? (chosen ?? stated ?? guessed)?.kind ?? "other";
	const [instrument, book, mailing, memo] = [
		fact(index, (s) => s.instrument),
		fact(index, (s) => s.book),
		fact(sales, (s) => s.mailing),
		fact(sales, (s) => s.memo),
	];
	const [grantors, grantees] = [
		named((s) => s.grantors),
		named((s) => s.grantees),
	];
	return {
		id,
		kind,
		kindBy: override ? "person" : chosen ? "import" : stated ? "file" : "guess",
		recorded,
		attested: sources.some((s) => s.basis === "index" && s.recordedOn),
		deeded,
		closed,
		contract: fact(sales, (s) => s.contractOn),
		price: fact(sales, (s) => s.cents),
		instrument: instrument?.value ?? null,
		book: book?.value ?? null,
		grantors: grantors.names,
		grantees: grantees.names,
		mailing: mailing?.value ?? null,
		newHome: sources.some((s) => s.newHome),
		memo: memo?.value ?? null,
		from: {
			kind: override ? undefined : (chosen ?? stated ?? guessed)?.file,
			instrument: instrument?.file,
			book: book?.file,
			grantors: grantors.file,
			grantees: grantees.file,
			mailing: mailing?.file,
			memo: memo?.file,
		},
		position,
		day: closed?.value ?? deeded?.value ?? recorded?.value ?? "",
		files: [...new Set(newest.map((s) => s.file))],
	};
}

const dated = (t: Transfer) => t.recorded?.value ?? t.day;
// Deeds of one home with the same day, and whether anything tells their order.
export type Tie = {
	day: string;
	ids: string[];
	unclear: boolean;
	// A person set the order.
	set: boolean;
};
// Each rule orders a pair that no rule before it could: 1 when a comes first.
const rules: ((a: Transfer, b: Transfer, compare: Compare) => number)[] = [
	(a, b) =>
		a.position !== null && b.position !== null ? b.position - a.position : 0,
	// The buyer of one deed is the seller of the next.
	(a, b, compare) => {
		const leads = (x: Transfer, y: Transfer) =>
			x.grantees.some((name) => listed(name, y.grantors, compare));
		return Number(leads(a, b)) - Number(leads(b, a));
	},
	// A correction follows the deed it corrects.
	(a, b, compare) =>
		[...a.grantors, ...a.grantees].some((name) =>
			listed(name, [...b.grantors, ...b.grantees], compare),
		)
			? Number(b.kind === "correction") - Number(a.kind === "correction")
			: 0,
	(a, b) =>
		-(
			compareReferences(a.instrument, b.instrument) ??
			compareReferences(a.book, b.book) ??
			0
		),
	(a, b) =>
		a.closed && b.closed ? b.closed.value.localeCompare(a.closed.value) : 0,
];
// Orders the deeds of one day. What no rule decides stays open.
function untangle<T extends Transfer>(group: T[], compare: Compare) {
	const size = group.length;
	const before = group.map(() => group.map(() => false));
	const reach = (from: number, to: number) => {
		before[from][to] = true;
		for (let i = 0; i < size; i++)
			for (let j = 0; j < size; j++)
				if (
					(i === from || before[i][from]) &&
					(j === to || before[to][j]) &&
					i !== j
				)
					before[i][j] = true;
	};
	for (const rule of rules) {
		const found: [number, number][] = [];
		for (let i = 0; i < size; i++)
			for (let j = i + 1; j < size; j++) {
				if (before[i][j] || before[j][i]) continue;
				const order = rule(group[i], group[j], compare);
				if (order) found.push(order > 0 ? [i, j] : [j, i]);
			}
		// Deeds that lead back to the first one have no order of their own.
		const next = (at: number) =>
			found.flatMap(([from, to]) => (from === at ? [to] : []));
		const circular = ([from, to]: [number, number]) => {
			const seen = new Set([to]);
			for (const at of seen) for (const n of next(at)) seen.add(n);
			return seen.has(from);
		};
		for (const pair of found.filter((p) => !circular(p)))
			if (!before[pair[1]][pair[0]]) reach(...pair);
	}
	const places = group.map((_, i) => i);
	const alike = (a: Transfer, b: Transfer) =>
		a.grantees.length === b.grantees.length &&
		a.grantees.every((name) => listed(name, b.grantees, compare));
	const unclear = places.some((i) =>
		places.some(
			(j) =>
				i < j && !before[i][j] && !before[j][i] && !alike(group[i], group[j]),
		),
	);
	const chain: T[] = [];
	const left = new Set(places);
	while (left.size) {
		const free = [...left].filter((i) => ![...left].some((j) => before[j][i]));
		const [next] = (free.length ? free : [...left]).sort(
			(i, j) =>
				group[i].day.localeCompare(group[j].day) ||
				group[i].id.localeCompare(group[j].id),
		);
		left.delete(next);
		chain.push(group[next]);
	}
	return { chain, unclear };
}
// The deeds of a home, oldest first: by recording date, then by who sold to
// whom, then by their numbers and last by the closing.
export function inOrder<T extends Transfer>(
	transfers: readonly T[],
	compare: Compare = compareNames,
) {
	const days = new Map<string, T[]>();
	for (const t of transfers) {
		const group = days.get(dated(t));
		if (group) group.push(t);
		else days.set(dated(t), [t]);
	}
	const ties: Tie[] = [];
	const chain = [...days]
		.sort(([a], [b]) => a.localeCompare(b))
		.flatMap(([day, group]) => {
			const deeds = group.filter((t) => t.kind !== "none");
			const papers = group.filter((t) => t.kind === "none");
			if (deeds.length < 2) return [...deeds, ...papers];
			const found = untangle(deeds, compare);
			ties.push({
				day,
				ids: found.chain.map((t) => t.id),
				unclear: found.unclear,
				set: deeds.every((t) => t.position !== null),
			});
			return [...found.chain, ...papers];
		});
	return { chain, ties };
}

const apart = (a: string, b: string) =>
	Math.abs(Date.parse(a) - Date.parse(b)) / 86400000;
// A deed can reach the recording office this long after the closing.
const recordingDays = 120;
const shareName = (
	a: readonly string[],
	b: readonly string[],
	compare: Compare,
) => a.some((name) => listed(name, b, compare));
type Known = Pick<
	Transfer,
	| "instrument"
	| "book"
	| "recorded"
	| "attested"
	| "deeded"
	| "closed"
	| "grantees"
>;
const shared = (row: SourceFacts, known: Known) =>
	[
		[row.instrument, known.instrument],
		[row.book, known.book],
		// One file calls "book and page" what the other calls an instrument.
		[row.instrument, known.book],
		[row.book, known.instrument],
	].some(([a, b]) => a && b && referenceKey(a) === referenceKey(b));
// Whether two descriptions are of one conveyance of the same home. A reference
// decides where both give one. Otherwise close dates and a shared buyer do.
export function match(
	row: SourceFacts,
	known: Known,
	compare: Compare = compareNames,
): "same" | "likely" | null {
	if (shared(row, known)) return "same";
	const [{ recordedOn, closedOn, deedOn }, { recorded, closed, deeded }] = [
		row,
		known,
	];
	// Lists of sales often call the day on the deed the recording date. Only two
	// dates of the same kind of witness have to agree.
	const alike = known.attested === (row.basis === "index");
	const both = [
		alike ? [recordedOn, recorded?.value] : [],
		[closedOn, closed?.value],
		[deedOn, deeded?.value],
	].flatMap(([x, y]) => (x && y ? [apart(x, y)] : []));
	// A deed is signed around the closing, and either comes before the recording.
	const [signed, met] = [closedOn ?? deedOn, (closed ?? deeded)?.value];
	const across = [
		[signed, recorded?.value],
		[met, recordedOn],
		[signed, met].sort(),
		alike ? [] : [recordedOn, recorded?.value].sort(),
	].flatMap(([first, then]) =>
		first && then && first <= then ? [apart(first, then)] : [],
	);
	const near = both.length
		? both.some((days) => days <= 7)
		: across.some((days) => days <= recordingDays);
	if (!near || !shareName(row.grantees, known.grantees, compare)) return null;
	// Two references that differ may be a slip of the pen or two deeds.
	const conflict =
		(row.instrument && known.instrument) || (row.book && known.book);
	return conflict ? "likely" : "same";
}
// The transfer on record that a row describes: the one with its reference, else
// the nearest one in time.
export function find<T extends { merged: Transfer }>(
	row: SourceFacts,
	chain: readonly T[],
	compare: Compare = compareNames,
) {
	const day = row.recordedOn ?? row.closedOn ?? row.deedOn ?? "";
	const found = chain.map((t) => ({ t, as: match(row, t.merged, compare) }));
	const far = ({ merged }: T) =>
		shared(row, merged) ? -1 : apart(day, dated(merged));
	const [same] = found
		.filter((f) => f.as === "same")
		.sort((a, b) => far(a.t) - far(b.t));
	return {
		same: same?.t,
		likely: found.flatMap((f) => (f.as === "likely" ? [f.t] : [])),
	};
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
		"deed date",
		"closing date",
		"contract date",
		"price",
		"instrument number",
		"book and page",
		"mailing address",
		"kind",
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
		// The deed does not show that the whole interest went: it stays in the
		// family, or this owner did not sign it. Only a person can tell.
		unsure: boolean;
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
// Other homes on the same deed, and who owns them.
export type Neighbor = { transfer: string; home: string; names: string[] };
export type Title = {
	owners: string[];
	// When the newest owner of record and the household came.
	since: string | null;
	householdSince: string | null;
	last: Transfer | null;
	// agrees: same names. ahead: every owner on the roster came after the newest
	// deed on file, so the record of title is the older one. unclear: nothing
	// tells the order of the deeds of one day, so nothing is proposed.
	state: "none" | "agrees" | "differs" | "ahead" | "unclear";
	// Two spellings that may be one person. Until somebody answers they count as
	// one, so that no spelling adds or removes an owner.
	questions: { name: string; other: string }[];
	missing: string[];
	extra: string[];
	proposal: Proposal | null;
	former: Former[];
	corrections: Correction[];
	ties: Tie[];
	// Buyers on a deed of several homes who own another one of them.
	elsewhere: { name: string; home: string; transfer: string }[];
};
// Where a name joined the title for the last time up to a deed, and stayed. A
// correction says what the deed before it should have said, so the day of that
// deed counts.
function joined(
	chain: readonly Transfer[],
	at: number,
	name: string,
	compare: Compare,
) {
	while (
		at > 0 &&
		(chain[at].kind === "correction" ||
			listed(name, chain[at - 1].grantees, compare))
	)
		at--;
	return chain[at];
}
// People a deed named as buyers and a later one left out, by the order of the
// deeds. Nobody the roster already knows as an owner, now or before.
function departed(
	chain: readonly Transfer[],
	known: readonly string[],
	compare: Compare,
) {
	const found: Former[] = [];
	chain.forEach((left, at) => {
		// Nobody sells by a correction. It takes the place of the deed it corrects.
		if (!at || left.kind === "correction") return;
		const before = chain[at - 1].grantees;
		// Sellers who never bought here mean that a deed in between is missing.
		// Nobody knows then when the earlier owners left.
		if (left.grantors.length && !shareName(before, left.grantors, compare))
			return;
		for (const name of before) {
			if (!left.grantees.length || listed(name, left.grantees, compare))
				continue;
			const from = joined(chain, at - 1, name, compare);
			// Bought and sold on one day is a title too. The deeds are in order.
			if (listed(name, known, compare) || from.day > left.day) continue;
			found.push({
				name,
				on: from.day,
				transfer: from.id,
				until: left.day,
				left: left.id,
			});
		}
	});
	return found;
}
// A deed can cover two homes of two families. Who owns the other home is no
// owner here, as long as somebody else on the deed is.
function here(
	chain: readonly Transfer[],
	known: readonly string[],
	neighbors: readonly Neighbor[],
	compare: Compare,
) {
	const elsewhere: Title["elsewhere"] = [];
	const own = chain.map((t, at) => {
		const local = [
			...known,
			...chain.slice(at + 1).flatMap((later) => later.grantors),
		];
		const away = t.grantees.flatMap((name) => {
			const next =
				!listed(name, local, compare) &&
				neighbors.find(
					(n) => n.transfer === t.id && listed(name, n.names, compare),
				);
			return next ? [{ name, home: next.home, transfer: t.id }] : [];
		});
		const grantees = t.grantees.filter(
			(name) => !away.some((a) => a.name === name),
		);
		if (!away.length || !grantees.some((name) => listed(name, local, compare)))
			return t;
		elsewhere.push(...away);
		return { ...t, grantees };
	});
	return { own, elsewhere };
}
// Every pair of spellings that may be one person, each asked once.
function doubts(names: readonly string[], compare: Compare) {
	const found: Title["questions"] = [];
	const all = [...new Map(names.map((name) => [nameKey(name), name])).values()];
	for (const [i, other] of all.entries())
		for (const name of all.slice(i + 1))
			if (
				compare(name, other) === "similar" &&
				!found.some(
					(q) =>
						sameName(q.name, name, compare) &&
						sameName(q.other, other, compare),
				)
			)
				found.push({ name, other });
	return found;
}
export function examine(
	transfers: readonly Transfer[],
	roster: readonly RosterOwner[],
	{
		past = [],
		answers = [],
		neighbors = [],
	}: {
		// Owners the roster lists as former ones.
		past?: readonly string[];
		answers?: readonly Answer[];
		neighbors?: readonly Neighbor[];
	} = {},
): Title {
	const deeds = transfers.filter((t) => t.kind !== "none");
	const names = roster.map((r) => r.name);
	const compare = judge(answers, [
		names,
		...deeds.flatMap((t) => [t.grantees, t.grantors]),
	]);
	const { chain: sorted, ties } = inOrder(deeds, compare);
	const known = [...names, ...past];
	const { own: chain, elsewhere } = here(sorted, known, neighbors, compare);
	const last = chain.at(-1) ?? null;
	const questions = doubts(
		[...known, ...chain.flatMap((t) => t.grantees)],
		compare,
	);
	const title: Title = {
		owners: [],
		since: null,
		householdSince: null,
		last,
		state: "none",
		questions: last ? questions : [],
		missing: [],
		extra: [],
		proposal: null,
		former: [],
		corrections: [],
		ties,
		elsewhere,
	};
	if (!last) return title;
	const open = ties.filter((t) => t.unclear);
	if (open.length)
		return {
			...title,
			state: "unclear",
			owners: open.some((t) => t.ids.includes(last.id)) ? [] : last.grantees,
		};
	const since = (name: string) =>
		joined(chain, chain.length - 1, name, compare);
	let first = chain.length - 1;
	while (first > 0 && continues(chain[first].kind)) first--;
	// Equal names first. Only then may a like name stand for one that is left.
	const matched = new Map<string, string>();
	for (const name of last.grantees)
		for (const r of roster)
			if (!matched.has(r.id) && sameName(name, r.name, compare))
				matched.set(r.id, name);
	const missing = last.grantees.filter((name) => {
		if (roster.some((r) => sameName(name, r.name, compare))) return false;
		const like = roster.find(
			(r) => (!matched.has(r.id) || isCouple(r.name)) && compare(name, r.name),
		);
		if (like) matched.set(like.id, name);
		return !like;
	});
	const extra = roster.filter((r) => !matched.has(r.id));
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
						const held = chain
							.filter((t) => listed(r.name, t.grantees, compare))
							.at(-1);
						// On the day somebody came, only a later deed can end it.
						const ended = (t: Transfer) =>
							t.day > (r.startsOn ?? "") ||
							(!!held && t !== held && t.day === r.startsOn);
						const left =
							chain.slice(held ? chain.indexOf(held) + 1 : 0).find(ended) ??
							last;
						return {
							link: r.id,
							personId: r.personId,
							name: r.name,
							// Somebody who came after every deed never left by one.
							on: ended(left) ? left.day : null,
							transfer: left.id,
							stays: left.kind === "trust" && r.kind === "individual",
							unsure:
								continues(left.kind) ||
								(left.grantors.length > 0 &&
									!listed(r.name, left.grantors, compare)),
						};
					}),
					starts: missing.map((name) => {
						const from = since(name);
						return { name, on: from.day, transfer: from.id };
					}),
				};
	const corrections =
		state === "ahead"
			? []
			: roster.flatMap((r): Correction[] => {
					const name = matched.get(r.id);
					const from = name && since(name);
					// Somebody who also signed as a seller owned the home before, and no
					// deed here says since when. Nor does a correction without its deed.
					if (
						!from ||
						from.kind === "correction" ||
						listed(name, from.grantors, compare)
					)
						return [];
					const { startsOn } = r;
					const began = (t: Transfer) =>
						[
							t.day,
							t.closed?.value,
							t.deeded?.value,
							t.recorded?.value,
						].includes(startsOn ?? "");
					// Out to a trust or a relative and back again: the earlier deed
					// gives the first day, and the household never left.
					const at = chain.indexOf(from);
					const returned = chain.some(
						(t, i) =>
							i < at &&
							began(t) &&
							listed(r.name, t.grantees, compare) &&
							chain
								.slice(i + 1, at + 1)
								.every((later) => continues(later.kind)),
					);
					// Without a closing date, a first day shortly before the recording
					// is the closing.
					const closing =
						!from.closed &&
						!!startsOn &&
						startsOn < from.day &&
						apart(startsOn, from.day) <= recordingDays;
					return closing || returned || began(from)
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
		...title,
		owners: last.grantees,
		since:
			last.grantees
				.map((name) => since(name).day)
				.sort()
				.at(-1) ?? last.day,
		// A household that only passes the title on came before the first deed here.
		householdSince: continues(chain[first].kind) ? null : chain[first].day,
		state,
		missing,
		extra: extra.map((r) => r.name),
		proposal,
		// A name in doubt could make one person a former owner or a later one, so
		// older deeds add nothing until the questions are answered.
		former: questions.length ? [] : departed(chain, known, compare),
		corrections: questions.length ? [] : corrections,
	};
}
