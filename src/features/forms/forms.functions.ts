import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
export const openForm = createServerFn({ method: "POST" })
	.validator(z.string().max(200))
	.handler(async ({ data }) => {
		const { gate } = await import("../protection/guard.server");
		await gate("lookup");
		const { open } = await import("./request.server");
		try {
			return await open(data);
		} catch (error) {
			(await import("#/lib/fault.server")).report(error, "open form");
			return null;
		}
	});

import { followup as input, reviewInput, route } from "./review-input";
export const listRequests = createServerFn({ method: "POST" }).handler(
	async () => {
		const { withReview } = await import("./request.server");
		return withReview((review, actor) => review.list(actor));
	},
);
export const listQuarantine = createServerFn({ method: "POST" }).handler(
	async () => {
		const { quarantine, withReview } = await import("./request.server");
		return withReview((_, actor) => quarantine.list(actor));
	},
);
export const decideQuarantine = createServerFn({ method: "POST" })
	.validator(
		z.strictObject({ id: z.uuid(), action: z.enum(["release", "discard"]) }),
	)
	.handler(async ({ data }) => {
		const { quarantine, withReview } = await import("./request.server");
		return withReview(async (_, actor) => {
			await quarantine.decide(actor, data.id, data.action);
			return true;
		});
	});
export const readRequest = createServerFn({ method: "POST" })
	.validator(z.uuid())
	.handler(async ({ data }) => {
		const { withReview } = await import("./request.server");
		return withReview((review, actor) => review.detail(actor, data));
	});
export const updateRequest = createServerFn({ method: "POST" })
	.validator(reviewInput)
	.handler(async ({ data }) => {
		const { withReview } = await import("./request.server");
		return withReview(async (review, actor) => {
			await review.apply(actor, data);
			return true;
		});
	});
export const destinationChoices = createServerFn({ method: "POST" })
	.validator(z.enum(["forms.manage", "forms.assign"]))
	.handler(async ({ data }) => {
		const { choices } = await import("./request.server");
		return choices(data);
	});
export const reviewerChoices = createServerFn({ method: "POST" })
	.validator(route)
	.handler(async ({ data }) => {
		const { reviewerChoices } = await import("./request.server");
		return reviewerChoices(data);
	});
export const externalFollowup = createServerFn({ method: "POST" })
	.validator(input)
	.handler(async ({ data }) => {
		const { gate } = await import("../protection/guard.server");
		await gate("lookup");
		const { followup } = await import("./request.server");
		return followup(data);
	});

import { processing } from "./processing";
export const loadProcessing = createServerFn({ method: "POST" })
	.validator(z.uuid())
	.handler(async ({ data }) => {
		const { withReview } = await import("./request.server");
		const { desk } = await import("./processing.server");
		const { db } = await import("#/db");
		return withReview((_, a) => desk(db, a, data));
	});
export const updateProcessing = createServerFn({ method: "POST" })
	.validator(processing)
	.handler(async ({ data }) => {
		const { withReview } = await import("./request.server");
		const { processRequest } = await import("./processing.server");
		const { db } = await import("#/db");
		const { refusalText } = await import("#/lib/fault.server");
		try {
			await withReview((_, a) => processRequest(db, a, data));
			return { error: null };
		} catch (error) {
			return {
				error: refusalText(
					error,
					"Unable to save. Check authority, dates, account mappings and current balances.",
				),
			};
		}
	});

import { closingChange, closingInput, nearInput } from "./closing";

const closings = async () => ({
	...(await import("./request.server")),
	...(await import("./closings.server")),
	db: (await import("#/db")).db,
});
export const loadClosingChoices = createServerFn({ method: "POST" })
	.validator(z.string().trim().max(120))
	.handler(async ({ data }) => {
		const { withReview, closingChoices, db } = await closings();
		return withReview((_, a) => closingChoices(db, a, data));
	});
export const loadClosingsNear = createServerFn({ method: "POST" })
	.validator(nearInput)
	.handler(async ({ data }) => {
		const { withReview, closingsNear, db } = await closings();
		return withReview((_, a) => closingsNear(db, a, data));
	});
export const loadHomeClosings = createServerFn({ method: "POST" })
	.validator(z.uuid())
	.handler(async ({ data }) => {
		const { withReview, closingsOfHome, db } = await closings();
		return withReview((_, a) => closingsOfHome(db, a, data));
	});
export const saveClosing = createServerFn({ method: "POST" })
	.validator(closingInput)
	.handler(async ({ data }) => {
		const { withReview, recordClosing, db } = await closings();
		return withReview((_, a) => recordClosing(db, a, data));
	});
export const updateClosing = createServerFn({ method: "POST" })
	.validator(closingChange)
	.handler(async ({ data }) => {
		const { withReview, changeClosing, db } = await closings();
		return withReview(async (_, a) => {
			await changeClosing(db, a, data);
			return true;
		});
	});
