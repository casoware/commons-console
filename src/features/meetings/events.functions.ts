import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { refused } from "#/lib/public-error";
import type { Edit } from "../communications/input";
import type { Change } from "./input";
export const readEvents = createServerFn({ method: "POST" }).handler(
	async () => {
		try {
			return await (await import("./request.server")).readEvents();
		} catch (error) {
			throw refused(error, "Calendar unavailable");
		}
	},
);
/** What happens on the days of a month, or from it on. */
export const readDates = createServerFn({ method: "GET" })
	.validator(
		z.strictObject({
			month: z
				.string()
				.regex(/^(19|20)\d\d-(0[1-9]|1[0-2])$/)
				.optional(),
			months: z.int().min(1).max(3),
		}),
	)
	.handler(async ({ data }) => {
		try {
			return await (await import("./request.server")).readDates(
				data.month,
				data.months,
			);
		} catch (error) {
			throw refused(error, "Calendar unavailable");
		}
	});
export const readDesk = createServerFn({ method: "POST" }).handler(async () => {
	try {
		return await (await import("./request.server")).readDesk();
	} catch (error) {
		throw refused(error, "Announcements unavailable");
	}
});
export const dashboard = createServerFn({ method: "POST" }).handler(
	async () => {
		try {
			return await (await import("./request.server")).dashboard();
		} catch (error) {
			throw refused(error, "Updates unavailable");
		}
	},
);
export const changeEvent = createServerFn({ method: "POST" })
	.validator((x: Change) => x)
	.handler(async ({ data }) => {
		try {
			return await (await import("./request.server")).changeEvent(data);
		} catch (error) {
			(await import("#/lib/fault.server")).report(error, "update event");
			return { ok: false as const, message: undefined };
		}
	});
export const changeNotice = createServerFn({ method: "POST" })
	.validator((x: Edit) => x)
	.handler(async ({ data }) => {
		try {
			await (await import("./request.server")).changeNotice(data);
			return true;
		} catch (error) {
			(await import("#/lib/fault.server")).report(error, "update event");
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
		} catch (error) {
			(await import("#/lib/fault.server")).report(error, "update event");
			return false;
		}
	});
