import { header } from "./config.server";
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
			!header(input.appName, 128) ||
			canonical.username ||
			canonical.password
		)
			throw new Error();
	} catch {
		throw new EmailError("message");
	}
	const name = escapeHtml(input.appName),
		href = escapeHtml(link.href);
	return {
		subject: `Set your password for ${input.appName}`,
		text: `Set your password for ${input.appName}\n\n${link.href}\n\nThis link expires in 30 minutes. If you did not request this link, ignore this message.`,
		html: `<!doctype html><html lang="en"><body><h1>Set your password for ${name}</h1><p><a href="${href}">Set your password for ${name}</a></p><p>This link expires in 30 minutes. If you did not request this link, ignore this message.</p></body></html>`,
	};
}
