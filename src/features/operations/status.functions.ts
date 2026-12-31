import { createServerFn } from "@tanstack/react-start";
import type { Change } from "./model";
export const overview = createServerFn({ method: "POST" }).handler(async () => {
	try {
		return await (await import("./request.server")).read();
	} catch {
		throw new Error("Operations unavailable");
	}
});
export const record = createServerFn({ method: "POST" })
	.validator((data: Change) => data)
	.handler(async ({ data }) => {
		try {
			await (await import("./request.server")).submit(data);
			return true;
		} catch {
			return false;
		}
	});
