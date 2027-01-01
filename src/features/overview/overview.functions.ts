import { createServerFn } from "@tanstack/react-start";

/** Everything the overview shows: what waits, and what is due for a decision. */
export const overview = createServerFn({ method: "GET" }).handler(async () => {
	const { read } = await import("./request.server");
	return read();
});
