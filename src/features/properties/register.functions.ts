import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";

export const readRegister = createServerFn({ method: "POST" })
	.validator(z.strictObject({ propertyId: z.uuid().optional() }))
	.handler(async ({ data }) => {
		const { request } = await import("./request.server");
		return request((register, actor) => register.read(actor, data.propertyId));
	});

export const saveRegister = createServerFn({ method: "POST" })
	.validator((data: Record<string, string | number>) => data)
	.handler(async ({ data }) => {
		const { request } = await import("./request.server");
		return request((register, actor) => register.save(actor, data));
	});

export const readResident = createServerFn({ method: "POST" }).handler(
	async () => {
		const { request } = await import("./request.server");
		return request((service, actor) => service.resident(actor));
	},
);
export const updateHousehold = createServerFn({ method: "POST" })
	.validator((data: Record<string, string | number>) => data)
	.handler(async ({ data }) => {
		const { request } = await import("./request.server");
		return request((service, actor) => service.updateHousehold(actor, data));
	});
