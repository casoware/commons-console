import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { checkoutSchema, collectionAction, paymentAction } from "./model";

export const getMethods = createServerFn({ method: "POST" }).handler(
	async () => {
		const { action } = await import("../billing/actions.server");
		const { homeMethods } = await import("./checkout.server");
		return action(homeMethods);
	},
);
export const startCheckout = createServerFn({ method: "POST" })
	.validator(checkoutSchema)
	.handler(async ({ data }) => {
		const { action } = await import("../billing/actions.server");
		const { checkout } = await import("./checkout.server");
		return action((actor) => checkout(actor, data));
	});
export const stopAutomatic = createServerFn({ method: "POST" })
	.validator(z.uuid())
	.handler(async ({ data }) => {
		const { action } = await import("../billing/actions.server");
		const { cancelMandate } = await import("./checkout.server");
		return action((actor) => cancelMandate(actor, data));
	});
export const getProcessor = createServerFn({ method: "POST" }).handler(
	async () => {
		const { action } = await import("../billing/actions.server");
		const { readProcessor } = await import("./operations.server");
		return action(readProcessor);
	},
);
export const saveProcessor = createServerFn({ method: "POST" })
	.validator(paymentAction)
	.handler(async ({ data }) => {
		const { action } = await import("../billing/actions.server");
		const { paymentChange } = await import("./operations.server");
		return action((actor) => paymentChange(actor, data));
	});
export const getCollections = createServerFn({ method: "POST" })
	.validator(z.iso.date().optional())
	.handler(async ({ data }) => {
		const { action } = await import("../billing/actions.server");
		const { readCollections } = await import("./collections.server");
		return action((actor) => readCollections(actor, undefined, data));
	});
export const saveCollections = createServerFn({ method: "POST" })
	.validator(collectionAction)
	.handler(async ({ data }) => {
		const { action } = await import("../billing/actions.server");
		const { changeCollections } = await import("./collections.server");
		return action((actor) => changeCollections(actor, data));
	});
