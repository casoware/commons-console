import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";

/** Everything the overview shows: what waits, and what is due for a decision. */
export const overview = createServerFn({ method: "GET" }).handler(async () => {
	const { read } = await import("./request.server");
	return read();
});
/** What waits, for the numbers in the menu. */
export const menuCounts = createServerFn({ method: "GET" }).handler(
	async () => {
		const { counts } = await import("./request.server");
		return counts();
	},
);
const day = z.iso.date().refine((text) => !text.startsWith("0000"));
/** What each fund held at the bank in another period. */
export const cashFor = createServerFn({ method: "GET" })
	.validator(
		z
			.strictObject({ from: day, to: day })
			.refine(({ from, to }) => from <= to, "The period ends before it starts"),
	)
	.handler(async ({ data }) =>
		(await import("./request.server")).cashFor(data),
	);
