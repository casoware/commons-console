import { createServerFn } from "@tanstack/react-start";
import {
	getRequestHeaders,
	setResponseHeader,
} from "@tanstack/react-start/server";
import { command, selection } from "./input";
export const readDirectory = createServerFn({ method: "POST" })
	.validator(selection)
	.handler(async ({ data }) => {
		setResponseHeader("Cache-Control", "private, no-store");
		const { read } = await import("./service.server");
		return read(getRequestHeaders(), data);
	});
export const applyChange = createServerFn({ method: "POST" })
	.validator(command)
	.handler(async ({ data }) => {
		setResponseHeader("Cache-Control", "private, no-store");
		const { change } = await import("./service.server");
		return change(getRequestHeaders(), data);
	});
