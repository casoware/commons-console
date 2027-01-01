import { z } from "zod";
import { folderKeys } from "./folders";
import { cleanSignature, signatureLimit } from "./signature";
export const address = z.email().max(254).toLowerCase();
export const line = z
	.string()
	.trim()
	.min(1)
	.max(200)
	.regex(/^[^\p{Cc}]+$/u);
export const folder = z
	.string()
	.trim()
	.min(1)
	.max(250)
	.regex(/^[^\p{Cc}]+$/u);
export const categories = [
	"Board",
	"President",
	"Treasurer",
	"Secretary",
	"Committee",
	"Other",
] as const;
export const createMailbox = z.strictObject({
	kind: z.literal("mailbox"),
	address,
	aliases: z.array(address).max(25),
	title: line,
	category: z.enum(categories),
});
export const template = z.strictObject({
	name: line,
	body: z.string().trim().min(1).max(30000),
});
export const mailSettings = z.strictObject({
	mailboxId: z.uuid(),
	signature: z.string().trim().max(5000),
	templates: z.array(template).max(25),
	autoSync: z.boolean(),
});
export const addresses = (value: string) =>
	value
		.split(/[;,\n]/)
		.map((x) => x.trim())
		.filter(Boolean);
const id = z.uuid();
const tag = z.string().trim().min(1).max(40);
export const lookup = z.strictObject({
	mailboxId: id.optional(),
	threadId: id.optional(),
	q: z.string().trim().max(120).default(""),
	view: z.enum(folderKeys).default("open"),
	// One tag, word for word.
	tag: tag.optional(),
	page: z.int().min(0).max(100000).default(0),
});
export type Lookup = z.infer<typeof lookup>;
export const draft = z
	.strictObject({
		mailboxId: id,
		messageId: id.optional(),
		draftVersion: z.int().positive().optional(),
		replyToId: id.optional(),
		threadVersion: z.int().positive().optional(),
		sender: address,
		to: z.array(address).min(1).max(50),
		cc: z.array(address).max(50),
		bcc: z.array(address).max(50).optional(),
		// Starts a new message from one in the same mailbox.
		forwardOfId: id.optional(),
		// Attachments to carry over from the forwarded message.
		forwardFiles: z.array(id).max(20).optional(),
		// Saved attachments to drop from an existing draft.
		removeFiles: z.array(id).max(50).optional(),
		subject: line,
		body: z.string().trim().min(1).max(100000),
		attachments: z
			.array(
				z.strictObject({
					name: line,
					content: z.base64().max(6 * 1024 * 1024),
				}),
			)
			.max(5),
	})
	.refine(
		(d) =>
			d.to.length + d.cc.length + (d.bcc?.length ?? 0) <= 50 &&
			!(d.forwardOfId && (d.replyToId || d.messageId)) &&
			d.attachments.reduce((n, a) => n + a.content.length, 0) <=
				6 * 1024 * 1024,
	);
export type Draft = z.infer<typeof draft>;
const server = z.strictObject({
	host: z
		.string()
		.trim()
		.toLowerCase()
		.max(253)
		.regex(/^[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?$/),
	port: z.int().min(1).max(65535),
	security: z.enum(["tls", "starttls"]),
	user: z.string().trim().min(1).max(320),
	// Empty keeps the saved password.
	password: z.string().max(2048),
});
// The choices in the form. Any other port can only be set with the server
// command, so the form cannot be used to look around the internal network.
export const connections = {
	imap: ["993 tls", "143 starttls"],
	smtp: ["465 tls", "587 starttls", "2525 starttls", "25 starttls"],
};
export const setup = z.strictObject({
	mailboxId: id,
	displayName: line.max(100).or(z.literal("")),
	imap: server,
	smtp: server,
	inboxFolder: folder,
	sentFolder: folder,
});
export type Setup = z.infer<typeof setup>;
export const setupAction = z.discriminatedUnion("kind", [
	z.strictObject({ kind: z.literal("read"), mailboxId: id }),
	z.strictObject({ kind: z.literal("test"), setup }),
	z.strictObject({ kind: z.literal("save"), setup }),
]);

const states = ["open", "waiting", "resolved"] as const;
export const operation = z.discriminatedUnion("kind", [
	z.strictObject({
		kind: z.literal("send"),
		messageId: id,
		version: z.int().positive(),
		// The message version on the screen, once the sender confirmed that they
		// read what came in since they began.
		seen: z.int().positive().optional(),
		// Where the conversation goes after this.
		state: z.enum(states).optional(),
	}),
	// An answer that its author does not want to send after all.
	z.strictObject({
		kind: z.literal("discard"),
		messageId: id,
		version: z.int().positive(),
	}),
	// One or more conversations at once, as chosen in the list.
	z
		.strictObject({
			kind: z.literal("triage"),
			threadIds: z.array(id).min(1).max(100),
			assignedTo: z.string().min(1).max(128).nullable().optional(),
			state: z.enum(states).optional(),
		})
		.refine((x) => x.assignedTo !== undefined || x.state),
	z.strictObject({
		kind: z.literal("follow"),
		threadId: id,
		following: z.boolean(),
	}),
	z.strictObject({
		kind: z.literal("review"),
		messageId: id,
		disposition: z.enum(["retry", "cancel", "sent"]),
	}),
	z.strictObject({
		kind: z.literal("mark"),
		threadId: id,
		version: z.int().positive(),
		read: z.boolean(),
	}),
	z.strictObject({
		kind: z.literal("note"),
		threadId: id,
		version: z.int().positive(),
		body: z.string().trim().min(1).max(20000),
	}),
	z.strictObject({
		kind: z.literal("assign"),
		threadId: id,
		version: z.int().positive(),
		assignedTo: z.string().max(128).nullable(),
		state: z.enum(states),
		priority: z.boolean(),
		followUp: z.iso.datetime().nullable(),
		tags: z.array(tag).max(20),
	}),
	z.strictObject({
		kind: z.literal("handoff"),
		mailboxId: id,
		from: z.string().min(1).max(128),
		to: z.string().max(128).nullable(),
	}),
	// A search to come back to. Each person keeps their own.
	z.strictObject({
		kind: z.literal("keepSearch"),
		name: line.max(60),
		within: lookup.pick({ mailboxId: true, q: true, view: true, tag: true }),
	}),
	z.strictObject({ kind: z.literal("dropSearch"), searchId: id }),
	z.strictObject({ kind: z.literal("sync"), mailboxId: id }),
	z.strictObject({
		kind: z.literal("retryHeld"),
		mailboxId: id,
		itemId: id,
	}),
	z.strictObject({
		kind: z.literal("dismissHeld"),
		mailboxId: id,
		itemId: id,
		reason: line,
	}),
	z.strictObject({ kind: z.literal("settings"), ...mailSettings.shape }),
]);
export type Operation = z.infer<typeof operation>;

export const beat = z.strictObject({
	threadId: id,
	doing: z.enum(["reading", "writing", "gone"]),
});
/** What a person writes below their messages. */
export const ownSignature = z
	.string()
	.max(4000)
	.transform(cleanSignature)
	.refine((text) => text.length <= signatureLimit.characters, {
		message: `Use at most ${signatureLimit.characters} characters.`,
	})
	.refine((text) => text.split("\n").length <= signatureLimit.lines, {
		message: `Use at most ${signatureLimit.lines} lines.`,
	});
