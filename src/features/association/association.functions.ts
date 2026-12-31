import { createServerFn } from "@tanstack/react-start";
import { settings } from "./settings";

export const associationStatus = createServerFn({ method: "GET" }).handler(
	async () => {
		const { service, request } = await import("./request.server");
		return request(service.status);
	},
);
export const acceptAdministration = createServerFn({ method: "POST" }).handler(
	async () => {
		const { service, request } = await import("./request.server");
		return request(service.accept);
	},
);
export const readSettings = createServerFn({ method: "POST" }).handler(
	async () => {
		const { service, request } = await import("./request.server");
		return request(service.read);
	},
);
export const saveSettings = createServerFn({ method: "POST" })
	.validator(settings)
	.handler(async ({ data }) => {
		const { service, request } = await import("./request.server");
		return request((actor) => service.save(actor, data));
	});
