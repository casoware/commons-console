import { createServerFn } from "@tanstack/react-start";
import {
	getRequestHeaders,
	setResponseHeader,
} from "@tanstack/react-start/server";
import { z } from "zod";

export const readRecovery = createServerFn({ method: "POST" }).handler(
	async () => {
		setResponseHeader("Cache-Control", "private, no-store");
		const { requireActor } = await import("../access/access.server");
		const { recoveryOptions } = await import("./recovery.server");
		try {
			return await recoveryOptions(await requireActor(getRequestHeaders()));
		} catch (error) {
			(await import("#/lib/fault.server")).report(error, "recovery");
			return null;
		}
	},
);
export const changeRecovery = createServerFn({ method: "POST" })
	.validator(
		z.union([
			z.strictObject({
				targetId: z.string().min(1).max(128),
				evidenceId: z.uuid(),
				approved: z.literal(true),
			}),
			z.strictObject({ cancel: z.uuid() }),
		]),
	)
	.handler(async ({ data }) => {
		setResponseHeader("Cache-Control", "private, no-store");
		const { requireActor } = await import("../access/access.server");
		const { authorizeRecovery, cancelRecovery } = await import(
			"./recovery.server"
		);
		try {
			const actor = await requireActor(getRequestHeaders());
			if ("cancel" in data) await cancelRecovery(actor, data.cancel);
			else await authorizeRecovery(actor, data);
			return true;
		} catch (error) {
			(await import("#/lib/fault.server")).report(error, "recovery");
			return false;
		}
	});

export const finishRecovery = createServerFn({ method: "POST" })
	.validator(
		z.strictObject({
			token: z.string().length(43),
			password: z.string().min(12).max(128),
		}),
	)
	.handler(async ({ data }) => {
		setResponseHeader("Cache-Control", "private, no-store");
		const { gate } = await import("../protection/guard.server");
		await gate("signIn");
		const { completeRecovery } = await import("./recovery.server");
		try {
			await completeRecovery(data.token, data.password);
			return true;
		} catch (error) {
			(await import("#/lib/fault.server")).report(error, "recovery");
			return false;
		}
	});
