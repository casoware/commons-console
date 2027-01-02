// The billing cycle: when a statement or a reminder goes out, and what it says.
import { z } from "zod";
import type { Block } from "#/lib/letter.server";
import { formatAmount } from "../accounting/journal";

const day = z.iso.date();
export const messageLimit = 1500;
const count = (max: number) => z.int().min(1).max(max).nullable();
/** With nothing set, nothing is sent. */
export const cycleSettings = z
	.strictObject({
		// The day of the month, or the day on which installments are due.
		on: z.union([z.int().min(1).max(31), z.literal("due")]).nullable(),
		homes: z.enum(["open", "all"]).nullable(),
		// Days before a due date.
		lead: count(90),
		// A reminder also goes by post to people who chose no email.
		post: z.boolean(),
		// Days after which printing is asked for again.
		again: count(60),
		// Who is asked to print. Without a choice, everybody who may send bills.
		people: z.array(z.string().max(100)).max(50),
		statement: z.string().trim().max(messageLimit),
		reminder: z.string().trim().max(messageLimit),
	})
	.refine((settings) => !settings.on || settings.homes);
export type CycleSettings = z.infer<typeof cycleSettings>;
export const noCycle: CycleSettings = {
	on: null,
	homes: null,
	lead: null,
	post: false,
	again: null,
	people: [],
	statement: "",
	reminder: "",
};

export const cycleKinds = {
	statement: "Statements",
	reminder: "Reminders",
} as const;
export type CycleKind = keyof typeof cycleKinds;
const which = { kind: z.enum(["statement", "reminder"]), day };
const reason = z.string().trim().min(1).max(300);
export const cycleAction = z.discriminatedUnion("action", [
	z.strictObject({
		action: z.literal("settings"),
		revision: z.int().nonnegative(),
		settings: cycleSettings,
	}),
	z.strictObject({ action: z.literal("run"), ...which, reason }),
	z.strictObject({ action: z.literal("skip"), ...which, reason }),
	z.strictObject({ action: z.literal("resume"), id: z.uuid() }),
	z.strictObject({ action: z.literal("mailed"), id: z.uuid(), on: day }),
	z.strictObject({ action: z.literal("again"), id: z.uuid() }),
]);
export type CycleAction = z.infer<typeof cycleAction>;

/** How one home gets a statement or a reminder, and how far that is. */
export const itemStates = {
	queued: "Waiting to send",
	uncertain: "Delivery uncertain",
	accepted: "Emailed",
	rejected: "Email failed",
	restricted: "Held, mail is limited",
	print: "To print and mail",
	mailed: "Mailed",
	settled: "Not needed any more",
	replaced: "Replaced by a later one",
	none: "No email, not reminded",
	unreachable: "No usable address",
} as const;
export type ItemState = keyof typeof itemStates;

const iso = (time: number) => new Date(time).toISOString().slice(0, 10);
/** That day of a month, or its last day if the month is shorter. */
const inMonth = (year: number, month: number, on: number) =>
	iso(
		Date.UTC(
			year,
			month,
			Math.min(on, new Date(Date.UTC(year, month + 1, 0)).getUTCDate()),
		),
	);
/** The first cycle day after a day. */
export function cycleAfter(
	on: CycleSettings["on"],
	after: string,
	dues: readonly string[],
) {
	if (!on) return null;
	if (on === "due") return dues.filter((due) => due > after).sort()[0] ?? null;
	const from = new Date(after);
	const [year, month] = [from.getUTCFullYear(), from.getUTCMonth()];
	return (
		[0, 1].map((n) => inMonth(year, month + n, on)).find((at) => at > after) ??
		null
	);
}
/** The last cycle day after `since`, up to and including today. */
export function cycleDue(
	on: CycleSettings["on"],
	since: string,
	today: string,
	dues: readonly string[],
) {
	let found: string | null = null;
	for (
		let at = cycleAfter(on, since, dues);
		at && at <= today;
		at = cycleAfter(on, at, dues)
	)
		found = at;
	return found;
}

/** An installment as "March 1, 2027", for people who get a letter. */
export const longDay = (on: string) =>
	new Date(on).toLocaleDateString("en-US", {
		timeZone: "UTC",
		dateStyle: "long",
	});

export type Line = { on: string; text: string; cents: number };
export type Open = {
	invoiceId: string;
	position: number;
	number: string;
	what: string;
	dueOn: string;
	cents: number;
};
/** What a statement or a reminder says. Kept as it went out. */
export type CycleData = {
	association: string;
	home: string;
	name: string;
	address: string | null;
	on: string;
	message: string;
	// Since the last statement that reached them. Empty on a reminder.
	since: string | null;
	opening: number;
	lines: Line[];
	balance: number;
	// What is open, what is asked in all, and which part of it by when.
	open: Open[];
	credit: number;
	processing: number;
	due: number;
	parts: { cents: number; by: string | null }[];
	pay: string;
	// The invoice amounts, payments and credits a later statement does not repeat.
	seen?: string[];
};

export const defaultMessages = {
	statement: "This is the statement of your account for {home}.",
	reminder: "A payment for {home} is due on {date}.",
};
export const fill = (
	text: string,
	values: Record<"home" | "date" | "amount" | "association", string>,
) =>
	text.replace(
		/\{(home|date|amount|association)\}/g,
		(_, key: keyof typeof values) => values[key],
	);

/** The parts of a statement or a reminder, for the letter and for the email. */
export function cycleBlocks(kind: CycleKind, data: CycleData): Block[] {
	const open = data.open.map((part) => [
		longDay(part.dueOn),
		`${part.what} · ${part.number}`,
		formatAmount(part.cents),
	]);
	const notes = [
		data.credit > 0 &&
			`Your account has a credit of ${formatAmount(data.credit)}. It is taken off the amounts on this page.`,
		data.processing > 0 &&
			`An online payment of ${formatAmount(data.processing)} is being processed. Do not pay it again.`,
	].filter(Boolean);
	return [
		{ text: data.message },
		...(kind === "statement"
			? [
					{
						heading: data.since
							? `Since the statement of ${longDay(data.since)}`
							: "Your account",
						rows: [
							...(data.since || data.opening
								? [
										[
											data.since ? longDay(data.since) : "",
											data.since ? "Balance then" : "Balance from before",
											formatAmount(data.opening),
										],
									]
								: []),
							...data.lines.map((line) => [
								longDay(line.on),
								line.text,
								formatAmount(line.cents),
							]),
							["", "Balance now", formatAmount(data.balance)],
						],
					},
				]
			: []),
		...(open.length
			? [{ heading: kind === "statement" ? "Open now" : "Due", rows: open }]
			: []),
		...(notes.length ? [{ text: notes.join("\n") }] : []),
		data.due > 0
			? {
					heading: `Please pay ${data.parts
						.map(
							({ cents, by }) =>
								`${formatAmount(cents)} ${by ? `by ${longDay(by)}` : "now"}`,
						)
						.join(" and ")}`,
					text: data.pay,
				}
			: { heading: "Nothing to pay now" },
	];
}
export const asText = (blocks: Block[]) =>
	blocks
		.map(({ heading, text, rows }) =>
			[
				heading,
				text,
				...(rows ?? []).map((row) => row.filter(Boolean).join(" · ")),
			]
				.filter(Boolean)
				.join("\n"),
		)
		.join("\n\n");
