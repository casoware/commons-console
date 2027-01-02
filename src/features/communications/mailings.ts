// The mailings that the application prepares by itself: the notice of a meeting
// on a postcard, and the annual letter with financial statements.
import { z } from "zod";

export const mailingKinds = {
	meeting: "Meeting notice",
	update: "Annual update",
} as const;
export type MailingKind = keyof typeof mailingKinds;

/** In points. The long side is the width. */
export const cardSizes = {
	"6x4.25": { label: "6 × 4.25 in", width: 432, height: 306 },
	"9x6": { label: "9 × 6 in", width: 648, height: 432 },
} as const;
export type CardSize = keyof typeof cardSizes;
/** Where the address starts, in inches from the left and the top of the paper. */
export type Place = { left: number; top: number };
/**
 * What the address may take up, in inches. It stays clear of the sender above
 * it, and on a card of the strip at the bottom that the post prints on.
 */
export const addressBox = { width: 3.25, height: 1 };
type Room = { least: Place; most: Place; usual: Place };
export const cardRoom: Record<CardSize, Room> = {
	"6x4.25": {
		least: { left: 0.25, top: 1.4 },
		most: { left: 2.5, top: 2.6 },
		usual: { left: 2.5, top: 2 },
	},
	"9x6": {
		least: { left: 0.25, top: 1.4 },
		most: { left: 5.5, top: 4.35 },
		usual: { left: 4.5, top: 2.75 },
	},
};
// The usual place shows in the window of a No. 10 envelope.
export const letterRoom: Room = {
	least: { left: 0.5, top: 1.7 },
	most: { left: 4.5, top: 2.8 },
	usual: { left: 1, top: 2.5 },
};
export const fits = ({ least, most }: Room, { left, top }: Place) =>
	left >= least.left &&
	left <= most.left &&
	top >= least.top &&
	top <= most.top;

export const enclosures = {
	balance: "Balance sheet",
	income: "Income and expenses",
	budget: "Budget against actual",
	cash: "Statement of cash flows",
	reserve: "Reserve fund activity",
	owed: "Owed by owners, totals by age",
} as const;
export type Enclosure = keyof typeof enclosures;
export const periods = {
	"last-year": "The last fiscal year",
	"this-year": "This fiscal year through the last full month",
} as const;
export type Period = keyof typeof periods;

const count = (max: number) => z.int().min(1).max(max).nullable();
const shared = {
	// Days ahead on which the text is there to check. Without, it goes directly.
	draft: count(90),
	// Days after which printing is asked for again.
	again: count(60),
	// Who is told. Without a choice, everybody who may send announcements.
	people: z.array(z.string().max(100)).max(50),
	// Every home, or only owners whom no email reaches.
	post: z.enum(["all", "rest"]).nullable(),
	// Without one, the usual place.
	address: z.strictObject({ left: z.number(), top: z.number() }).nullable(),
};
export const textLimit = { meeting: 400, update: 6000 } as const;
const fields = z.discriminatedUnion("kind", [
	z.strictObject({
		kind: z.literal("meeting"),
		...shared,
		// Days before the meeting.
		days: count(365),
		size: z.enum(["6x4.25", "9x6"]).nullable(),
		text: z.string().trim().max(textLimit.meeting),
	}),
	z.strictObject({
		kind: z.literal("update"),
		...shared,
		// A day of the year as "04-15", or days before the annual meeting.
		on: z
			.string()
			.regex(/^\d\d-\d\d$/)
			.refine((on) => z.iso.date().safeParse(`2028-${on}`).success)
			.nullable(),
		days: count(365),
		title: z
			.string()
			.trim()
			.max(120)
			.regex(/^[^\r\n]*$/),
		text: z.string().trim().max(textLimit.update),
		statements: z.array(z.enum(Object.keys(enclosures) as Enclosure[])).max(6),
		period: z.enum(["last-year", "this-year"]).nullable(),
		// Each letter starts on a new sheet.
		duplex: z.boolean(),
	}),
]);
export type MailingSettings = z.infer<typeof fields>;
export type SettingsOf<K extends MailingKind> = Extract<
	MailingSettings,
	{ kind: K }
>;
/** With no day set, nothing goes out. */
export const mailingSettings = fields
	.refine(
		(settings) => !isOn(settings) || settings.post,
		"Choose who gets it by post.",
	)
	.refine(
		(settings) =>
			settings.kind !== "meeting" || !settings.days || settings.size,
		"Choose the size of the card.",
	)
	.refine(
		(settings) => settings.kind !== "update" || !(settings.on && settings.days),
		"Choose a day of the year or days before the meeting, not both.",
	)
	.refine(
		(settings) =>
			settings.kind !== "update" ||
			!settings.statements.length ||
			settings.period,
		"Choose the period of the statements.",
	)
	.refine(
		(settings) => !settings.address || fits(roomOf(settings), settings.address),
		"The address does not fit there.",
	);
export const roomOf = (settings: MailingSettings) =>
	settings.kind === "meeting"
		? cardRoom[settings.size ?? "6x4.25"]
		: letterRoom;
export const placeOf = (settings: MailingSettings) =>
	settings.address ?? roomOf(settings).usual;
export const isOn = (settings: MailingSettings) =>
	!!(settings.days || (settings.kind === "update" && settings.on));
const none = {
	draft: null,
	again: null,
	people: [],
	post: null,
	address: null,
	days: null,
	text: "",
};
export const noMailing = {
	meeting: { kind: "meeting", ...none, size: null },
	update: {
		kind: "update",
		...none,
		on: null,
		title: "",
		statements: [],
		period: null,
		duplex: false,
	},
} satisfies { [K in MailingKind]: SettingsOf<K> };

export const defaultTexts = {
	meeting: "You are invited to attend. Please keep this date.",
	update:
		"Dear owner,\n\nThis is the annual update of {association}.\n\nPlease write to us if you have a question about it.",
} satisfies Record<MailingKind, string>;
export const defaultTitle = "Annual update {year}";
export const placeholders = {
	meeting: ["association", "meeting", "date", "time", "place"],
	update: ["association", "year", "period", "date"],
} as const;
export const fillIn = (text: string, values: Record<string, string>) =>
	text.replace(/\{(\w+)\}/g, (whole, key: string) => values[key] ?? whole);

const which = {
	kind: z.enum(["meeting", "update"]),
	key: z.string().min(4).max(60),
};
const reason = z.string().trim().min(1).max(300);
const id = z.uuid();
export const mailingAction = z.discriminatedUnion("action", [
	z.strictObject({
		action: z.literal("settings"),
		revision: z.int().nonnegative(),
		settings: mailingSettings,
	}),
	// The text of the next one. Empty takes the text of the settings again.
	z.strictObject({
		action: z.literal("text"),
		...which,
		text: z.string().trim().max(textLimit.update),
	}),
	z.strictObject({ action: z.enum(["run", "skip"]), ...which, reason }),
	z.strictObject({ action: z.literal("resume"), id }),
	z.strictObject({ action: z.literal("mailed"), id, on: z.iso.date() }),
	// A notice of a meeting that changed after the first one went out.
	z.strictObject({ action: z.literal("correct"), id, reason }),
]);
export type MailingAction = z.infer<typeof mailingAction>;
