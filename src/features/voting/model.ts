import { z } from "zod";

const line = z.string().trim().min(1).max(240);
const text = z.string().trim().min(1).max(2500);
const reference = z.uuid();
// Recorded ballots are kept here and can be traced. A secret ballot is run and
// counted outside the application, which keeps participation and one aggregate
// certificate and never a choice.
export const methods = ["recorded", "outside"] as const;
export type Method = (typeof methods)[number];
// Everything that can be said about one home in a contest counted outside. A
// fixed list, so that no field takes a choice by mistake.
export const reasons = [
	"identity checked",
	"ownership record checked",
	"authority confirmed",
	"authority disputed",
	"not entitled under the adopted rule",
	"standing confirmed",
	"signed paper on file",
	"withdrawn in writing",
	"lost or not delivered",
	"spoiled and handed back unread",
	"not used before online voting closed",
	"authority changed",
	"marked by mistake",
] as const;
export type Reason = (typeof reasons)[number];
export const channels = ["online", "paper", "in person"] as const;
export type Channel = (typeof channels)[number];
export const papers: Record<Channel, string> = {
	online: "Online credential",
	paper: "Paper ballot",
	"in person": "Paper ballot at the meeting",
};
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
		tie: z.enum(["runoff", "no decision", "chair"]),
		// Left out or "any": a balance has no effect. "review" holds homes with a
		// past-due amount for the registrar to decide.
		standing: z.enum(["any", "review"]).optional(),
		proxy: z.enum(["disabled", "verified", "substitution"]),
		joint: z.enum(["either", "designated"]),
		representatives: z.boolean(),
		channels: z.array(z.enum(channels)).min(1).max(3),
		authority: text,
	})
	.refine(
		(r) =>
			Date.parse(r.opens) < Date.parse(r.closes) &&
			new Set(r.channels).size === r.channels.length &&
			(r.electorate !== "board" || r.proxy === "disabled"),
	);
export type Rules = z.infer<typeof rules>;
export const ties: Record<Rules["tie"], string> = {
	runoff: "runoff",
	"no decision": "no decision",
	chair: "the chair records the decision",
};
export const question = z
	.strictObject({
		title: line,
		description: text,
		kind: z.enum(["election", "resolution", "choice"]),
		options: choices,
		seats: z.int().min(1),
		limit: z.int().min(1),
		// Each entitlement spreads seats × its votes freely among the nominees.
		cumulative: z.boolean().optional(),
	})
	.refine(
		(q) =>
			new Set(q.options.map((x) => x.name.toLowerCase())).size ===
				q.options.length &&
			q.options.every((x) => x.name.toLowerCase() !== "abstain") &&
			q.limit <= q.options.length &&
			q.seats <= q.options.length &&
			(!q.cumulative ||
				(q.kind === "election" && q.limit === q.options.length)) &&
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
export const noMinimum: Fraction = {
	numerator: 0,
	denominator: 1,
	comparison: "at least",
};
const isMinimum = (f: Fraction) =>
	f.numerator > 0 || f.comparison === "more than";
// The votes one ballot of an entitlement with this many votes can carry.
export const perBallot = (q: Question, votes = 1) =>
	(q.cumulative ? q.seats : q.limit) * votes;
// A cumulative election fills its seats by most votes, so a share of the
// ballots says nothing, and a tie is always somebody's recorded decision. What
// one home did on a ballot counted outside is unknown, so returning the ballot
// is what counts as taking part.
export const consistent = (x: {
	mode: Method;
	rules: Rules;
	question: Question;
}) =>
	(!x.question.cumulative ||
		(x.rules.tie === "chair" && !isMinimum(x.rules.threshold))) &&
	(x.mode === "recorded" || x.rules.abstentionCounts);
const contest = { id: reference };
const seat = { ...contest, seatId: reference };
// A recorded contest takes a note about one home. A contest counted outside
// takes a reason from the list.
const why = { note: text.optional(), reason: z.enum(reasons).optional() };
const count = z.int().min(0).max(1000000);
const batch = z.array(reference).min(1).max(5000);
export const maxVotes = 100;
const teller = z.strictObject({ name: line, role: line });
export const figures = z.strictObject({
	totals: z.array(count).min(2).max(40),
	issued: count,
	returned: count,
	// Returned ballots the tellers could not count, and those left blank or
	// marked as an abstention.
	spoiled: count,
	abstained: count,
});
export type Figures = z.infer<typeof figures>;
export const stages = [
	"draft",
	"review",
	"open",
	"locked",
	"certified",
	"void",
] as const;
export const input = z.discriminatedUnion("action", [
	z
		.strictObject({
			action: z.literal("draft"),
			meetingId: reference,
			replaces: reference.optional(),
			binding: z.boolean(),
			mode: z.enum(methods),
			rules,
			question,
		})
		.refine(consistent),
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
		...why,
	}),
	z.strictObject({
		action: z.literal("weigh"),
		...contest,
		seatIds: batch,
		votes: z.int().min(1).max(maxVotes),
	}),
	z.strictObject({
		action: z.literal("issue"),
		...contest,
		seatIds: batch,
		channel: z.enum(channels),
		// Voids the ballot each of these homes holds and links the new one to it.
		replaces: z.enum(reasons).optional(),
	}),
	z.strictObject({
		action: z.literal("return"),
		...contest,
		issueIds: batch,
		receivedOn: z.iso.date(),
	}),
	z.strictObject({
		action: z.literal("void issue"),
		...contest,
		issueIds: batch,
		reason: z.enum(reasons),
	}),
	z.strictObject({
		action: z.literal("certificate"),
		...contest,
		...figures.shape,
		tellers: z.array(teller).min(1).max(12),
		method: text,
		countedAt: z.iso.datetime(),
		evidenceId: reference,
		corrects: reference.optional(),
		note: text.optional(),
	}),
	z.strictObject({
		action: z.literal("confirm certificate"),
		...contest,
		certificateId: reference,
		checked: z.literal(true),
	}),
	z.strictObject({
		action: z.literal("reject certificate"),
		...contest,
		certificateId: reference,
		note: text,
	}),
	z.strictObject({
		action: z.literal("break tie"),
		...contest,
		chosen: z.array(line).min(1).max(40),
		decidedBy: line,
		note: text,
	}),
	z.strictObject({
		action: z.literal("grant"),
		...seat,
		// What the volunteer gave the owner, such as PROXY-K7Q42.
		code: line,
	}),
	z.strictObject({
		action: z.literal("accept"),
		...seat,
		proxyId: reference,
	}),
	z.strictObject({
		action: z.literal("revoke"),
		...seat,
		proxyId: reference,
		...why,
	}),
	z.strictObject({
		action: z.literal("paper proxy"),
		...seat,
		grantorId: reference,
		holder: line,
		delegateId: reference.optional(),
		receivedAt: z.iso.datetime(),
		evidenceId: reference.optional(),
		...why,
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
		...why,
	}),
	z.strictObject({
		action: z.literal("checkin"),
		...seat,
		authorityId: reference,
		...why,
	}),
	z.strictObject({
		action: z.literal("cast"),
		...seat,
		authorityId: reference,
		channel: z.enum(["online", "paper", "in person"]),
		confirmed: z.literal(true),
		label: line,
		// Cumulative: an option appears once for each vote it gets.
		choices: z
			.array(z.int().min(-1).max(39))
			.min(1)
			.max(40 * maxVotes),
		note: z.string().trim().max(500),
		// When a paper or in-person ballot reached the registrar.
		receivedAt: z.iso.datetime().optional(),
	}),
]);
export type Input = z.infer<typeof input>;
export function validSelection(q: Question, marks: number[], votes = 1) {
	return (
		marks.length > 0 &&
		marks.length <= (q.cumulative ? perBallot(q, votes) : q.limit) &&
		(q.cumulative || new Set(marks).size === marks.length) &&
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
type Total = { name: string; votes: number };
function outcome(r: Rules, q: Question, totals: Total[], base: number) {
	const ranked = [...totals]
		.filter((t) => t.votes > 0 && meets(r.threshold, t.votes, base))
		.sort((a, b) => b.votes - a.votes);
	const boundary = ranked[q.seats - 1]?.votes;
	const tied = !!boundary && ranked[q.seats]?.votes === boundary;
	return {
		totals,
		base,
		tie: tied
			? ranked.filter((t) => t.votes === boundary).map((t) => t.name)
			: [],
		winners: ranked
			.slice(0, q.seats)
			.filter((t) => !tied || t.votes !== boundary)
			.map((t) => t.name),
	};
}
const sum = (values: number[]) => values.reduce((a, b) => a + b, 0);
export function tally(
	r: Rules,
	q: Question,
	rows: (Participation & { choices: number[]; votes?: number })[],
) {
	const summary = turnout(r, rows);
	const weigh = (some: typeof rows) => sum(some.map((x) => x.votes ?? 1));
	const cast = rows.filter((x) => x.voted && !x.contested);
	const decisive = cast.filter((x) => !x.abstain);
	const totals = q.options.map((o, i) => ({
		name: o.name,
		votes: q.cumulative
			? sum(decisive.map((x) => x.choices.filter((c) => c === i).length))
			: weigh(decisive.filter((x) => x.choices.includes(i))),
	}));
	const found = outcome(
		r,
		q,
		totals,
		weigh(
			r.denominator === "eligible"
				? rows.filter((x) => !x.contested)
				: r.denominator === "participants"
					? cast
					: decisive,
		),
	);
	return {
		...summary,
		...found,
		abstentions: cast.length - decisive.length,
		winners: summary.quorum ? found.winners : [],
	};
}
export type Tally = ReturnType<typeof tally>;

// A certificate does not say which homes returned a spoiled or blank ballot, so
// a share of the ballots is known only if they all carry the same votes.
export const shareKnown = (
	r: Pick<Rules, "threshold" | "denominator">,
	votes: number[],
) =>
	!isMinimum(r.threshold) ||
	r.denominator === "eligible" ||
	new Set(votes).size < 2;
// Why a certificate cannot be right, or null. `votes` has the votes of every
// entitled home.
export function refusal(q: Question, votes: number[], f: Figures) {
	if (f.totals.length !== q.options.length)
		return "Enter a total for every option.";
	if (f.issued > votes.length)
		return `${f.issued} ballots issued is more than the ${votes.length} entitled.`;
	if (f.returned > f.issued)
		return `${f.returned} ballots returned is more than the ${f.issued} issued.`;
	const marked = f.returned - f.spoiled - f.abstained;
	if (marked < 0)
		return "Spoiled and blank ballots add up to more than the ballots returned.";
	// The most that so many ballots can carry, whichever homes they came from.
	const most = sum([...votes].sort((a, b) => b - a).slice(0, marked));
	const cast = sum(f.totals);
	if (cast > perBallot(q, most))
		return `${cast} votes is more than the ${perBallot(q, most)} that ${marked} marked ballots can carry.`;
	const high = f.totals.findIndex(
		(total) => total > (q.cumulative ? perBallot(q, most) : most),
	);
	if (high >= 0)
		return `${q.options[high].name} has more votes than ${marked} marked ballots can give.`;
	return null;
}
export function certified(
	r: Rules,
	q: Question,
	rows: (Participation & { votes: number })[],
	f: Figures,
): Tally {
	const summary = turnout(r, rows);
	const votes = rows.filter((x) => !x.contested).map((x) => x.votes);
	const each = votes[0] ?? 1;
	const base =
		r.denominator === "eligible"
			? sum(votes)
			: (f.returned -
					f.spoiled -
					(r.denominator === "decisive" ? f.abstained : 0)) *
				each;
	const totals = q.options.map((o, i) => ({
		name: o.name,
		votes: f.totals[i],
	}));
	const found = outcome(r, q, totals, base);
	return {
		...summary,
		...found,
		abstentions: f.abstained,
		winners: summary.quorum ? found.winners : [],
	};
}
// The identifier that stands for one online credential outside the application.
export const pseudonym = (issueId: string) =>
	`v-${issueId.replaceAll("-", "").slice(0, 10)}`;
// Who holds the positions once the chair decided a tie. The newest decision
// about exactly these tied options applies.
export function settled<T extends { tied: string[]; chosen: string[] }>(
	result: Pick<Tally, "winners" | "tie" | "quorum">,
	decisions: T[],
) {
	const key = (names: string[]) => JSON.stringify([...names].sort());
	const decision =
		result.quorum && result.tie.length
			? decisions.find((d) => key(d.tied) === key(result.tie))
			: undefined;
	return {
		decision,
		selected: [...result.winners, ...(decision?.chosen ?? [])],
		undecided: decision ? [] : result.tie,
	};
}
export type PublishedResult = {
	title: string;
	method: Method;
	binding: boolean;
	quorum: boolean;
	totals: { name: string; votes: number }[];
	selected: string[];
	undecided: string[];
};
export const resultLines = (r: PublishedResult) =>
	[
		`${r.binding ? "" : "Nonbinding poll. "}${r.method === "outside" ? "Secret ballot, counted outside the application" : "Recorded vote"}. ${r.quorum ? "Quorum met" : "No quorum"}.`,
		...r.totals.map((t) => `${t.name} · ${t.votes}`),
		`Selected · ${r.selected.join(", ") || "None"}`,
		...(r.undecided.length ? [`Tied · ${r.undecided.join(", ")}`] : []),
	].join("\n");
// Belenios counts one or nothing for each answer of a question whose ballots
// are never opened one by one. Cumulative votes fit as one answer for each vote
// a nominee can get. The tellers add the rows of a nominee up again.
export function answerSheet(q: Question) {
	const copies = q.cumulative ? q.seats : 1;
	return {
		most: q.cumulative ? q.seats : q.limit,
		answers: q.options.flatMap((option) =>
			Array.from({ length: copies }, (_, i) =>
				copies > 1 ? `${option.name}, vote ${i + 1}` : option.name,
			),
		),
		totals: (rows: number[]) =>
			q.options.map((_, i) => sum(rows.slice(i * copies, i * copies + copies))),
	};
}
