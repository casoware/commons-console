import { createServerFn } from "@tanstack/react-start";
import {
	getRequestHeaders,
	setResponseHeader,
} from "@tanstack/react-start/server";
import { change } from "./model";
export const getCustody = createServerFn({ method: "POST" }).handler(
	async () => {
		setResponseHeader("Cache-Control", "private, no-store");
		const { read } = await import("./request.server");
		return read(getRequestHeaders());
	},
);
export const updateCustody = createServerFn({ method: "POST" })
	.validator(change)
	.handler(async ({ data }) => {
		setResponseHeader("Cache-Control", "private, no-store");
		const { save } = await import("./request.server");
		return save(getRequestHeaders(), data);
	});
