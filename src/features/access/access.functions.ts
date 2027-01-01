import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import type { AccountChange } from "./accounts.server";
import { change, presetApply, presetChange, presetUse } from "./permissions";

export const accessContext = createServerFn({ method: "GET" }).handler(
	async () => {
		const { request } = await import("./request.server");
		return request((service, actor) => service.context(actor));
	},
);
export const selectOffice = createServerFn({ method: "POST" })
	// Every office the person holds, exactly one of them, or the personal account.
	.validator(z.union([z.uuid(), z.literal("every")]).nullable())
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
export const dueReviews = createServerFn({ method: "GET" }).handler(
	async () => {
		const { reviews } = await import("./request.server");
		return reviews();
	},
);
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

export const savePreset = createServerFn({ method: "POST" })
	.validator(presetChange)
	.handler(async ({ data }) => {
		const { presets, explain } = await import("./request.server");
		return presets((service, database, actor) =>
			explain(async () => {
				await service.changePreset(database, actor, data);
				return { ok: true };
			}),
		);
	});
export const reviewPreset = createServerFn({ method: "POST" })
	.validator(presetUse)
	.handler(async ({ data }) => {
		const { presets, explain } = await import("./request.server");
		return presets((service, database, actor) =>
			explain(async () => ({
				ok: true,
				review: await service.previewPreset(database, actor, data),
			})),
		);
	});
export const grantPreset = createServerFn({ method: "POST" })
	.validator(presetApply)
	.handler(async ({ data }) => {
		const { presets, explain } = await import("./request.server");
		return presets((service, database, actor) =>
			explain(async () => ({
				ok: true,
				done: await service.applyPreset(database, actor, data),
			})),
		);
	});

export const readAccounts = createServerFn({ method: "POST" }).handler(
	async () => {
		const { accounts } = await import("./request.server");
		return accounts((service, database, actor) =>
			service.listAccounts(database, actor),
		);
	},
);
export const updateAccount = createServerFn({ method: "POST" })
	.validator((data: AccountChange) => data)
	.handler(async ({ data }) => {
		const { accounts, explain } = await import("./request.server");
		return accounts((service, database, actor) =>
			explain(async () => {
				await service.changeAccount(database, actor, data);
				return { ok: true };
			}),
		);
	});
