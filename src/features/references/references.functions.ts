import { createServerFn } from "@tanstack/react-start";
import {
	getRequestHeaders,
	setResponseHeader,
} from "@tanstack/react-start/server";
import { z } from "zod";
import { screens } from "./kinds";

/**
 * The reference of the record that a message names by its ID. Messages that
 * the application sent before records had references do that.
 */
export const referenceInMail = createServerFn({ method: "POST" })
	.validator(z.strictObject({ screen: z.enum(screens), id: z.uuid() }))
	.handler(async ({ data }) => {
		setResponseHeader("Cache-Control", "private, no-store");
		const { db } = await import("#/db");
		const { requireActor } = await import("../access/access.server");
		const { referenceForMail } = await import("./open.server");
		return referenceForMail(
			db,
			await requireActor(getRequestHeaders()),
			data.screen,
			data.id,
		);
	});
export const openReference = createServerFn({ method: "POST" })
	.validator(
		z.strictObject({
			screen: z.enum(screens),
			reference: z.string().max(200),
		}),
	)
	.handler(async ({ data }) => {
		setResponseHeader("Cache-Control", "private, no-store");
		const { db } = await import("#/db");
		const { requireActor } = await import("../access/access.server");
		const { openRecord } = await import("./open.server");
		return openRecord(
			db,
			await requireActor(getRequestHeaders()),
			data.screen,
			data.reference,
		);
	});
