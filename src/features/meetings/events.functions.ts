import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import type { Edit } from "../communications/input";
import type { Change } from "./input";
export const readEvents = createServerFn({ method: "POST" }).handler(
	async () => {
		try {
			return await (await import("./request.server")).readEvents();
		} catch {
			throw new Error("Calendar unavailable");
		}
	},
);
export const readDesk = createServerFn({ method: "POST" }).handler(async () => {
	try {
		return await (await import("./request.server")).readDesk();
	} catch {
		throw new Error("Announcements unavailable");
	}
});
export const dashboard = createServerFn({ method: "POST" }).handler(
	async () => {
		try {
			return await (await import("./request.server")).dashboard();
		} catch {
			throw new Error("Updates unavailable");
		}
	},
);
export const changeEvent = createServerFn({ method: "POST" })
	.validator((x: Change) => x)
	.handler(async ({ data }) => {
		try {
			return await (await import("./request.server")).changeEvent(data);
		} catch {
			return { ok: false as const, message: undefined };
		}
	});
export const changeNotice = createServerFn({ method: "POST" })
	.validator((x: Edit) => x)
	.handler(async ({ data }) => {
		try {
			await (await import("./request.server")).changeNotice(data);
			return true;
		} catch {
			return false;
		}
	});
export const unsubscribe = createServerFn({ method: "POST" })
	.validator(z.string().length(43))
	.handler(async ({ data }) => {
		const { gate } = await import("../protection/guard.server");
		await gate("lookup");
		try {
			return await (await import("./request.server")).stop(data);
		} catch {
			return false;
		}
	});
