import { z } from "zod";

// Every notice that a person can turn on or off, in one place. The screens, the
// defaults of the installation and the queries that pick recipients follow it.
type Notice = {
	title: string;
	// What a person gets until somebody chose otherwise. A notice without a
	// channel never goes out that way.
	app?: boolean;
	email?: boolean;
	// About one shared mailbox, so it can differ from mailbox to mailbox.
	mailbox?: true;
};
const both = { app: true, email: true };
const catalog = {
	"mail.new": {
		title: "New conversation that nobody has taken",
		...both,
		mailbox: true,
	},
	"mail.assigned": {
		title: "Conversation assigned",
		...both,
		mailbox: true,
	},
	"mail.followed": {
		title: "New message in a followed conversation",
		...both,
		mailbox: true,
	},
	"forms.review": { title: "Form submission to review", email: true },
	"matters.added": { title: "Added to a matter", email: true },
	"access.review": {
		title: "Term or right that waits for a decision",
		...both,
	},
	"properties.review": {
		title: "Tenancy or other relationship past its expected end",
		...both,
	},
	"homes.request": {
		title: "Request about a home or its people to approve",
		...both,
	},
	// The notice in the application cannot be turned off: somebody asked and
	// waits for the answer.
	"homes.decision": {
		title: "Decision on your request for a home or your contact details",
		email: true,
	},
	"accounting.bank-feed": {
		title: "Bank feed needs attention or a new connection",
		...both,
	},
	"billing.print": { title: "Statements to print and mail", ...both },
	"mailing.print": {
		title: "Association mailing to check, or to print and mail",
		...both,
	},
	"meeting.reminder": { title: "Upcoming meeting", app: true },
	"vendor.reminder": { title: "Vendor deadline", app: true },
	// The notice in the application cannot be turned off, so nobody can hide
	// from a person that their settings were changed.
	"account.managed": {
		title: "Settings changed by somebody else",
		email: false,
	},
} satisfies Record<string, Notice>;

export type NoticeKey = keyof typeof catalog;
export const notices: Record<NoticeKey, Notice> = catalog;
export const noticeKeys = Object.keys(catalog) as NoticeKey[];
export const mailNotices = noticeKeys.filter((key) => notices[key].mailbox);

export const channels = ["app", "email"] as const;
export type Channel = (typeof channels)[number];
export const channelNames: Record<Channel, string> = {
	app: "In the application",
	email: "By email",
};
export type Choice = Record<Channel, boolean>;
export const builtIn = (key: NoticeKey): Choice => ({
	app: !!notices[key].app,
	email: !!notices[key].email,
});
/**
 * Only what the notice can do. The email is a copy of the notice in the
 * application, so without that one there is none.
 */
export function possible(key: NoticeKey, { app, email }: Choice): Choice {
	const can = notices[key];
	return {
		app: can.app !== undefined && app,
		email: can.email !== undefined && email && (can.app === undefined || app),
	};
}
export const same = (a: Choice, b: Choice) =>
	a.app === b.app && a.email === b.email;
/** The choice after one of its channels, or both, was turned on or off. */
export const turned = (
	key: NoticeKey,
	choice: Choice,
	channel: Channel | "both",
	on: boolean,
) =>
	possible(key, {
		...choice,
		...(channel === "both" ? { app: on, email: on } : { [channel]: on }),
		// Asking for the email asks for the notice it copies.
		...(channel === "email" && on ? { app: true } : {}),
	});

export const noticeKey = z.enum(noticeKeys as [NoticeKey, ...NoticeKey[]]);
export const noticeChoice = z.strictObject({
	notice: noticeKey,
	app: z.boolean(),
	email: z.boolean(),
});
