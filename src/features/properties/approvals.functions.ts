import { createServerFn } from "@tanstack/react-start";
import { requestDecision } from "./input";

export const listRequests = createServerFn({ method: "GET" }).handler(
	async () => {
		const { request } = await import("./request.server");
		const { readRequests } = await import("./approvals.server");
		const { db } = await import("#/db");
		return request((_, a) => readRequests(db, a));
	},
);
export const decide = createServerFn({ method: "POST" })
	.validator(requestDecision)
	.handler(async ({ data }) => {
		const { request } = await import("./request.server");
		const { decideRequests } = await import("./approvals.server");
		const { db } = await import("#/db");
		return request((_, a) => decideRequests(db, a, data));
	});
