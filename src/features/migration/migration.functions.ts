import { createServerFn } from "@tanstack/react-start";
import {
	getRequestHeaders,
	setResponseHeader,
} from "@tanstack/react-start/server";
import { z } from "zod";
import { edit } from "./input";
export const migrationData = createServerFn({ method: "POST" })
	.validator(
		z.strictObject({
			source: z.uuid().optional(),
			preview: z.uuid().optional(),
		}),
	)
	.handler(async ({ data }) => {
		setResponseHeader("Cache-Control", "private, no-store");
		const { read } = await import("./request.server");
		return read(getRequestHeaders(), data);
	});
export const editPreview = createServerFn({ method: "POST" })
	.validator(edit)
	.handler(async ({ data }) => {
		setResponseHeader("Cache-Control", "private, no-store");
		const { save } = await import("./request.server");
		return save(getRequestHeaders(), data);
	});
