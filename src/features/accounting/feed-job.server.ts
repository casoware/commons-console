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
