// What to do with a bank line: a suggestion with its reason. It only suggests.
// Somebody accepts it, and the server checks it again.
import { total } from "#/features/billing/model";
import { dayDistance } from "#/features/payments/model";
import {
	type BankLine,
	type BookLine,
	compareLikeness,
	suggest,
} from "#/features/reports/model";
import {
	addingUp,
	type EntrySet,
	type Found,
	nearby,
	unitsOf,
} from "./entry-sets";
import type { Finance } from "./finance";
import {
	checkOf,
	isMerged,
	isOpen,
	isUndecided,
	nearDays,
	pairDays,
	plainText,
	saidCheck,
} from "./statements";

export type Line = Finance["transactions"][number];
export type Rule = Finance["rules"][number];
export type Candidate = ReturnType<typeof suggest>[number];
export type Pair = { transactionId: string; lineIds: string[] };
export type Suggestion =
	// Perhaps a copy of a line that is here.
	| { kind: "copy"; other?: Line }
	// `exact` when one entry leads and nothing else could be meant as well, so
	// that many can be accepted together.
	| { kind: "match"; candidate: Candidate; exact: boolean }
	// As many lines as entries of one amount on one day. Any pairing is right, and
	// this is one of them: each line and each entry is in it once.
	| { kind: "group"; candidate: Candidate; items: Pair[] }
	| { kind: "several"; count: number }
	// Entries that together are the amount, the likeliest set first. `exact` as
	// for one entry.
	| { kind: "set"; sets: EntrySet[]; exact: boolean }
	// `recorded` when an entry has the amount already, so it may be in the books.
	| { kind: "transfer"; bankId: string; pair: Line; recorded: boolean }
	| {
			kind: "record";
			as: "fee" | "interest" | "other";
			because: "rule" | "before" | "words";
			accountId?: string;
			fundId?: string;
			rule?: Rule;
			before?: string;
	  }
	// Nothing has the amount, but entries near the date are still unmatched, so
	// recording one more could count the money twice. `idea` is what it would be.
	| {
			kind: "near";
			near: Nearby;
			idea?: Extract<Suggestion, { kind: "record" }>;
	  }
	| { kind: "none" };
/** Unmatched entries on the side of a line near its date. */
export type Nearby = { count: number; cents: number };

// A check can take months to arrive. Nothing is recorded long after the bank
// shows it.
const earliest = -120;
const latest = 31;

/** Whether a rule is about this line. */
export const applies = (rule: Omit<Rule, "id">, line: Line) =>
	(!rule.bankId || rule.bankId === line.bankId) &&
	(rule.direction === "in") === line.cents > 0 &&
	plainText(line.description).includes(plainText(rule.wording));

// The same text without numbers that change, such as a date or a trace number.
const habit = (description: string) =>
	plainText(description)
		.replace(/[^a-z ]*\d[^ ]*/g, " ")
		.replace(/\s+/g, " ")
		.trim();
export const wordingOf = (description: string) => {
	const words = plainText(description)
		.split(" ")
		.filter((word) => !/\d/.test(word));
	return words.slice(0, 4).join(" ") || plainText(description).slice(0, 60);
};

const aCheck = /\b(check|chk|ck)\b(?! ?card)/i;
/** A check that was paid, whether or not the bank gives its number. */
export const isCheck = (line: Line) =>
	line.cents < 0 && (!!checkOf(line) || aCheck.test(line.description));
const asBankLine = (line: Line): BankLine => ({
	id: line.id,
	day: line.occurredOn,
	description: line.description,
	check: checkOf(line),
	amount: line.cents,
});
/** The entries a line could be, the likeliest first. */
export function candidates(line: Line, book: BookLine[]) {
	return suggest(asBankLine(line), book).filter(
		({ days, reasons }) =>
			reasons.includes("Check") || (days >= earliest && days <= latest),
	);
}
const numberOf = ({ lines }: Candidate) =>
	checkOf({ description: lines[0].reference });
const numbered = ({ reasons }: Candidate) => reasons.includes("Check");
const idsOf = ({ lines }: Candidate) => lines.map(({ id }) => id);
/** Nothing but its amount says that this entry is meant, and weeks can lie between. */
const isFar = (one: Candidate) =>
	Math.abs(one.days) > pairDays && !numbered(one) && !one.named;
const isTransfer = (line: Line) =>
	/\b(transfers?|xfer|tfr|trf|trnsfr)\b/i.test(line.description);

type Books = Pick<
	Finance,
	"transactions" | "matches" | "payouts" | "rules" | "banks"
> & { book: Record<string, BookLine[]> };
export type Reviewed = {
	line: Line;
	suggestion: Suggestion;
	/** What a new entry for this line could repeat. */
	near?: Nearby;
};
export type States = {
	review: Reviewed[];
	pending: Line[];
	aside: Line[];
	done: Line[];
};
export const states = {
	review: "For review",
	pending: "Pending",
	aside: "Set aside",
	done: "Done",
} satisfies Record<keyof States, string>;

/** Sorts the lines of an account by what is left to do, with suggestions. */
export function reviewOf(data: Books, bankId: string): States {
	const settled = new Set([
		...data.matches.map((row) => row.transactionId),
		...data.payouts.map((row) => row.transactionId),
	]);
	const waits = (line: Line) =>
		!line.pending && isOpen(line) && !settled.has(line.id);
	const byId = new Map(data.transactions.map((line) => [line.id, line]));
	const own = data.transactions.filter((line) => line.bankId === bankId);
	const open = own.filter(waits);
	const book = data.book[bankId] ?? [];
	const offers = new Map(
		open.map((line) => {
			const list = candidates(line, book).filter((one) => !one.otherCheck);
			// Its own number leaves the others out, and so does a transfer that is in
			// the books when the bank calls the line one.
			const own = [
				list.filter(numbered),
				isTransfer(line)
					? list.filter(({ lines }) => lines.every((row) => row.between))
					: [],
			].find((some) => some.length);
			return [line.id, own ?? list];
		}),
	);
	// The lines that each entry could belong to.
	const claims = new Map<string, { line: string; one: Candidate }[]>();
	for (const [line, list] of offers)
		for (const one of list)
			for (const id of idsOf(one))
				claims.set(id, [...(claims.get(id) ?? []), { line, one }]);
	/** The entry that leads, if no other one is as likely. */
	const leader = (list: Candidate[]) =>
		list.length && (list.length === 1 || compareLikeness(list[0], list[1]) < 0)
			? list[0]
			: undefined;
	// The other side of a transfer. The bank's wording lets the days be further
	// apart. Each of the two has to be the nearest for the other.
	const nearest = (line: Line) => {
		const found = data.transactions
			.flatMap((other) => {
				if (other.cents !== -line.cents || !waits(other)) return [];
				const days = Math.abs(dayDistance(other.occurredOn, line.occurredOn));
				const worded = isTransfer(line) || isTransfer(other);
				return other.bankId !== line.bankId &&
					days <= (worded ? pairDays : nearDays)
					? [{ other, rank: days + (worded ? 0 : pairDays) }]
					: [];
			})
			.sort((a, b) => a.rank - b.rank);
		return found.length === 1 || found[0]?.rank < found[1]?.rank
			? found[0]?.other
			: undefined;
	};
	const mirror = (line: Line) => {
		const other = nearest(line);
		return other && nearest(other)?.id === line.id ? other : undefined;
	};
	// The bank calls a line a transfer, and its other side is here. An entry of
	// the same amount is no clear answer to it unless it is a transfer too.
	const doubted = (line: Line, list: Candidate[]) =>
		isTransfer(line) &&
		!list.some(({ lines }) => lines.some((row) => row.between)) &&
		mirror(line);
	const taken = new Set<string>();
	const clear = new Map<string, Candidate>();
	for (const line of open) {
		const list = offers.get(line.id) ?? [];
		const first = leader(list);
		if (
			first &&
			!doubted(line, list) &&
			!isFar(first) &&
			// The number decides for a check. Without it the day has to be close.
			(numbered(first) ||
				Math.abs(first.days) <= nearDays ||
				!(isCheck(line) || (line.cents < 0 && numberOf(first)))) &&
			// Two of this amount on that day are a choice, whatever else they say.
			(numbered(first) ||
				!list.some((one) => one !== first && one.days === first.days)) &&
			idsOf(first).every((id) =>
				claims
					.get(id)
					?.every(
						(claim) =>
							claim.line === line.id || compareLikeness(first, claim.one) < 0,
					),
			)
		) {
			clear.set(line.id, first);
			for (const id of idsOf(first)) taken.add(id);
		}
	}
	// What is left for the other lines.
	const rest = (line: Line) =>
		(offers.get(line.id) ?? []).filter(
			(one) => !idsOf(one).some((id) => taken.has(id)),
		);
	// Several lines and as many entries of one amount on one day.
	const groups = new Map<string, { candidate: Candidate; items: Pair[] }>();
	const grouped = new Set<string>();
	const alike = new Map<string, { line: Line; list: Candidate[] }[]>();
	for (const line of open) {
		if (clear.has(line.id)) continue;
		const list = rest(line).filter(
			(one) => !one.days && one.lines.length === 1,
		);
		if (!list.length || doubted(line, list)) continue;
		const key = `${line.occurredOn}/${line.cents}`;
		alike.set(key, [...(alike.get(key) ?? []), { line, list }]);
	}
	for (const rows of alike.values()) {
		const entries = new Set(rows.flatMap(({ list }) => list.flatMap(idsOf)));
		if (
			rows.length < 2 ||
			entries.size !== rows.length ||
			rows.some(({ list }) => list.length !== rows.length)
		)
			continue;
		// Those that name each other go together, and the others in their order.
		const pairs = new Map<string, Candidate>();
		for (const { line, one } of rows
			.flatMap(({ line, list }) => list.map((one) => ({ line, one })))
			.sort((a, b) => compareLikeness(a.one, b.one))) {
			const [id] = idsOf(one);
			if (pairs.has(line.id) || !entries.has(id)) continue;
			pairs.set(line.id, one);
			entries.delete(id);
		}
		const items = [...pairs].map(([transactionId, one]) => ({
			transactionId,
			lineIds: idsOf(one),
		}));
		for (const [id, candidate] of pairs) {
			groups.set(id, { candidate, items });
			for (const one of idsOf(candidate)) grouped.add(one);
		}
	}
	// Several entries for one line. None of them is offered to another line as
	// its clear match or in an equal group.
	const units = unitsOf(book);
	const free = (used: Set<string>) =>
		units.filter((unit) => !unit.lines.some(({ id }) => used.has(id)));
	const wanted = (line: Line) => ({ ...line, check: checkOf(line) });
	const offered = new Set([...taken, ...grouped]);
	const sets = new Map<string, Found>();
	const loose = open.filter(
		(line) =>
			!clear.has(line.id) && !groups.has(line.id) && rest(line).every(isFar),
	);
	const left = free(offered);
	for (const line of loose) {
		const found = addingUp(wanted(line), left);
		if (found.sets.length) sets.set(line.id, found);
	}
	const alone = [...sets].filter(([, found]) => found.exact);
	const uses = new Map<string, number>();
	for (const [, found] of alone)
		for (const id of found.sets[0].lineIds)
			uses.set(id, (uses.get(id) ?? 0) + 1);
	for (const [id, found] of alone) {
		const [{ lineIds, days }] = found.sets;
		const line = byId.get(id);
		found.exact =
			!!line &&
			// Money that left another account of ours may be a transfer.
			!mirror(line) &&
			(days >= -nearDays || !isCheck(line) || !!found.numbered) &&
			lineIds.every(
				(one) =>
					uses.get(one) === 1 &&
					// Another line has the amount of this entry alone.
					!claims
						.get(one)
						?.some(
							(claim) =>
								!clear.has(claim.line) &&
								!groups.has(claim.line) &&
								!isFar(claim.one),
						),
			);
		if (!found.exact) continue;
		// The others are further away, or not as few.
		found.sets.length = 1;
		for (const one of lineIds) offered.add(one);
	}
	// What the clear sets leave for the others.
	const after = free(offered);
	for (const line of loose) {
		const found = sets.get(line.id);
		if (
			!found ||
			found.exact ||
			!found.sets.some(({ lineIds }) => lineIds.some((id) => offered.has(id)))
		)
			continue;
		const { sets: others } = addingUp(wanted(line), after);
		if (others.length) sets.set(line.id, { sets: others, exact: false });
		else sets.delete(line.id);
	}
	for (const [, { sets: some, exact }] of sets)
		if (exact) for (const id of some[0].lineIds) taken.add(id);
	const around = (line: Line): Nearby | undefined => {
		const near = nearby(wanted(line), after);
		return near.length
			? { count: near.length, cents: total(near.map((unit) => unit.cents)) }
			: undefined;
	};
	// What was recorded for lines that read the same, the newest first.
	const matched = new Map(data.matches.map((row) => [row.transactionId, row]));
	const earlier = new Map<string, { accountId: string; fundId: string }>();
	for (const line of data.transactions) {
		const key = `${line.cents > 0}/${habit(line.description)}`;
		const match = matched.get(line.id);
		const [other] = match?.other ?? [];
		if (
			match?.recorded &&
			match.recorded !== "transfer" &&
			match.other.length === 1 &&
			!earlier.has(key)
		)
			earlier.set(key, { ...other });
	}
	const suggestionFor = (line: Line, near?: Nearby): Suggestion => {
		const exact = clear.get(line.id);
		if (exact) return { kind: "match", candidate: exact, exact: true };
		const group = groups.get(line.id);
		if (group) return { kind: "group", ...group };
		const list = rest(line);
		const other = mirror(line);
		const transfer = (recorded: boolean): Suggestion | undefined =>
			other
				? {
						kind: "transfer",
						bankId: other.bankId,
						pair: other,
						recorded:
							recorded ||
							similar(other, data.book[other.bankId] ?? []).length > 0,
					}
				: undefined;
		const found = sets.get(line.id);
		if (found)
			return (isTransfer(line) && transfer(true)) || { kind: "set", ...found };
		if (list.length) {
			const moved = doubted(line, list) && transfer(true);
			if (moved) return moved;
			const first = leader(list);
			return first && (list.length === 1 || numbered(first) || first.named)
				? { kind: "match", candidate: first, exact: false }
				: { kind: "several", count: list.length };
		}
		// The bank says itself that it is a fee or interest.
		const as =
			line.cents < 0
				? /\bfees?\b|\b(service|maintenance|analysis|returned item) charge/i.test(
						line.description,
					) && ("fee" as const)
				: /\binterest\b|\bdividend\b|\bint (earned|paid|pymt)\b/i.test(
						line.description,
					) && ("interest" as const);
		const careful = (idea: Extract<Suggestion, { kind: "record" }>) =>
			near && !as ? ({ kind: "near", near, idea } as const) : idea;
		const rule = data.rules
			.filter((one) => applies(one, line))
			.sort((a, b) => b.wording.length - a.wording.length)[0];
		if (rule)
			return careful({
				kind: "record",
				as: "other",
				because: "rule",
				accountId: rule.accountId,
				fundId: rule.fundId,
				rule,
			});
		const moved = transfer(false);
		if (moved) return moved;
		const before = earlier.get(`${line.cents > 0}/${habit(line.description)}`);
		if (before)
			return careful({
				kind: "record",
				as: as || "other",
				because: "before",
				...before,
			});
		if (as) return { kind: "record", as, because: "words" };
		if (near) return { kind: "near", near };
		return { kind: "none" };
	};
	return {
		review: own
			.filter((line) => !line.pending && (isUndecided(line) || waits(line)))
			.map((line) => {
				if (isUndecided(line))
					return {
						line,
						suggestion: {
							kind: "copy",
							other: byId.get(line.candidateId ?? ""),
						},
					};
				const near = around(line);
				return { line, near, suggestion: suggestionFor(line, near) };
			}),
		// One that a posted line may have followed is part of that question.
		pending: own.filter(
			(line) =>
				line.pending &&
				!line.resolution &&
				!own.some(
					(other) => other.candidateId === line.id && isUndecided(other),
				),
		),
		aside: own.filter(
			(line) =>
				line.resolution === "excluded" || line.resolution === "duplicate",
		),
		done: own.filter(
			(line) => !line.pending && isOpen(line) && settled.has(line.id),
		),
	};
}
/** How the suggestions divide the lines that wait for an answer. */
export const kinds = {
	clear: "Clear matches",
	group: "Same amount and day",
	one: "One possible",
	several: "Several candidates",
	near: "Unmatched entries nearby",
	record: "To record",
	copy: "Possible copies",
	none: "Nothing found",
} as const;
export type Kind = keyof typeof kinds;
export function kindOf(suggestion: Suggestion): Kind {
	switch (suggestion.kind) {
		case "match":
			return suggestion.exact ? "clear" : "one";
		case "set":
			return suggestion.exact
				? "clear"
				: suggestion.sets.length > 1
					? "several"
					: "one";
		case "transfer":
			return "record";
		default:
			return suggestion.kind;
	}
}
/** What can be accepted together with others: a clear match or an equal pair. */
export const pairOf = ({ line, suggestion }: Reviewed): Pair | undefined =>
	suggestion.kind === "set" && suggestion.exact
		? { transactionId: line.id, lineIds: suggestion.sets[0].lineIds }
		: (suggestion.kind === "match" && suggestion.exact) ||
				suggestion.kind === "group"
			? { transactionId: line.id, lineIds: idsOf(suggestion.candidate) }
			: undefined;
/** Lines whose check number stands only in the bank's wording. */
export const unnumbered = (lines: Line[]) =>
	lines.filter(
		(line) =>
			!line.checkNumber && !line.pending && !isMerged(line) && saidCheck(line),
	);
/** Entries that are close enough to be recorded twice by mistake. */
export const similar = (line: Line, book: BookLine[]) =>
	suggest(asBankLine(line), book).filter(({ days }) => days <= nearDays);

/** The fund a bank account mostly holds. A transfer starts from it. */
export function usualFund(
	accountId: string,
	balances: { accountId: string; fundId: string; cents: number }[],
	funds: { id: string; kind: string; active: boolean }[],
) {
	const [most] = balances
		.filter((row) => row.accountId === accountId && row.cents)
		.sort((a, b) => Math.abs(b.cents) - Math.abs(a.cents));
	const active = funds.filter((fund) => fund.active);
	return (
		active.find((fund) => fund.id === most?.fundId) ??
		active.find((fund) => fund.kind === "operating") ??
		active[0]
	)?.id;
}
