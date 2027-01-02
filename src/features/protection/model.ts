import { z } from "zod";

const quarter = 15 * 60;
const day = 24 * 60 * 60;
// Each limit counts one thing for one subject: the address a request came
// from, an account, an email address or a form. Everybody in one building can
// share one address, so those limits are wide.
export const rules = {
	signIn: {
		label: "Sign-in steps from one network",
		hint: "Passwords, codes, recovery and address confirmation",
		start: 300,
		min: 10,
		max: 5000,
		seconds: quarter,
	},
	mail: {
		label: "Sign-in messages asked for from one network",
		hint: "Messages to sign in with or to choose a password, to any address",
		start: 60,
		min: 5,
		max: 2000,
		seconds: quarter,
	},
	account: {
		label: "Wrong passwords or codes for one account",
		hint: "Counted the same for an address that has no account",
		start: 10,
		min: 3,
		max: 100,
		seconds: quarter,
	},
	inbox: {
		label: "Messages to one email address",
		hint: "Sign-in messages, and receipts for forms sent without signing in",
		start: 6,
		min: 2,
		max: 50,
		seconds: quarter,
	},
	form: {
		label: "Forms sent from one network, or by one account",
		hint: "",
		start: 20,
		min: 2,
		max: 1000,
		seconds: quarter,
	},
	daily: {
		label: "Submissions of one form without signing in",
		hint: "The form then asks visitors to come back. People who sign in can go on",
		start: 200,
		min: 5,
		max: 10000,
		seconds: day,
	},
	lookup: {
		label: "Searches and opened forms from one network",
		hint: "Document search, opening a form, and private links",
		start: 300,
		min: 30,
		max: 10000,
		seconds: quarter,
	},
	download: {
		label: "Files opened from one network without signing in",
		hint: "Public documents, meeting files and pictures",
		start: 900,
		min: 100,
		max: 50000,
		seconds: quarter,
	},
	upload: {
		label: "Files added by one account",
		hint: "Documents and pictures, up to 16 MiB each",
		start: 300,
		min: 20,
		max: 5000,
		seconds: quarter,
	},
} satisfies Record<
	string,
	{
		label: string;
		hint: string;
		start: number;
		min: number;
		max: number;
		seconds: number;
	}
>;
export type Rule = keyof typeof rules;
export const ruleNames = Object.keys(rules) as Rule[];
export type Limits = Record<Rule, number>;
/** What a limit counts over, in words. */
export const period = (rule: Rule) =>
	rules[rule].seconds === day ? "in 24 hours" : "in 15 minutes";

// A stored number outside the bounds, from an earlier version, is ignored.
export const limitsOf = (stored: Partial<Record<string, number>> | null) =>
	Object.fromEntries(
		ruleNames.map((rule) => {
			const { start, min, max } = rules[rule];
			const value = stored?.[rule];
			return [
				rule,
				typeof value === "number" &&
				Number.isInteger(value) &&
				value >= min &&
				value <= max
					? value
					: start,
			];
		}),
	) as Limits;

export const limitsInput = z.strictObject({
	revision: z.int().nonnegative(),
	limits: z.strictObject(
		Object.fromEntries(
			ruleNames.map((rule) => [
				rule,
				z.int().min(rules[rule].min).max(rules[rule].max),
			]),
		) as Record<Rule, z.ZodInt>,
	),
});
export type LimitsInput = z.input<typeof limitsInput>;

/** One text for every limit. It never says what was counted. */
export function waitText(seconds: number) {
	const minutes = Math.max(1, Math.ceil(seconds / 60));
	return `Too many requests. Wait ${minutes === 1 ? "a minute" : minutes > 90 ? `${Math.ceil(minutes / 60)} hours` : `${minutes} minutes`} and try again.`;
}
/** What to tell somebody when a server function answered with a limit. */
export function limitText(error: unknown) {
	if (!(error instanceof Response) || error.status !== 429) return undefined;
	const wait = Number(error.headers.get("Retry-After"));
	return waitText(Number.isFinite(wait) ? wait : quarter);
}
