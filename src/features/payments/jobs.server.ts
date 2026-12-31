import { z } from "zod";
import { defineJob } from "#/integrations/jobs/types";

const queue = {
	deleteAfterSeconds: 86400,
	expireInSeconds: 180,
	retryDelay: 30,
	retryLimit: 5,
	retryBackoff: true,
	retryDelayMax: 900,
};
export const paymentEvent = defineJob({
	payload: z.strictObject({ id: z.uuid() }),
	queue,
	async handler({ id }) {
		try {
			const { processEvent } = await import("./webhook.server");
			return await processEvent(id);
		} catch {
			throw new Error("Payment reconciliation unavailable");
		}
	},
});
export const billingSchedule = defineJob({
	payload: z.strictObject({}),
	queue,
	async handler() {
		try {
			const { retryEvents } = await import("./webhook.server");
			const { runMandates } = await import("./mandate.server");
			const { runCollections } = await import("./collections.server");
			await retryEvents();
			await runMandates();
			await runCollections();
			return {};
		} catch {
			throw new Error("Billing schedule unavailable");
		}
	},
});
