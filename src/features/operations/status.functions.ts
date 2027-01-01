import { createServerFn } from "@tanstack/react-start";
import { refused } from "#/lib/public-error";
import type { Change } from "./model";
export const overview = createServerFn({ method: "POST" }).handler(async () => {
	try {
		return await (await import("./request.server")).read();
	} catch (error) {
		throw refused(error, "Operations unavailable");
	}
});
export const record = createServerFn({ method: "POST" })
	.validator((data: Change) => data)
	.handler(async ({ data }) => {
		try {
			await (await import("./request.server")).submit(data);
			return true;
		} catch (error) {
			(await import("#/lib/fault.server")).report(error, "record operation");
			return false;
		}
	});
