import { documentToText } from "@formless63/editor-core/model";

// What an outgoing message says besides its text. The server uses this to send
// and the browser to preview, so both show the same.

/** Separates the text of a forwarded message from what its sender wrote. */
export const forwardMark = "---------- Forwarded message ----------";
export function splitForward(body: string) {
	const at = body.indexOf(forwardMark);
	return at < 0
		? { own: body, forwarded: "" }
		: { own: body.slice(0, at).trimEnd(), forwarded: body.slice(at) };
}

export const signatureLimit = { characters: 1000, lines: 12 };
/** Plain text with the light formatting of the editor, and nothing else. */
export const cleanSignature = (text: string) =>
	text
		.replaceAll("\r\n", "\n")
		.replace(/[\u202a-\u202e\u2066-\u2069]/g, "")
		.replace(/(?![\t\n])\p{Cc}/gu, "")
		.replace(/\p{Cs}/gu, "")
		.replace(/[ \t]+$/gm, "")
		.replace(/\n{3,}/g, "\n\n")
		.trim();

// The words a signature or a saved reply can leave open.
export type Words = {
	name: string;
	// The title of the office the person acts for, or nothing.
	office: string;
	mailbox: string;
	association: string;
};
export const placeholders = [
	"name",
	"office",
	"mailbox",
	"association",
] as const;
const open = /\{(name|office|mailbox|association)\}/g;
// A name is text, also where it holds a character that formats.
const literal = (text: string) =>
	documentToText({
		type: "doc",
		content: [
			{ type: "paragraph", content: text ? [{ type: "text", text }] : [] },
		],
	});
/** A line whose words are all empty goes away, with the commas around them. */
export const fill = (text: string, words: Words) =>
	text
		.split("\n")
		.flatMap((line) => {
			const names = [...line.matchAll(open)].map((m) => m[1] as keyof Words);
			if (!names.length) return [line];
			const rest = line.replace(open, "");
			if (names.every((n) => !words[n]) && !/[\p{L}\p{N}]/u.test(rest))
				return [];
			return [
				line.replace(open, (_, name: keyof Words) => literal(words[name])),
			];
		})
		.join("\n");

/** What goes below a message of this person from this mailbox. */
export function signatureBlock(own: string, template: string, words: Words) {
	const person =
		fill(own, words).trim() ||
		[words.name, words.office].filter(Boolean).map(literal).join("\n");
	const around = fill(template, words).trim();
	if (!around) return person;
	// Who sent it always shows, also when the mailbox text does not ask for it.
	return around.includes("{signature}")
		? around.replaceAll("{signature}", () => person)
		: `${person}\n\n${around}`;
}

/** The complete text, as one reading of it. A forwarded message comes last. */
export function signed(body: string, signature: string | null) {
	if (!signature) return body;
	const { own, forwarded } = splitForward(body);
	return [own, signature, forwarded].filter(Boolean).join("\n\n");
}
/** For readers of plain text: without escapes, and with addresses spelled out. */
export const unformatted = (text: string) =>
	text
		.replace(
			/(?<!\\)\[([^\]\n]+)\]\((https?:[^)\s]+|mailto:[^)\s]+)\)/g,
			(_, label, url) =>
				label === url ? url : `${label} (${url.replace(/^mailto:/, "")})`,
		)
		.replace(/\\([\\`*_[\]<>#|~.!()+-])/g, "$1");

// Where the older text that mail programs repeat under an answer begins.
const quote =
	/^(?:>.*|On [^\n]{5,200}(?:\n[^\n]{0,100})?wrote:|-{2,} ?Original Message ?-{2,}|_{20,}\s*\nFrom: .*)$/im;
export function splitQuote(body: string) {
	const at = body.search(quote);
	if (at <= 0 || !body.slice(0, at).trim()) return { text: body, quoted: "" };
	const quoted = body.slice(at);
	// An answer written between the lines of the quotation stays in view.
	const lines = quoted.replace(/^On [\s\S]{0,300}?wrote:/i, "").split("\n");
	const last = lines.map((line) => line.startsWith(">")).lastIndexOf(true);
	if (
		lines
			.slice(0, Math.max(last, 0))
			.some((line) => line.trim() && !line.startsWith(">"))
	)
		return { text: body, quoted: "" };
	return { text: body.slice(0, at).trimEnd(), quoted };
}
