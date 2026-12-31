import { createServerFn } from "@tanstack/react-start";
import { command, query } from "./input";
export const readCorrespondence = createServerFn({ method: "POST" })
	.validator(query)
	.handler(async ({ data }) => (await import("./request.server")).load(data));
export const editCorrespondence = createServerFn({ method: "POST" })
	.validator(command)
	.handler(async ({ data }) => (await import("./request.server")).save(data));
