import { createMiddleware } from "@tanstack/react-start";
import { type Names, remember } from "./names";

/**
 * Sends the reference of every record in the answer of a server function along
 * with it. The function has read those records with the rights of the person, so
 * this adds only what people call them.
 */
export const referenceMiddleware = createMiddleware({ type: "function" })
	.client(async ({ next }) => {
		const done = await next();
		// The last step of the chain puts the answer of the server here.
		const { names } = done.context as unknown as { names?: Names };
		remember(names);
		return done;
	})
	.server(async ({ next }) => {
		const names: Names = {};
		const done = await next({ sendContext: { names } });
		const { result } = done as { result?: unknown };
		const { referencesIn } = await import("./references.server");
		const { db } = await import("#/db");
		try {
			Object.assign(names, await referencesIn(db, result));
		} catch (error) {
			// What the function did stands. The records show without a link.
			(await import("#/lib/fault.server")).report(error, "read references");
		}
		return done;
	});
