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
		const { request, explain } = await import("./request.server");
		return request((service, actor) =>
			explain(async () => ({ ok: await service.apply(actor, data) })),
		);
	});
export const previewStandardRights = createServerFn({ method: "POST" }).handler(
	async () => {
		const { request } = await import("./request.server");
		return request((service, actor) => service.previewStandard(actor));
	},
);
export const applyStandardRights = createServerFn({ method: "POST" })
	.validator(z.strictObject({ expected: z.int().min(1) }))
	.handler(async ({ data }) => {
		const { request, explain } = await import("./request.server");
		return request((service, actor) =>
			explain(async () => {
				await service.applyStandard(actor, data.expected);
				return { ok: true };
			}),
		);
	});
