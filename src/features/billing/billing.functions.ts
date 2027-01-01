import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { deliverySchema, issueAction } from "./model";

export const getBilling = createServerFn({ method: "POST" }).handler(
	async () => {
		const { action } = await import("./actions.server");
		const { readBilling } = await import("./read.server");
		return action(readBilling);
	},
);
export const getHomeBilling = createServerFn({ method: "POST" }).handler(
	async () => {
		const { action } = await import("./actions.server");
		const { residentBilling } = await import("./read.server");
		return action(residentBilling);
	},
);
export const getInstructions = createServerFn({ method: "POST" })
	.validator(z.uuid())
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
		const { propertyMoney } = await import("./imported.server");
		return action((actor) => propertyMoney(actor, data));
	});
