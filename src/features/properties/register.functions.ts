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

import { transfer } from "./transfer";
export const previewTransfer = createServerFn({ method: "POST" })
	.validator(z.uuid())
	.handler(async ({ data }) => {
		const { request } = await import("./request.server");
		const { previewSale } = await import("./transfer.server");
		const { db } = await import("#/db");
		return request((_, a) => previewSale(db, a, data));
	});
export const confirmTransfer = createServerFn({ method: "POST" })
	.validator(transfer)
	.handler(async ({ data }) => {
		const { request } = await import("./request.server");
		const { confirmSale } = await import("./transfer.server");
		const { db } = await import("#/db");
		const { refusalText } = await import("#/lib/fault.server");
		try {
			const { pending } = await request((_, a) => confirmSale(db, a, data));
			return { pending, error: null };
		} catch (error) {
			return {
				pending: [],
				error: refusalText(
					error,
					"Cannot confirm transfer. Refresh and check parties, dates, outstanding items and permissions.",
				),
			};
		}
	});
