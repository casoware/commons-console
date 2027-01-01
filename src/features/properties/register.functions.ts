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

import { mergeChange, mergeNames, mergePair } from "./merge";

async function merging<T>(
	work: (
		service: typeof import("./merge.server"),
		db: typeof import("#/db").db,
		a: import("#/features/access/access.server").Actor,
	) => Promise<T>,
) {
	const { request } = await import("./request.server");
	const service = await import("./merge.server");
	const { db } = await import("#/db");
	return request((_, a) => work(service, db, a));
}
export const rehearseMerge = createServerFn({ method: "POST" })
	.validator(mergePair)
	.handler(({ data }) =>
		merging((service, db, a) => service.previewMerge(db, a, data)),
	);
export const saveMerge = createServerFn({ method: "POST" })
	.validator(mergeChange)
	.handler(({ data }) =>
		merging((service, db, a) => service.changeMerge(db, a, data)),
	);
export const readMerges = createServerFn({ method: "POST" })
	.validator(z.uuid())
	.handler(({ data }) =>
		merging((service, db, a) => service.listMerges(db, a, data)),
	);
export const findRecords = createServerFn({ method: "POST" })
	.validator(mergeNames)
	.handler(({ data }) =>
		merging((service, db, a) => service.findPair(db, a, data)),
	);
