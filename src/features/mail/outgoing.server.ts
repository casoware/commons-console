import MailComposer from "nodemailer/lib/mail-composer";
import type { mailMessages } from "#/db/schema";
import type { Attachment } from "./attachments.server";
import type { Credentials } from "./credentials.server";

type Row = typeof mailMessages.$inferSelect;
export type Outgoing = Pick<
	Row,
	| "sender"
	| "recipients"
	| "cc"
	| "subject"
	| "body"
	| "headerId"
	| "references"
> &
	Partial<Pick<Row, "bcc">>;

// The one place an outgoing message takes shape. It sees the message itself
// and its attachments, never the conversation or its private notes. Blind
// recipients are in the envelope only.
export async function composeMail(
	c: Pick<Credentials, "displayName">,
	message: Outgoing,
	parts: Attachment[],
	date = new Date(),
) {
	const node = new MailComposer({
		from: { name: c.displayName, address: message.sender },
		to: message.recipients,
		cc: message.cc,
		bcc: message.bcc,
		date,
		subject: message.subject,
		text: message.body,
		messageId: message.headerId,
		inReplyTo: message.references[0],
		references: [...message.references].reverse(),
		disableFileAccess: true,
		disableUrlAccess: true,
		attachments: parts.map((p) => ({
			filename: p.name,
			content: p.bytes,
			contentType: "application/octet-stream",
		})),
	}).compile();
	return { envelope: node.getEnvelope(), raw: await node.build() };
}
