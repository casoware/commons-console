import { z } from "zod";
import { defineJob } from "#/integrations/jobs/types";

/** Removes counts that ended and doubtful submissions nobody decided about. */
export const protectionPrune = defineJob({
	payload: z.strictObject({}),
	queue: {
		deleteAfterSeconds: 86400,
		expireInSeconds: 120,
		retryDelay: 60,
		retryLimit: 3,
	},
	async handler() {
		const { db } = await import("#/db");
		const { prune } = await import("./limiter.server");
		const { createQuarantine } = await import("../forms/quarantine.server");
		return {
			counts: await prune(db),
			submissions: await createQuarantine(db).expire(),
		};
	},
});
