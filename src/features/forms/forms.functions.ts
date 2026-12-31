import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
export const openForm = createServerFn({ method: "POST" })
	.validator(z.uuid())
	.handler(async ({ data }) => {
		const { open } = await import("./request.server");
		try {
			return await open(data);
		} catch {
			return null;
		}
	});
