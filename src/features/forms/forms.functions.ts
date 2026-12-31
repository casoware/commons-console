import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
export const openForm = createServerFn({ method: "POST" })
	.validator(z.uuid())
	.handler(async ({ data }) => {
		const { open } = await import("./request.server");
		try {
			return await open(data);
		} catch {
			return null;
		}
	});

import { followup as input, reviewInput } from "./review-input";
export const listRequests = createServerFn({ method: "POST" }).handler(
	async () => {
		const { withReview } = await import("./request.server");
		return withReview((review, actor) => review.list(actor));
	},
);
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
export const externalFollowup = createServerFn({ method: "POST" })
	.validator(input)
	.handler(async ({ data }) => {
		const { followup } = await import("./request.server");
		return followup(data);
	});
