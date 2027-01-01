import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { command } from "./input";

export const readOwnership = createServerFn({ method: "POST" }).handler(
	async () => (await import("./request.server")).load(),
);
export const readHomeTitle = createServerFn({ method: "POST" })
	.validator(z.uuid())
	.handler(async ({ data }) =>
		(await import("./request.server")).loadHome(data),
	);
export const editOwnership = createServerFn({ method: "POST" })
	.validator(command)
	.handler(async ({ data }) => (await import("./request.server")).save(data));
