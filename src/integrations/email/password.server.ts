import { EmailError } from "./errors.server";

const escapeHtml = (value: string) =>
	value.replace(
		/[&<>"']/g,
		(char) =>
			({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
				char
			] ?? char,
	);
export function renderPasswordEmail(input: {
	appName: string;
	url: string;
	appBaseUrl: string;
	// The last line, such as who sent the message and why.
	footer?: string;
}) {
	let link: URL;
	try {
		link = new URL(input.url);
		const canonical = new URL(input.appBaseUrl);
		if (
			!["http:", "https:"].includes(canonical.protocol) ||
			link.origin !== canonical.origin ||
			link.username ||
			link.password ||
			!/^[^\p{Cc}\u2028\u2029]{1,128}$/u.test(input.appName) ||
			canonical.username ||
			canonical.password
		)
			throw new Error();
	} catch {
		throw new EmailError("message");
	}
	const name = escapeHtml(input.appName),
		href = escapeHtml(link.href);
	const title = `Set your password for ${input.appName}`,
		expiry =
			"The link expires in 30 minutes. If you did not request it, ignore this message.";
	// A notification shows the opening words, so the link comes after them.
	return {
		subject: title,
		text: [
			title,
			`Open the link below to choose a password. ${expiry}`,
			link.href,
			...(input.footer ? [input.footer] : []),
		].join("\n\n"),
		html: `<!doctype html><html lang="en"><body><h1>Set your password for ${name}</h1><p><a href="${href}">Set your password for ${name}</a></p><p>${expiry}</p>${input.footer ? `<hr><p><small>${escapeHtml(input.footer)}</small></p>` : ""}</body></html>`,
	};
}
