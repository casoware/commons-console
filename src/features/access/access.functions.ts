import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { change } from "./permissions";

export const accessContext = createServerFn({ method: "GET" }).handler(
	async () => {
		const { request } = await import("./request.server");
		return request((service, actor) => service.context(actor));
	},
);
export const selectOffice = createServerFn({ method: "POST" })
	.validator(z.uuid().nullable())
	.handler(async ({ data }) => {
		const { request } = await import("./request.server");
		return request((service, actor) => service.selectOffice(actor, data));
	});
export const readAccess = createServerFn({ method: "POST" }).handler(
	async () => {
		const { request } = await import("./request.server");
		return request((service, actor) => service.read(actor));
	},
);
export const updateAccess = createServerFn({ method: "POST" })
	.validator(change)
	.handler(async ({ data }) => {
		const { request } = await import("./request.server");
		return request((service, actor) => service.apply(actor, data));
	});
