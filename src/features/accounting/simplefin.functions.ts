import { createServerFn } from "@tanstack/react-start";
import { refused } from "#/lib/public-error";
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
	} catch (error) {
		throw refused(error, "Feed unavailable");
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
		const { matchNow } = await import("./matching.server");
		const { db } = await import("#/db");
		setResponseHeader("Cache-Control", "private, no-store");
		try {
			const { note, behind } = await configureFeed(
				await requireActor(getRequestHeaders()),
				data,
			);
			// More of a long first read follows, and the last part is enough.
			if (!behind) await matchNow(db);
			return { error: null, note, behind };
		} catch (error) {
			const { refusalText } = await import("#/lib/fault.server");
			return {
				error: refusalText(
					error,
					"Feed unavailable. Review the connection before retrying.",
				),
			};
		}
	});
