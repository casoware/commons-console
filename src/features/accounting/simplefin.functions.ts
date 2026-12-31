import { createServerFn } from "@tanstack/react-start";
import { feedAction } from "./simplefin";
export const getFeed = createServerFn({ method: "POST" }).handler(async () => {
	const { getRequestHeaders, setResponseHeader } = await import(
		"@tanstack/react-start/server"
	);
	const { requireActor } = await import("#/features/access/access.server");
	const { feedStatus } = await import("./simplefin.server");
	setResponseHeader("Cache-Control", "private, no-store");
	try {
		return await feedStatus(await requireActor(getRequestHeaders()));
	} catch {
		throw new Error("Feed unavailable");
	}
});
export const changeFeed = createServerFn({ method: "POST" })
	.validator(feedAction)
	.handler(async ({ data }) => {
		const { getRequestHeaders, setResponseHeader } = await import(
			"@tanstack/react-start/server"
		);
		const { requireActor } = await import("#/features/access/access.server");
		const { configureFeed } = await import("./simplefin.server");
		const { AccountingError } = await import("./setup.server");
		setResponseHeader("Cache-Control", "private, no-store");
		try {
			await configureFeed(await requireActor(getRequestHeaders()), data);
			return { error: null };
		} catch (error) {
			return {
				error:
					error instanceof AccountingError
						? error.message
						: "Feed unavailable. Review the connection before retrying.",
			};
		}
	});
