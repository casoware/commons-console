import { createServerFn } from "@tanstack/react-start";
import { answer } from "./communication";

export const readCommunication = createServerFn({ method: "GET" }).handler(
	async () => {
		const { request } = await import("./request.server");
		const { readCommunication } = await import("./communication.server");
		const { db } = await import("#/db");
		return request((_, a) => readCommunication(db, a));
	},
);
export const chooseCommunication = createServerFn({ method: "POST" })
	.validator(answer)
	.handler(async ({ data }) => {
		const { request } = await import("./request.server");
		const { chooseCommunication } = await import("./communication.server");
		const { db } = await import("#/db");
		const { refusalText } = await import("#/lib/fault.server");
		return request(async (_, a) => {
			try {
				await chooseCommunication(db, a, data === "yes");
				return null;
			} catch (error) {
				return refusalText(error, "Could not save. Refresh and try again.");
			}
		});
	});
