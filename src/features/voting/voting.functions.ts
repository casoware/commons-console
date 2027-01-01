import { createServerFn } from "@tanstack/react-start";
import { refused } from "#/lib/public-error";
import type { Input } from "./model";
export const votingDesk = createServerFn({ method: "POST" }).handler(
	async () => {
		try {
			return await (await import("./request.server")).read();
		} catch (error) {
			throw refused(error, "Voting unavailable");
		}
	},
);
export const currentVotes = createServerFn({ method: "POST" }).handler(
	async () => {
		try {
			return await (await import("./request.server")).upcoming();
		} catch (error) {
			throw refused(error, "Voting unavailable");
		}
	},
);
export const updateVote = createServerFn({ method: "POST" })
	.validator((x: Input) => x)
	.handler(async ({ data }) => {
		try {
			return await (await import("./request.server")).submit(data);
		} catch (error) {
			(await import("#/lib/fault.server")).report(error, "update vote");
			return { ok: false as const, message: undefined };
		}
	});
