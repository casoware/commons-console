import { z } from "zod";

const line = z.string().trim().min(1).max(240);
const text = z.string().trim().min(1).max(2500);
const reference = z.uuid();
const choices = z
	.array(z.strictObject({ name: line, biography: z.string().trim().max(2000) }))
	.min(2)
	.max(40);
// An approval threshold is an exact share, compared in whole numbers.
export const fraction = z
	.strictObject({
		numerator: z.int().min(0).max(10000),
		denominator: z.int().min(1).max(10000),
		comparison: z.enum(["at least", "more than"]),
	})
	.refine(
		(f) =>
			f.numerator < f.denominator ||
			(f.comparison === "at least" && f.numerator === f.denominator),
	);
export type Fraction = z.infer<typeof fraction>;
export const thresholds: { name: string; rule: Fraction }[] = [
	{
		name: "Majority",
		rule: { numerator: 1, denominator: 2, comparison: "more than" },
	},
	{
		name: "Two thirds",
		rule: { numerator: 2, denominator: 3, comparison: "at least" },
	},
	{
		name: "Three quarters",
		rule: { numerator: 3, denominator: 4, comparison: "at least" },
	},
	{
		name: "No minimum",
		rule: { numerator: 0, denominator: 1, comparison: "at least" },
	},
];
export const named = (f: Fraction) =>
	thresholds.find(
		({ rule }) =>
			rule.comparison === f.comparison &&
			rule.numerator * f.denominator === f.numerator * rule.denominator,
	);
export function meets(f: Fraction, votes: number, base: number) {
	const left = votes * f.denominator,
		right = base * f.numerator;
	return f.comparison === "more than" ? left > right : left >= right;
}
export const bases = {
	eligible: "all eligible entitlements",
	participants: "all ballots cast, abstentions included",
	decisive: "ballots cast, abstentions excluded",
} as const;
export function describeThreshold(r: Pick<Rules, "threshold" | "denominator">) {
	const { numerator, denominator, comparison } = r.threshold;
	const name = named(r.threshold)?.name;
	return numerator === 0 && comparison === "at least"
		? "No minimum share"
		: `${name ? `${name}: ` : ""}${comparison} ${numerator}/${denominator} of ${bases[r.denominator]}`;
}
export const rules = z
	.strictObject({
		electorate: z.enum(["membership", "board"]),
		cutoff: z.iso.date(),
		opens: z.iso.datetime(),
		closes: z.iso.datetime(),
		quorum: z.int().min(1).max(100000),
		presence: z.enum(["participation", "checked in", "either"]),
		abstentionCounts: z.boolean(),
		threshold: fraction,
		denominator: z.enum(["eligible", "participants", "decisive"]),
		tie: z.enum(["runoff", "no decision"]),
		proxy: z.enum(["disabled", "verified", "substitution"]),
		joint: z.enum(["either", "designated"]),
		representatives: z.boolean(),
		channels: z
			.array(z.enum(["online", "paper", "in person"]))
			.min(1)
			.max(3),
		authority: text,
	})
	.refine(
		(r) =>
			Date.parse(r.opens) < Date.parse(r.closes) &&
			new Set(r.channels).size === r.channels.length &&
			(r.electorate !== "board" || r.proxy === "disabled"),
	);
export type Rules = z.infer<typeof rules>;
export const question = z
	.strictObject({
		title: line,
		description: text,
		kind: z.enum(["election", "resolution", "choice"]),
		options: choices,
		seats: z.int().min(1),
		limit: z.int().min(1),
	})
	.refine(
		(q) =>
			new Set(q.options.map((x) => x.name.toLowerCase())).size ===
				q.options.length &&
			q.options.every((x) => x.name.toLowerCase() !== "abstain") &&
			q.limit <= q.options.length &&
			q.seats <= q.options.length &&
			(q.kind === "election"
				? q.options.every((x) => x.biography.trim())
				: q.seats === 1) &&
			(q.kind !== "resolution" ||
				(q.limit === 1 &&
					q.options.length === 2 &&
					q.options[0].name === "Yes" &&
					q.options[1].name === "No")),
	);
export type Question = z.infer<typeof question>;
const contest = { id: reference };
const seat = { ...contest, seatId: reference };
export const stages = [
	"draft",
	"review",
	"open",
	"locked",
	"certified",
	"void",
] as const;
export const input = z.discriminatedUnion("action", [
	z.strictObject({
		action: z.literal("draft"),
		meetingId: reference,
		replaces: reference.optional(),
		binding: z.boolean(),
		mode: z.literal("recorded"),
		rules,
		question,
	}),
	z.strictObject({
		action: z.enum(["snapshot", "approve", "lock", "count", "enroll"]),
		...contest,
	}),
	z.strictObject({
		action: z.enum(["certify", "void"]),
		...contest,
		note: text,
	}),
	z.strictObject({
		action: z.literal("decide"),
		...seat,
		decision: z.enum(["eligible", "excluded", "contested"]),
		designated: reference.optional(),
		note: text,
	}),
	z.strictObject({ action: z.literal("grant"), ...seat, code: reference }),
	z.strictObject({
		action: z.literal("accept"),
		...seat,
		proxyId: reference,
	}),
	z.strictObject({
		action: z.literal("revoke"),
		...seat,
		proxyId: reference,
		note: text.optional(),
	}),
	z.strictObject({
		action: z.literal("paper proxy"),
		...seat,
		grantorId: reference,
		holder: line,
		delegateId: reference.optional(),
		receivedAt: z.iso.datetime(),
		evidenceId: reference.optional(),
		note: text,
	}),
	z.strictObject({
		action: z.literal("void ballot"),
		...seat,
		entryId: reference,
		note: text,
	}),
	z.strictObject({
		action: z.literal("verify"),
		...seat,
		proxyId: reference,
		note: text,
	}),
	z.strictObject({
		action: z.literal("checkin"),
		...seat,
		authorityId: reference,
		note: text,
	}),
	z.strictObject({
		action: z.literal("cast"),
		...seat,
		authorityId: reference,
		channel: z.enum(["online", "paper", "in person"]),
		confirmed: z.literal(true),
		label: line,
		choices: z.array(z.int().min(-1).max(39)).min(1).max(40),
		note: z.string().trim().max(500),
		// When a paper or in-person ballot reached the registrar.
		receivedAt: z.iso.datetime().optional(),
	}),
]);
export type Input = z.infer<typeof input>;
export function validSelection(q: Question, marks: number[]) {
	return (
		marks.length > 0 &&
		marks.length <= q.limit &&
		new Set(marks).size === marks.length &&
		marks.every((m) =>
			m === -1 ? marks.length === 1 : m >= 0 && m < q.options.length,
		)
	);
}
export type Participation = {
	voted: boolean;
	abstain: boolean;
	present: boolean;
	contested: boolean;
};
export function turnout(r: Rules, rows: Participation[]) {
	const confirmed = rows.filter((x) => !x.contested);
	const represented = confirmed.filter(
		(x) =>
			(r.presence !== "participation" && x.present) ||
			(r.presence !== "checked in" &&
				x.voted &&
				(r.abstentionCounts || !x.abstain)),
	).length;
	return {
		eligible: confirmed.length,
		contested: rows.length - confirmed.length,
		checkedIn: confirmed.filter((x) => x.present).length,
		voted: confirmed.filter((x) => x.voted).length,
		represented,
		quorum: represented >= r.quorum,
	};
}
export function tally(
	r: Rules,
	q: Question,
	rows: (Participation & { choices: number[] })[],
) {
	const summary = turnout(r, rows);
	const cast = rows.filter((x) => x.voted && !x.contested);
	const abstentions = cast.filter((x) => x.abstain).length;
	const base =
		r.denominator === "eligible"
			? summary.eligible
			: r.denominator === "participants"
				? cast.length
				: cast.length - abstentions;
	const totals = q.options.map((o, i) => ({
		name: o.name,
		votes: cast.filter((x) => x.choices.includes(i)).length,
	}));
	const ranked = [...totals]
		.filter((t) => t.votes > 0 && meets(r.threshold, t.votes, base))
		.sort((a, b) => b.votes - a.votes);
	const boundary = ranked[q.seats - 1]?.votes;
	const tied = !!boundary && ranked[q.seats]?.votes === boundary;
	const winners = ranked
		.slice(0, q.seats)
		.filter((t) => !tied || t.votes !== boundary)
		.map((t) => t.name);
	return {
		...summary,
		totals,
		abstentions,
		base,
		tie: tied
			? ranked.filter((t) => t.votes === boundary).map((t) => t.name)
			: [],
		winners: summary.quorum ? winners : [],
	};
}
export type Tally = ReturnType<typeof tally>;
