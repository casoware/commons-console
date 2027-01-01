import { createServerFn } from "@tanstack/react-start";
import { refused } from "#/lib/public-error";

export const getFigures = createServerFn({ method: "POST" }).handler(
	async () => {
		const { getRequestHeaders, setResponseHeader } = await import(
			"@tanstack/react-start/server"
		);
		const { requireActor } = await import("#/features/access/access.server");
		const { readFigures } = await import("./figures.server");
		setResponseHeader("Cache-Control", "private, no-store");
		try {
			return await readFigures(await requireActor(getRequestHeaders()));
		} catch (error) {
			throw refused(error, "Accounting unavailable");
		}
	},
);
