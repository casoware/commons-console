import { createServerFn } from "@tanstack/react-start";
import type { Input } from "./model";
export const votingDesk = createServerFn({ method: "POST" }).handler(
	async () => {
		try {
			return await (await import("./request.server")).read();
		} catch {
			throw new Error("Voting unavailable");
		}
	},
);
export const currentVotes = createServerFn({ method: "POST" }).handler(
	async () => {
		try {
			return await (await import("./request.server")).upcoming();
		} catch {
			throw new Error("Voting unavailable");
		}
	},
);
export const updateVote = createServerFn({ method: "POST" })
	.validator((x: Input) => x)
	.handler(async ({ data }) => {
		try {
			return await (await import("./request.server")).submit(data);
		} catch {
			return { ok: false as const, message: undefined };
		}
	});
