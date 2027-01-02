import { z } from "zod";
import { plainText } from "./statements";

export const feedAction = z.discriminatedUnion("operation", [
	z.strictObject({
		operation: z.literal("connect"),
		setup: z.string().trim().min(1).max(4096),
		startedOn: z.iso.date(),
		connectionId: z.uuid().nullable(),
	}),
	// Read the list of accounts again. Needs no new setup token.
	z.strictObject({ operation: z.literal("read"), connectionId: z.uuid() }),
	z.strictObject({
		operation: z.literal("map"),
		connectionId: z.uuid(),
		mapped: z.record(z.uuid(), z.uuid()),
		daily: z.boolean(),
	}),
	z.strictObject({ operation: z.literal("sync"), connectionId: z.uuid() }),
	// Set aside lines from before the first day, which the feed should not have
	// brought.
	z.strictObject({
		operation: z.literal("trim"),
		connectionId: z.uuid(),
		transactionIds: z.array(z.uuid()).min(1).max(10000),
	}),
	z.strictObject({
		operation: z.literal("disconnect"),
		connectionId: z.uuid(),
		// The name that the screen asks for, typed by hand.
		confirmation: z.string().trim().max(200),
	}),
]);
export type FeedAction = z.infer<typeof feedAction>;

// Attention: the feed answered, and the bank or SimpleFIN asks for something.
export type FeedFailure = "reconnect" | "unavailable" | "attention";
export type FeedNotice = {
	text: string;
	// The person has to sign in or confirm something at the bank.
	atBank: boolean;
	// The account it is about, if the feed says so.
	key?: string;
};
/** A refresh: when, whether somebody asked for it, and how often it asked. */
export type FeedRequest = { at: string; manual: boolean; asked: number };
/**
 * The provider expects 24 requests a day at most, and shuts a connection off
 * that keeps asking for more. The automatic refresh needs a few of them, so
 * somebody can ask for six, and for one an hour once the feed is up to date.
 */
export const feedLimits = { provider: 24, manual: 6, apart: 60 };
const hour = 3600000;
/**
 * What the last day used of the limits, and when somebody may ask again. A feed
 * that is behind reads a month at a time, so it need not wait in between.
 */
export function feedUse(
	requests: FeedRequest[],
	behind: boolean,
	now = Date.now(),
	limits = feedLimits,
) {
	const recent = requests.filter(({ at }) => Date.parse(at) > now - 24 * hour);
	const manual = recent.filter((one) => one.manual);
	const used = recent.reduce((n, one) => n + one.asked, 0);
	const after = (one: FeedRequest | undefined, wait: number) =>
		one ? Date.parse(one.at) + wait : 0;
	const next = Math.max(
		used >= limits.provider ? after(recent[0], 24 * hour) : 0,
		manual.length >= limits.manual
			? after(manual[manual.length - limits.manual], 24 * hour)
			: 0,
		behind ? 0 : after(manual.at(-1), limits.apart * 60000),
	);
	return {
		used,
		manual: manual.length,
		next: next > now ? new Date(next) : null,
		automatic: requests.filter((one) => !one.manual).at(-1)?.at ?? null,
	};
}

export const feedStates = {
	working: "Working",
	attention: "Needs attention",
	atBank: "Needs attention at the bank",
	reconnect: "Reconnect needed",
	unavailable: "Unreachable",
} as const;
export const feedState = (
	failure: FeedFailure | null,
	notices: FeedNotice[],
): keyof typeof feedStates =>
	failure === "attention"
		? notices.some((notice) => notice.atBank)
			? "atBank"
			: "attention"
		: (failure ?? "working");

export const exceptionReasons = {
	zero: "A bank memo of $0.00. It moves no money, so there is nothing to match or record.",
	amount: "The amount is not a dollar amount in whole cents.",
	date: "The line has no usable date.",
	repeated: "The feed lists this transaction ID twice with different details.",
	unreadable: "The line is incomplete.",
} as const;
export type ExceptionReason = keyof typeof exceptionReasons;

export type FeedChoice = {
	key: string;
	name: string;
	institution?: string;
	cents?: number;
	reportedOn?: string;
};
type Register = {
	id: string;
	name: string;
	kind: "checking" | "savings";
	institution: string | null;
	lastDigits: string | null;
};

/** The digits a bank puts at the end of an account name, such as "(4321)". */
export const nameDigits = (name: string) =>
	/(?:^|\D)(\d{3,})[\s).\]]*$/.exec(name)?.[1].slice(-4);
const sameDigits = (a: string, b: string) => a.endsWith(b) || b.endsWith(a);
/** The register names other digits than the account of the feed. */
export const digitsDiffer = (choice: FeedChoice, bank: Register) => {
	const digits = nameDigits(choice.name);
	return !!digits && !!bank.lastDigits && !sameDigits(digits, bank.lastDigits);
};
const sameBank = (a = "", b = "") => {
	const [left, right] = [plainText(a), plainText(b)];
	return !!left && !!right && (left.includes(right) || right.includes(left));
};

/**
 * The register each account of the feed appears to be, and why. Only a clear
 * answer is offered: the last digits agree, or the bank and the account type
 * do, and no other account or register fits as well. A person confirms it.
 */
export function suggestMapping(choices: FeedChoice[], banks: Register[]) {
	const pairs = choices.flatMap((choice) =>
		banks.flatMap((bank) => {
			if (digitsDiffer(choice, bank)) return [];
			const digits = !!nameDigits(choice.name) && !!bank.lastDigits;
			const institution = sameBank(choice.institution, bank.institution ?? "");
			const kind = (
				bank.kind === "checking" ? /\bche(ck|que)/i : /\bsav/i
			).test(choice.name);
			if (!digits && !(institution && kind)) return [];
			return [
				{
					key: choice.key,
					bankId: bank.id,
					score: Number(digits) * 4 + Number(institution) * 2 + Number(kind),
					why: [
						digits && `ends in ${bank.lastDigits}`,
						institution && "same bank",
						kind && `looks like ${bank.kind}`,
					]
						.filter(Boolean)
						.join(", "),
				},
			];
		}),
	);
	return new Map(
		pairs
			.filter((pair) =>
				pairs.every(
					(other) =>
						other === pair ||
						(other.key !== pair.key && other.bankId !== pair.bankId) ||
						other.score < pair.score,
				),
			)
			.map(({ key, bankId, why }) => [key, { bankId, why }]),
	);
}
