// What to do with a bank line: a suggestion with its reason. It only suggests.
// Somebody accepts it, and the server checks it again.
import { dayDistance } from "#/features/payments/model";
import {
	type BankLine,
	type BookLine,
	suggest,
} from "#/features/reports/model";
import type { Finance } from "./finance";
import {
	checkOf,
	isOpen,
	isUndecided,
	nearDays,
	pairDays,
	plainText,
} from "./statements";

export type Line = Finance["transactions"][number];
export type Rule = Finance["rules"][number];
export type Candidate = ReturnType<typeof suggest>[number];
export type Suggestion =
	// Perhaps a copy of a line that is here.
	| { kind: "copy"; other?: Line }
	// `exact` when nothing else could be meant, so that many can be accepted.
	| { kind: "match"; candidate: Candidate; exact: boolean }
	| { kind: "several"; count: number }
	| { kind: "transfer"; bankId: string; pair: Line }
	| {
			kind: "record";
			as: "fee" | "interest" | "other";
			because: "rule" | "before" | "words";
			accountId?: string;
			fundId?: string;
			rule?: Rule;
			before?: string;
	  }
	| { kind: "none" };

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
const telling = ({ reasons }: Candidate) =>
	reasons.some((reason) => reason !== "Date" && reason !== "Split");

type Books = Pick<
	Finance,
	"transactions" | "matches" | "payouts" | "book" | "rules" | "banks"
>;
export type Reviewed = { line: Line; suggestion: Suggestion };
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
			// Its own number leaves the others out.
			const numbered = list.filter(({ reasons }) => reasons.includes("Check"));
			return [line.id, numbered.length ? numbered : list];
		}),
	);
	// How many open lines an entry could belong to. More than one is a choice.
	const wanted = new Map<string, number>();
	for (const list of offers.values())
		for (const { lines } of list)
			for (const { id } of lines) wanted.set(id, (wanted.get(id) ?? 0) + 1);
	// The other side of a transfer: one line, for which this is the only one.
	const mirrors = (line: Line) =>
		data.transactions.filter(
			(other) =>
				other.bankId !== line.bankId &&
				other.cents === -line.cents &&
				waits(other) &&
				Math.abs(dayDistance(other.occurredOn, line.occurredOn)) <= pairDays,
		);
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
	const suggestionFor = (line: Line): Suggestion => {
		const list = offers.get(line.id) ?? [];
		if (list.length) {
			const [first] = list;
			const told = list.filter(telling);
			const near = Math.abs(first.days) <= pairDays;
			if (list.length === 1)
				return {
					kind: "match",
					candidate: first,
					exact:
						first.lines.every(({ id }) => wanted.get(id) === 1) &&
						(near || telling(first)),
				};
			if (told.length === 1)
				return { kind: "match", candidate: told[0], exact: false };
			return { kind: "several", count: list.length };
		}
		const rule = data.rules
			.filter((one) => applies(one, line))
			.sort((a, b) => b.wording.length - a.wording.length)[0];
		if (rule)
			return {
				kind: "record",
				as: "other",
				because: "rule",
				accountId: rule.accountId,
				fundId: rule.fundId,
				rule,
			};
		const pairs = mirrors(line);
		if (pairs.length === 1 && mirrors(pairs[0]).length === 1)
			return { kind: "transfer", bankId: pairs[0].bankId, pair: pairs[0] };
		const before = earlier.get(`${line.cents > 0}/${habit(line.description)}`);
		const as =
			line.cents < 0
				? /\bfees?\b|\b(service|maintenance|analysis|returned item) charge/i.test(
						line.description,
					) && ("fee" as const)
				: /\binterest\b|\bdividend\b|\bint (earned|paid|pymt)\b/i.test(
						line.description,
					) && ("interest" as const);
		if (before)
			return {
				kind: "record",
				as: as || "other",
				because: "before",
				...before,
			};
		if (as) return { kind: "record", as, because: "words" };
		return { kind: "none" };
	};
	return {
		review: own
			.filter((line) => !line.pending && (isUndecided(line) || waits(line)))
			.map((line) => ({
				line,
				suggestion: isUndecided(line)
					? { kind: "copy", other: byId.get(line.candidateId ?? "") }
					: suggestionFor(line),
			})),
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
