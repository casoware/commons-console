import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import {
	heldAction,
	heldQuery,
	type LimitsInput,
	type SharedList,
} from "./model";

export const limitStatus = createServerFn({ method: "GET" }).handler(
	async () => {
		const { request } = await import("./request.server");
		return request((s, db, actor) => s.limitStatus(db, actor));
	},
);
export const heldAmong = createServerFn({ method: "POST" })
	.validator(z.array(z.string().max(254)).max(1000))
	.handler(async ({ data }) => {
		const { request } = await import("./request.server");
		return request((s, db, actor) => s.heldAmong(db, actor, data));
	});
export const readLimits = createServerFn({ method: "POST" }).handler(
	async () => {
		const { request } = await import("./request.server");
		return request((s, db, actor) => s.readLimits(db, actor));
	},
);
export const confirmLimits = createServerFn({ method: "POST" })
	.validator(z.int().nonnegative())
	.handler(async ({ data }) => {
		const { request } = await import("./request.server");
		return request((s, db, actor) => s.confirmLimits(db, actor, data));
	});
export const saveLimits = createServerFn({ method: "POST" })
	.validator((data: LimitsInput) => data)
	.handler(async ({ data }) => {
		const { request } = await import("./request.server");
		return request((s, db, actor) => s.saveLimits(db, actor, data));
	});
export const readShared = createServerFn({ method: "POST" }).handler(
	async () => {
		const { request } = await import("./request.server");
		return request((s, db, actor) => s.readShared(db, actor));
	},
);
export const saveShared = createServerFn({ method: "POST" })
	.validator((data: SharedList) => data)
	.handler(async ({ data }) => {
		const { request } = await import("./request.server");
		return request((s, db, actor) => s.saveShared(db, actor, data));
	});
export const listHeld = createServerFn({ method: "POST" })
	.validator(heldQuery)
	.handler(async ({ data }) => {
		const { request } = await import("./request.server");
		return request((s, db, actor) => s.listHeld(db, actor, data));
	});
export const changeHeld = createServerFn({ method: "POST" })
	.validator(heldAction)
	.handler(async ({ data }) => {
		const { request } = await import("./request.server");
		return request((s, db, actor) => s.changeHeld(db, actor, data));
	});
