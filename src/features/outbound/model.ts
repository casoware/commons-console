import { z } from "zod";

// Every kind of message the application can send. `never` says why a held one
// cannot be sent later. The others can be released.
const again =
	"Not kept, because it holds a sign-in secret. The person can ask for a new one.";
export const kinds = {
	"account.signin": { label: "Sign-in message", never: again },
	"account.code": { label: "Confirmation code", never: again },
	"account.password": { label: "Password setup link", never: again },
	"account.recovery": {
		label: "Account recovery link",
		never:
			"Not kept, because it holds a sign-in secret. The custodian can approve the recovery again.",
	},
	"account.change": {
		label: "Account change notice",
		never: "Only useful at the time of the change.",
	},
	"account.address": {
		label: "New address confirmation",
		never:
			"Not kept, because it holds a sign-in secret. An administrator can start the address change again under Accounts.",
	},
	"account.invitation": { label: "Invitation" },
	"billing.invoice": { label: "Invoice" },
	"billing.receipt": { label: "Payment receipt" },
	"billing.reminder": { label: "Payment reminder" },
	"billing.cycle": { label: "Statement or due date reminder" },
	"billing.payment": {
		label: "Automatic payment notice",
		never:
			"Names a payment date that a later message could miss. Without the notice the payment is not taken, and the invoice stays open.",
	},
	announcement: { label: "Announcement" },
	mailbox: { label: "Shared mailbox message" },
	"form.receipt": { label: "Form receipt" },
	"form.review": { label: "Form submission to review" },
	notification: { label: "Notification" },
} satisfies Record<string, { label: string; never?: string }>;
export type HeldKind = keyof typeof kinds;
export const neverSent = (kind: HeldKind) => {
	const entry: { label: string; never?: string } = kinds[kind];
	return entry.never;
};

export const limitedState = "Held, mail is limited";
/** A delivery state in words. The others read as they are. */
export const statusText = (state: string) =>
	state === "restricted" ? limitedState : state;
export const heldText = "Held. Mail is limited to allowed addresses.";
/** Ends a send confirmation, for example "3 will be held, because…". */
export const willHold = (count: number, of?: number) =>
	count
		? `${of === count ? (count === 1 ? "It" : `All ${count}`) : count} will be held, because mail is limited to allowed addresses.`
		: "";

export const confirmation = "send to everyone";
const lines = <T extends z.ZodType<string, string>>(item: T, max: number) =>
	z
		.array(item)
		.max(max)
		.transform((values) => [...new Set(values)].sort());
export const limits = z.strictObject({
	revision: z.int().nonnegative(),
	limited: z.boolean(),
	addresses: lines(
		z.string().trim().toLowerCase().max(254).pipe(z.email()),
		500,
	),
	domains: lines(
		z
			.string()
			.trim()
			.toLowerCase()
			.max(253)
			.regex(/^[a-z0-9-]+(\.[a-z0-9-]+)+$/),
		50,
	),
	officeHolders: z.boolean(),
	confirmation: z.string().max(100).optional(),
});
export type LimitsInput = z.input<typeof limits>;

// `before` is the list the form was filled with, to notice another editor.
export const sharedList = z.strictObject({
	before: z.array(z.string()).max(1000),
	addresses: lines(
		z.string().trim().toLowerCase().max(254).pipe(z.email()),
		500,
	),
});
export type SharedList = z.input<typeof sharedList>;

export const heldPage = 500;
export const heldQuery = z.strictObject({
	kind: z.enum(Object.keys(kinds) as [HeldKind, ...HeldKind[]]).optional(),
	q: z.string().trim().max(120).default(""),
});
export const heldAction = z.strictObject({
	action: z.enum(["release", "discard"]),
	ids: z.array(z.uuid()).min(1).max(heldPage),
});
export type HeldAction = z.infer<typeof heldAction>;
