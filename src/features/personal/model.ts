import { z } from "zod";
import { contexts } from "../access/contexts";
import type { Folder } from "../mail/folders";
import { folderKeys } from "../mail/folders";
import { ownSignature } from "../mail/input";
import {
	type Choice,
	type NoticeKey,
	noticeChoice,
	noticeKey,
} from "../notifications/catalog";

// Everything a person can set for themselves, in one place. Their own screen,
// the screen of an administrator who does it for them, and the server all go
// through `settings`. A setting that is added here appears on both screens.
const id = z.uuid();
const noticeChange = z.union([
	noticeChoice.extend({ mailboxId: id.optional() }),
	// Back to what the person chose for every mailbox.
	z.strictObject({ mailboxId: id, same: z.literal(true) }),
]);
export type NoticeChange = z.infer<typeof noticeChange>;
export const settings = {
	name: z
		.string()
		.trim()
		.min(1, "Enter a name.")
		.max(120, "Use at most 120 characters.")
		.regex(
			/^[^\p{Cc}<>]+$/u,
			"A name cannot hold line breaks or angle brackets.",
		),
	signature: ownSignature,
	notices: z.array(noticeChange).min(1).max(60),
	actingAs: z.enum(contexts),
	inbox: z.strictObject({
		mailboxId: id.nullable(),
		folder: z.enum(folderKeys),
	}),
};
export type Setting = keyof typeof settings;
export const settingKeys = Object.keys(settings) as Setting[];
export const settingTitles: Record<Setting, string> = {
	name: "Name",
	signature: "Signature",
	notices: "Notices",
	actingAs: "Acting as",
	inbox: "Inbox",
};

// What somebody has to hold before they have a setting at all. Without it both
// screens leave the setting out and the server refuses it.
export const needs = {
	// A right to reply from a shared mailbox.
	answers: "Only somebody who answers a shared mailbox has a signature.",
} as const;
export type Need = keyof typeof needs;
export const conditions: Partial<Record<Setting, Need>> = {
	signature: "answers",
};

/** Only what changed. Everything else of the person stays as it is. */
export const change = z
	.strictObject(settings)
	.partial()
	.refine((values) => Object.keys(values).length > 0);
export type Change = z.input<typeof change>;
export type ParsedChange = z.output<typeof change>;

// What is on the account screen and never in `settings`: nobody sets it for
// somebody else. Every block of the screen needs an entry here.
export const kept = {
	address: {
		title: "Email address",
		why: "Whoever reads the address can sign in. “Change address” under Accounts asks the new address first.",
	},
	password: {
		title: "Password",
		why: "Only the person knows it. “Help to sign in” under Accounts sends them a message with which they choose a new one.",
	},
	social: {
		title: "Google and Facebook",
		why: "The person links their own account.",
	},
	authenticator: {
		title: "Authenticator app",
		why: "The key and the recovery codes belong to the phone of the person. If both are lost, ask the superuser.",
	},
	communication: {
		title: "Communication from the association",
		why: "The person decides, for all of it at once. What they tell you in writing is recorded at the person under Properties.",
	},
	devices: {
		title: "Signed-in devices",
		why: "You can only end all of them, with “Sign out everywhere”.",
	},
} as const;
export type Kept = keyof typeof kept;
/** The same for what is on other screens. */
export const keptElsewhere = [
	{
		title: "Votes and proxies",
		why: "A ballot is cast, and a proxy given, by the person alone. A ballot on paper is recorded under Voting.",
	},
	{
		title: "Resident directory",
		why: "The person decides in My homes what others see. What they tell you in writing is recorded at the person under Properties.",
	},
	{
		title: "Payment methods and automatic payments",
		why: "Only the payer can authorize them.",
	},
	{
		title: "Light or dark",
		why: "Each browser remembers its own.",
	},
] as const;

const person = z.string().min(1).max(128);
// For whom. Without a person it is the one who is signed in.
export const subject = z.strictObject({
	userId: person.optional(),
	// Whoever manages this mailbox does it, for somebody who works there.
	mailboxId: id.optional(),
});
export type Subject = z.infer<typeof subject>;
export const many = z.strictObject({
	userIds: z.array(person).min(1).max(500),
	mailboxId: id.optional(),
	change: z.discriminatedUnion("kind", [
		// What a new account starts with, in place of every choice of the person.
		z.strictObject({ kind: z.literal("defaults") }),
		z.strictObject({
			kind: z.literal("notice"),
			notices: z.array(noticeKey).min(1).max(20),
			channel: z.enum(["app", "email", "both"]),
			on: z.boolean(),
		}),
		z.strictObject({ kind: z.literal("signature"), signature: ownSignature }),
	]),
});
export type Many = z.input<typeof many>;
export const defaults = z.array(noticeChoice).min(1).max(60);

/** One entry of the history. It says what changed, never the text of it. */
export type Changed =
	| { setting: Exclude<Setting, "notices"> }
	| ({ setting: "notices"; notice: NoticeKey; mailbox?: string } & Choice)
	| { setting: "notices"; mailbox: string; same: true };
export type As = "self" | "superuser" | "administrator" | "mailbox";
export type InboxStart = { mailboxId: string | null; folder: Folder };
