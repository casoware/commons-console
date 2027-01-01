import { isIP } from "node:net";
import { env } from "#/env";

// The server adds the address of the connection to the request.
type Incoming = Pick<Request, "headers" | "url"> & { ip?: string };

const list = (value: string | null) =>
	(value ?? "").split(",").map((part) => part.trim());

// One household or one rented server has a whole /64 of IPv6 addresses, so the
// limits count that network as one address.
function normal(value: string | undefined) {
	const text = (value ?? "").replace(/^\[(.*)\]$/, "$1").replace(/%.*$/, "");
	const family = isIP(text);
	if (!family) return null;
	if (family === 4) return text;
	// The URL parser writes every spelling of an IPv6 address in one way.
	const address = new URL(`http://[${text}]`).hostname.slice(1, -1);
	const mapped = /^::ffff:([0-9a-f]+):([0-9a-f]+)$/.exec(address);
	if (mapped)
		return mapped
			.slice(1)
			.flatMap((part) => {
				const value = Number.parseInt(part, 16);
				return [value >> 8, value & 255];
			})
			.join(".");
	const [head, tail] = address.split("::");
	const groups = head ? head.split(":") : [];
	if (tail !== undefined) {
		const rest = tail ? tail.split(":") : [];
		while (groups.length + rest.length < 8) groups.push("0");
		groups.push(...rest);
	}
	return `${groups.slice(0, 4).join(":")}::`;
}

/**
 * The address of the visitor, or null if nothing trustworthy names one. Every
 * limit and the audit record use this.
 *
 * Each trusted proxy appends the address it was called from. Counting that many
 * entries from the right ends at what the outermost one of them saw. Whatever a
 * visitor wrote stands further left and is never used.
 */
export function clientAddress(
	request: Incoming,
	hops: number = env.TRUSTED_PROXY_HOPS,
) {
	const peer = normal(request.ip);
	if (!hops) return peer;
	const seen = list(request.headers.get("x-forwarded-for"));
	// A broken entry or a request that came past the proxy falls back to the
	// connection, which a visitor cannot choose either.
	return normal(seen.at(-hops)) ?? peer;
}

/** The value the outermost trusted proxy saw, or what the request says. */
function outermost(request: Incoming, name: string, hops: number) {
	if (!hops) return undefined;
	const values = list(request.headers.get(name)).filter(Boolean);
	return values[Math.max(0, values.length - hops)];
}
/** Whether the visitor's browser used HTTPS at one of these origins. */
export function arrivedSecurely(
	request: Incoming,
	origins: string[],
	hops: number = env.TRUSTED_PROXY_HOPS,
) {
	const url = new URL(request.url);
	const scheme =
		outermost(request, "x-forwarded-proto", hops) ?? url.protocol.slice(0, -1);
	const host =
		outermost(request, "x-forwarded-host", hops) ??
		request.headers.get("host") ??
		url.host;
	return scheme === "https" && origins.includes(`https://${host}`);
}
/** Whether the request came the public way, through every trusted proxy. */
export const throughProxy = (
	request: Incoming,
	hops: number = env.TRUSTED_PROXY_HOPS,
) =>
	hops > 0 &&
	list(request.headers.get("x-forwarded-for")).filter(Boolean).length >= hops;
