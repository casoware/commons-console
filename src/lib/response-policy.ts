// What browsers may do with the pages and files of this application. It loads
// nothing from anywhere else, so everything else is refused.
const development = process.env.NODE_ENV === "development";

/**
 * For a page. Only scripts that carry this response's nonce or come from our own
 * files run. Styles may be inline: components, charts and the editor write them.
 */
export const pagePolicy = (nonce: string) =>
	[
		"default-src 'self'",
		`script-src 'self' 'nonce-${nonce}'`,
		"style-src 'self' 'unsafe-inline'",
		"img-src 'self' data: blob:",
		"font-src 'self' data:",
		`connect-src 'self'${development ? " ws:" : ""}`,
		"worker-src 'self' blob:",
		"media-src 'self' blob:",
		"object-src 'none'",
		"frame-src 'none'",
		"frame-ancestors 'none'",
		"base-uri 'none'",
		"form-action 'self'",
	].join("; ");
// For data, downloads and errors, which are no pages.
const filePolicy = "default-src 'none'; frame-ancestors 'none'";

const fixed = {
	"X-Content-Type-Options": "nosniff",
	// For browsers that do not know frame-ancestors.
	"X-Frame-Options": "DENY",
	// Addresses here name records. Tell them to no other site.
	"Referrer-Policy": "same-origin",
	"Permissions-Policy":
		"camera=(), microphone=(), geolocation=(), payment=(), usb=(), serial=(), hid=(), midi=(), display-capture=()",
	"Cross-Origin-Opener-Policy": "same-origin",
};

/** Complete the headers of any response, whoever made it. */
export function protectHeaders(
	headers: Headers,
	{ path, secure }: { path: string; secure: boolean },
) {
	for (const [name, value] of Object.entries(fixed)) headers.set(name, value);
	// Only where HTTPS certainly works. A browser remembers this for a year.
	if (secure) headers.set("Strict-Transport-Security", "max-age=31536000");
	else headers.delete("Strict-Transport-Security");
	// Our own scripts, styles and images carry a tag and are the same for all.
	const asset = headers.has("ETag") && !/^\/(api|_serverFn)\//.test(path);
	if (asset && !headers.has("Set-Cookie")) return;
	if (!headers.has("Content-Security-Policy"))
		headers.set("Content-Security-Policy", filePolicy);
	// Nothing between the browser and here may keep a copy.
	if (!/\b(private|no-store)\b/.test(headers.get("Cache-Control") ?? ""))
		headers.set("Cache-Control", "private, no-store");
}
