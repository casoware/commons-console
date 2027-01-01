const kilobyte = 1024,
	megabyte = 1024 * kilobyte;
// Calls that carry a file in their data: a mail attachment or vendor evidence of
// 6 MiB, which takes a third more as text.
const functionLimit = 9 * megabyte;
// Documents, import files and forms take 16 MiB, with an envelope around them.
// Each checks its own limit again.
const fileLimit = 17 * megabyte;

/** The most bytes a request may send here. */
export function bodyLimit(path: string, cookie: string | null) {
	if (path.startsWith("/api/auth/")) return 64 * kilobyte;
	if (path === "/api/forms") return fileLimit;
	if (path === "/api/stripe") return megabyte;
	// The cookie proves nothing yet. Without one, nobody is signed in for sure.
	const session = /(?:^|;\s*)[\w.-]*session_token=/.test(cookie ?? "");
	if (!session) return 64 * kilobyte;
	return path.startsWith("/api/") ? fileLimit : functionLimit;
}
/** How long the body may take to arrive. */
export const bodySeconds = (path: string) =>
	path.startsWith("/api/") && !path.startsWith("/api/auth/") ? 120 : 30;
