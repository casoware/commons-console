import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";

export const listDocuments = createServerFn({ method: "POST" })
	.validator(
		z.strictObject({
			page: z.int().min(0).max(1000000),
			documentId: z.uuid().optional(),
		}),
	)
	.handler(async ({ data }) => {
		const { getRequestHeaders, setResponseHeader } = await import(
			"@tanstack/react-start/server"
		);
		setResponseHeader("Cache-Control", "private, no-store");
		const { documentActor, library } = await import("./request.server");
		try {
			const actor = await documentActor(getRequestHeaders());
			if (actor) return await library.list(actor, data);
		} catch {
			// Keep database and session errors on the server.
		}
		throw new Error("Documents unavailable");
	});
