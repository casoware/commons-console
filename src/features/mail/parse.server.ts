import { createHash } from "node:crypto";
import { type AddressObject, simpleParser } from "mailparser";
import type { Attachment } from "./attachments.server";
import { type BounceReport, readReport } from "./bounces.server";
import { MessageFault } from "./faults.server";
import { maxBytes } from "./imap.server";

const headBytes = 128 * 1024;
const maxText = 1000000;
const limits = {
	keepCidLinks: true,
	skipTextToHtml: true,
	keepDeliveryStatus: true,
	maxHeadSize: headBytes,
	maxChildNodes: 100,
};

// PostgreSQL cannot store half of a surrogate pair.
const whole = (text: string) => text.replace(/\p{Cs}/gu, "\ufffd");
// Header text from outside. PostgreSQL rejects NUL, a control character breaks
// one-line display, and direction overrides can disguise an address.
export const clean = (text: string, max: number) =>
	whole(
		text
			.replace(/[\u202a-\u202e\u2066-\u2069]/g, "")
			.replace(/[\p{Cc}\s]+/gu, " ")
			.slice(0, max),
	).trim();
const cleanBody = (text: string) =>
	whole(text.replaceAll("\r\n", "\n").replace(/(?![\t\n])\p{Cc}/gu, ""));
const header = (s?: string) =>
	s && /^<[^<>\s\p{Cc}]{1,500}>$/u.test(s) ? s : undefined;
function addresses(value?: AddressObject | AddressObject[]) {
	return [value ?? []]
		.flat()
		.flatMap((v) =>
			v.value.flatMap((row) => [row, ...(row.group ?? [])]).slice(0, 1000),
		)
		.map((row) => clean(row.address ?? "", 320).toLowerCase())
		.filter(Boolean)
		.slice(0, 1000);
}
// Dates come from the provider and can be missing or absurd.
export function arrival(value: unknown) {
	const date = value ? new Date(value as string | Date) : new Date();
	const year = date.getUTCFullYear();
	return year >= 1970 && year < 3000 ? date : new Date();
}

export type Incoming = {
	source: string;
	headerId: string;
	references: string[];
	sender: string;
	replyTo: string[];
	recipients: string[];
	cc: string[];
	subject: string;
	body: string;
	incomplete: boolean;
	bounce: boolean;
	report: BounceReport | null;
	files: Attachment[];
};

async function parse(raw: Buffer) {
	try {
		return await simpleParser(raw, limits);
	} catch (error) {
		throw new MessageFault(
			(error as { code?: string }).code === "EMAXLEN"
				? /node/i.test((error as Error).message) &&
					/child/i.test((error as Error).message)
					? "parts"
					: "headers"
				: "format",
		);
	}
}
function headOf(raw: Buffer) {
	const ends = ["\r\n\r\n", "\n\n"]
		.map((mark) => raw.indexOf(mark))
		.filter((at) => at >= 0);
	const end = ends.length ? Math.min(...ends) : -1;
	return end < 0 || end > headBytes ? null : raw.subarray(0, end);
}

// Everything that depends only on the message. Any failure here is a fault of
// that message and repeats on every attempt. `bytes` is its full size, which is
// larger than `raw` when only the beginning was requested.
export async function readMessage(
	raw: Buffer,
	sent: boolean,
	bytes = raw.length,
): Promise<Incoming> {
	const incomplete = bytes > maxBytes;
	let content = raw;
	if (incomplete) {
		const head = headOf(raw);
		if (!head) throw new MessageFault("headers");
		content = Buffer.concat([head, Buffer.from("\r\n\r\n")]);
	}
	const parsed = await parse(content);
	try {
		const source =
			(sent ? "sent:" : "inbox:") +
			createHash("sha256")
				.update(incomplete ? `oversized:${bytes}:` : "")
				.update(content)
				.digest("hex");
		const statusParts = parsed.attachments.filter(
			(a) => a.contentType === "message/delivery-status",
		);
		const report = sent ? null : readReport(parsed, statusParts);
		// A report of a delay or a success belongs to the conversation but is not
		// a bounce. One without readable results is shown as a bounce to be safe.
		const bounce =
			!sent &&
			(report
				? report.failed.length > 0 || !report.results
				: /delivery-status/i.test(
						JSON.stringify(parsed.headers?.get("content-type") ?? ""),
					));
		const files: Attachment[] = parsed.attachments
			.filter((a) => !statusParts.includes(a))
			.map((a) => ({ name: a.filename ?? "attachment", bytes: a.content }));
		let body = cleanBody(
			[
				parsed.text ?? "",
				...statusParts.map((a) => a.content.toString("utf8", 0, 65536)),
			].join("\n\n"),
		).trimEnd();
		if (incomplete)
			body = `This message is ${Math.ceil(bytes / 1048576)} MB. Only its headers were imported, because the app accepts messages up to ${maxBytes / 1048576} MB. Open it at your mail provider to read the text and attachments.`;
		else if (!body.trim() && parsed.html) {
			files.push({ name: "message.html", bytes: Buffer.from(parsed.html) });
			body =
				"The text of this message could not be shown. The original is attached.";
		} else if (body.length > maxText) {
			files.push({ name: "full-text.txt", bytes: Buffer.from(body) });
			body = `${whole(body.slice(0, maxText))}\n\n[Shortened. The full text is attached.]`;
		}
		return {
			source,
			headerId: header(parsed.messageId) ?? source,
			references: [
				parsed.inReplyTo,
				...[parsed.references ?? []].flat().reverse(),
			]
				.map(header)
				.filter((s): s is string => !!s)
				.slice(0, 50),
			sender: addresses(parsed.from)[0] ?? "(Unknown sender)",
			replyTo: addresses(parsed.replyTo),
			recipients: addresses(parsed.to),
			cc: addresses(parsed.cc),
			subject: clean(parsed.subject ?? "", 500) || "(No subject)",
			body,
			incomplete,
			bounce,
			report,
			files,
		};
	} catch {
		throw new MessageFault("format");
	}
}

// Sender and subject for a message that could not be imported. Only these two
// header lines are parsed, and a failure leaves them empty.
export async function glimpse(raw: Buffer | undefined) {
	const empty = { sender: null, subject: null };
	if (!raw) return empty;
	try {
		const head = raw.toString("latin1", 0, headBytes).split(/\r?\n\r?\n/, 1)[0];
		const lines = ["from", "subject"].map(
			(name) =>
				head
					.match(new RegExp(`^${name}:[^\\n]*(?:\\n[ \\t][^\\n]*)*`, "im"))?.[0]
					.slice(0, 2000) ?? "",
		);
		const parsed = await simpleParser(
			Buffer.from(`${lines.filter(Boolean).join("\r\n")}\r\n\r\n`, "latin1"),
			limits,
		);
		return {
			sender: addresses(parsed.from)[0] ?? null,
			subject: clean(parsed.subject ?? "", 500) || null,
		};
	} catch {
		return empty;
	}
}
