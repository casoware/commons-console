import { createServerFn } from "@tanstack/react-start";
import type { LimitsInput } from "./model";

export const readProtection = createServerFn({ method: "POST" }).handler(
	async () => {
		const { request } = await import("./request.server");
		return request((s, db, actor, incoming) =>
			s.readProtection(db, actor, incoming),
		);
	},
);
export const saveProtection = createServerFn({ method: "POST" })
	.validator((data: LimitsInput) => data)
	.handler(async ({ data }) => {
		const { request } = await import("./request.server");
		return request((s, db, actor) => s.saveProtection(db, actor, data));
	});
