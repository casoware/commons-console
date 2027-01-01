import { assertBodySize, defineHandler } from "nitro/h3";
import { bodyLimit, bodySeconds } from "../../src/lib/request-policy";

// Bound what a request may send before anything reads it.
export default defineHandler((event) => {
	const { method } = event.req;
	if (method === "GET" || method === "HEAD") return;
	assertBodySize(
		event,
		bodyLimit(event.url.pathname, event.req.headers.get("cookie")),
	);
	// A sender that lets the body trickle in holds a connection and its memory.
	const incoming = event.runtime?.node?.req;
	if (!incoming || incoming.complete) return;
	const timer = setTimeout(
		() => {
			if (!incoming.complete) incoming.destroy();
		},
		bodySeconds(event.url.pathname) * 1000,
	);
	const done = () => clearTimeout(timer);
	incoming.once("end", done);
	incoming.once("close", done);
});
