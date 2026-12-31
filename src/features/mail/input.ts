import { z } from "zod";
export const address = z.email().max(254).toLowerCase();
export const line = z
	.string()
	.trim()
	.min(1)
	.max(200)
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
export const lookup = z.strictObject({
	mailboxId: id.optional(),
	threadId: id.optional(),
	q: z.string().trim().max(120).default(""),
	view: z
		.enum([
			"open",
			"waiting",
			"resolved",
			"mine",
			"due",
			"unread",
			"sent",
			"drafts",
			"review",
			"all",
		])
		.default("open"),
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
			d.to.length + d.cc.length <= 50 &&
			d.attachments.reduce((n, a) => n + a.content.length, 0) <=
				6 * 1024 * 1024,
	);
export type Draft = z.infer<typeof draft>;
export const operation = z.discriminatedUnion("kind", [
	z.strictObject({
		kind: z.literal("send"),
		messageId: id,
		version: z.int().positive(),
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
		state: z.enum(["open", "waiting", "resolved"]),
		priority: z.boolean(),
		followUp: z.iso.datetime().nullable(),
		tags: z.array(z.string().trim().min(1).max(40)).max(20),
	}),
	z.strictObject({
		kind: z.literal("handoff"),
		mailboxId: id,
		from: z.string().min(1).max(128),
		to: z.string().max(128).nullable(),
	}),
	z.strictObject({ kind: z.literal("sync"), mailboxId: id }),
	z.strictObject({ kind: z.literal("settings"), ...mailSettings.shape }),
]);
export type Operation = z.infer<typeof operation>;
