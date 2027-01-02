import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { cycleAction } from "./cycle";
import { deliverySchema, issueAction } from "./model";

export const getBilling = createServerFn({ method: "POST" }).handler(
	async () => {
		const { action } = await import("./actions.server");
		const { readBilling } = await import("./read.server");
		return action(readBilling);
	},
);
export const getReceivables = createServerFn({ method: "POST" })
	.validator(
		z.strictObject({
			from: z.iso.date().optional(),
			to: z.iso.date().optional(),
		}),
	)
	.handler(async ({ data }) => {
		const { action } = await import("./actions.server");
		const { receivables } = await import("./receivables.server");
		return action((actor) => receivables(actor, data));
	});
export const getHomeBilling = createServerFn({ method: "POST" }).handler(
	async () => {
		const { action } = await import("./actions.server");
		const { residentBilling } = await import("./read.server");
		return action(residentBilling);
	},
);
export const getInstructions = createServerFn({ method: "POST" })
	.validator(z.array(z.uuid()).min(1).max(100))
	.handler(async ({ data }) => {
		const { action } = await import("./actions.server");
		const { paymentInstructions } = await import("./read.server");
		return action((actor) => paymentInstructions(actor, data));
	});
export const saveBilling = createServerFn({ method: "POST" })
	.validator(issueAction)
	.handler(async ({ data }) => {
		const { action, change } = await import("./actions.server");
		return action((actor) => change(actor, data));
	});
export const sendBilling = createServerFn({ method: "POST" })
	.validator(deliverySchema)
	.handler(async ({ data }) => {
		const { action } = await import("./actions.server");
		const { deliver } = await import("./delivery.server");
		return action((actor) => deliver(actor, data));
	});
export const getPropertyMoney = createServerFn({ method: "POST" })
	.validator(z.uuid())
	.handler(async ({ data }) => {
		const { action } = await import("./actions.server");
		const { propertyMoney } = await import("./property-money.server");
		return action((actor) => propertyMoney(actor, data));
	});
export const getCycles = createServerFn({ method: "POST" }).handler(
	async () => {
		const { action } = await import("./actions.server");
		const { readCycles } = await import("./cycle.server");
		return action((actor) => readCycles(actor));
	},
);
export const getCycle = createServerFn({ method: "POST" })
	.validator(z.uuid())
	.handler(async ({ data }) => {
		const { action } = await import("./actions.server");
		const { readCycle } = await import("./cycle.server");
		return action((actor) => readCycle(actor, data));
	});
export const saveCycle = createServerFn({ method: "POST" })
	.validator(cycleAction)
	.handler(async ({ data }) => {
		const { action } = await import("./actions.server");
		const { changeCycle } = await import("./cycle.server");
		return action((actor) => changeCycle(actor, data));
	});
