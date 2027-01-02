import { createMiddleware } from "@tanstack/react-start";
import { pagePolicy } from "#/lib/response-policy";

// Requests whose input could be read and reached their function.
const reached = new WeakSet<Request>();

/** Gives each page its own nonce. The router puts it on every script it writes. */
export const pageMiddleware = createMiddleware().server(
	async ({ request, next, handlerType }) => {
		const nonce = crypto.randomUUID().replaceAll("-", "");
		// What this page calls its records by. `names` in features/references.
		const names: Partial<Record<string, string>> = {};
		const result = await next({ context: { nonce, names } });
		const { response } = result;
		// The framework explains why it could not read a call. Nobody who uses the
		// pages needs that.
		if (
			handlerType === "serverFn" &&
			response.status >= 500 &&
			!reached.has(request)
		)
			return {
				...result,
				response: Response.json(
					{ message: "The request could not be read." },
					{ status: 400 },
				),
			};
		if (response.headers.get("Content-Type")?.startsWith("text/html"))
			response.headers.set("Content-Security-Policy", pagePolicy(nonce));
		return result;
	},
);

/** Lets a refusal written for the user through and hides every fault. */
export const functionMiddleware = createMiddleware({ type: "function" }).server(
	async ({ next }) => {
		const { getRequest } = await import("@tanstack/react-start/server");
		reached.add(getRequest());
		try {
			return await next();
		} catch (error) {
			throw (await import("#/lib/fault.server")).sendable(error);
		}
	},
);
