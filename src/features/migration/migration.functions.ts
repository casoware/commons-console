import { createServerFn } from "@tanstack/react-start";
import {
	getRequestHeaders,
	setResponseHeader,
} from "@tanstack/react-start/server";
import { z } from "zod";
import { edit, trial } from "./input";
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
export const checkMapping = createServerFn({ method: "POST" })
	.validator(trial)
	.handler(async ({ data }) => {
		setResponseHeader("Cache-Control", "private, no-store");
		const { probe } = await import("./request.server");
		return probe(getRequestHeaders(), data);
	});

import { historyAction } from "./history-model";
import { presetEdit } from "./public-model";
export const loadArchive = createServerFn({ method: "POST" })
	.validator(z.string().trim().max(120))
	.handler(async ({ data }) => {
		setResponseHeader("Cache-Control", "private, no-store");
		const { readArchive } = await import("./request.server");
		return readArchive(getRequestHeaders(), data);
	});
export const runHistory = createServerFn({ method: "POST" })
	.validator(historyAction)
	.handler(async ({ data }) => {
		setResponseHeader("Cache-Control", "private, no-store");
		const { runHistory } = await import("./request.server");
		return runHistory(getRequestHeaders(), data);
	});
export const keepPreset = createServerFn({ method: "POST" })
	.validator(presetEdit)
	.handler(async ({ data }) => {
		setResponseHeader("Cache-Control", "private, no-store");
		const { keepPreset } = await import("./request.server");
		return keepPreset(getRequestHeaders(), data);
	});
