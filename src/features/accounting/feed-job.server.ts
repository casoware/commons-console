import { z } from "zod";
import { defineJob } from "#/integrations/jobs/types";

export const feedSync = defineJob({
	payload: z.strictObject({}),
	queue: {
		deleteAfterSeconds: 86400,
		expireInSeconds: 90,
		retryDelay: 60,
		retryLimit: 0,
	},
	async handler(_payload, context) {
		const { scheduledSync } = await import("./simplefin.server");
		try {
			return await scheduledSync(context?.signal ?? AbortSignal.timeout(60000));
		} catch {
			throw new Error("Bank feed refresh unavailable");
		}
	},
});

/**
 * Looks every minute whether lines or entries arrived that belong together,
 * wherever they came from: the feed, a payment, a bill or an import. A quiet
 * minute costs one query. The first one after an upgrade takes what waits.
 */
export const bankMatch = defineJob({
	payload: z.strictObject({}),
	queue: {
		deleteAfterSeconds: 3600,
		expireInSeconds: 60,
		retryDelay: 60,
		retryLimit: 0,
	},
	async handler() {
		const { db } = await import("#/db");
		const { matchWaiting } = await import("./matching.server");
		return (await matchWaiting(db)) ?? { unchanged: true };
	},
});
