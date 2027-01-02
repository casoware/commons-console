import { createServerFn } from "@tanstack/react-start";
import { mailingAction } from "./mailings";

export const getMailings = createServerFn({ method: "POST" }).handler(
	async () => {
		const { action } = await import("../billing/actions.server");
		const { readMailings } = await import("./mailings.server");
		return action((actor) => readMailings(actor));
	},
);
export const saveMailing = createServerFn({ method: "POST" })
	.validator(mailingAction)
	.handler(async ({ data }) => {
		const { action } = await import("../billing/actions.server");
		const { changeMailing } = await import("./mailings.server");
		return action((actor) => changeMailing(actor, data));
	});
