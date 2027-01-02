import { z } from "zod";
import { defineJob } from "#/integrations/jobs/types";

// A repeated job finds the record already claimed and sends nothing.
export const billingSend = defineJob({
	payload: z.strictObject({ id: z.uuid() }),
	queue: {
		deleteAfterSeconds: 86400,
		expireInSeconds: 120,
		retryDelay: 30,
		retryLimit: 5,
		retryBackoff: true,
		retryDelayMax: 900,
	},
	async handler({ id }) {
		try {
			const { sendQueued } = await import("./delivery.server");
			await sendQueued(id);
			const { sendItem } = await import("./cycle.server");
			await sendItem(id);
			return {};
		} catch {
			throw new Error("Invoice delivery unavailable");
		}
	},
});
