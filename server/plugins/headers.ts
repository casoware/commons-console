import { definePlugin } from "nitro";
import { arrivedSecurely } from "../../src/lib/client-address.server";
import { origins } from "../../src/lib/origin.server";
import { protectHeaders } from "../../src/lib/response-policy";

// Every response passes here: pages, functions, files, static assets and errors.
export default definePlugin(({ hooks }) => {
	hooks.hook("response", (response, event) => {
		protectHeaders(response.headers, {
			path: new URL(event.req.url).pathname,
			secure: arrivedSecurely(event.req, origins()),
		});
	});
});
