import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import type { Edit } from "./input";
export const publicSite = createServerFn({ method: "GET" }).handler(
	async () => {
		const { read } = await import("./request.server");
		try {
			return await read();
		} catch {
			throw new Error("Site unavailable");
		}
	},
);
export const availableForms = createServerFn({ method: "POST" }).handler(
	async () => {
		const { available } = await import("./request.server");
		try {
			return await available();
		} catch {
			throw new Error("Forms unavailable");
		}
	},
);
export const readWorkspace = createServerFn({ method: "POST" })
	.validator(z.boolean())
	.handler(async ({ data }) => {
		const { edit } = await import("./request.server");
		try {
			return await edit(data);
		} catch {
			throw new Error("Editor unavailable");
		}
	});
export const updateWorkspace = createServerFn({ method: "POST" })
	.validator((input: { forms: boolean; change: Edit }) => input)
	.handler(async ({ data }) => {
		const { save } = await import("./request.server");
		try {
			if (typeof data.forms !== "boolean") return null;
			return await save(data.forms, data.change);
		} catch {
			return null;
		}
	});
