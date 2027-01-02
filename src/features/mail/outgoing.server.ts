import { textToDocument } from "@formless63/editor-core/model";
import { renderDocumentToHtml } from "@formless63/editor-renderer/html";
import MailComposer from "nodemailer/lib/mail-composer";
import type { mailMessages } from "#/db/schema";
import type { Attachment } from "./attachments.server";
import type { Credentials } from "./credentials.server";
import { signed, splitForward, unformatted } from "./signature";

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
	Partial<Pick<Row, "bcc" | "signature" | "formatted">>;

const escaped = (text: string) =>
	text.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);
const rendered = (text: string) =>
	text && renderDocumentToHtml({ document: textToDocument(text) });
// The same text in both forms. The HTML comes from the document model of the
// editor, so nothing a person typed reaches it as markup.
function content({ body, signature = null, formatted }: Outgoing) {
	if (!formatted)
		return { text: signed(body, signature && unformatted(signature)) };
	const { own, forwarded } = splitForward(body);
	return {
		text: unformatted(signed(own, signature)).concat(
			forwarded && `\n\n${forwarded}`,
		),
		html: [
			rendered(own),
			rendered(signature ?? ""),
			forwarded &&
				`<div style="white-space:pre-wrap">${escaped(forwarded)}</div>`,
		]
			.filter(Boolean)
			.join("\n"),
	};
}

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
		...content(message),
		messageId: message.headerId,
		inReplyTo: message.references[0],
		references: [...message.references].reverse(),
		disableFileAccess: true,
		disableUrlAccess: true,
		attachments: parts.map((p) => ({
			filename: p.name,
			content: p.bytes,
			contentType: p.type ?? "application/octet-stream",
		})),
	}).compile();
	return { envelope: node.getEnvelope(), raw: await node.build() };
}
