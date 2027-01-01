import { createMiddleware } from "@tanstack/react-start";
import { publicError } from "#/lib/public-error";
import { pagePolicy } from "#/lib/response-policy";

// Requests whose input could be read and reached their function.
const reached = new WeakSet<Request>();

/** Gives each page its own nonce. The router puts it on every script it writes. */
export const pageMiddleware = createMiddleware().server(
	async ({ request, next, handlerType }) => {
		const nonce = crypto.randomUUID().replaceAll("-", "");
		const result = await next({ context: { nonce } });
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

/** Hides errors that no author wrote for a reader. */
export const functionMiddleware = createMiddleware({ type: "function" }).server(
	async ({ next }) => {
		const { getRequest } = await import("@tanstack/react-start/server");
		reached.add(getRequest());
		try {
			return await next();
		} catch (error) {
			const shown = publicError(error);
			if (shown !== error) {
				const { captureException } = await import(
					"#/integrations/observability/runtime.server"
				);
				captureException(error, {
					component: "server-function",
					operation: "call",
				});
			}
			throw shown;
		}
	},
);
