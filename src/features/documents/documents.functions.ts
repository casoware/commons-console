import { createServerFn } from "@tanstack/react-start";
import { listInput, releaseInput } from "./input";

async function context() {
	const { getRequestHeaders, setResponseHeader } = await import(
		"@tanstack/react-start/server"
	);
	setResponseHeader("Cache-Control", "private, no-store");
	const { documentActor, library } = await import("./request.server");
	return { actor: await documentActor(getRequestHeaders()), library };
}
export const listDocuments = createServerFn({ method: "POST" })
	.validator(listInput)
	.handler(async ({ data }) => {
		try {
			const { actor, library } = await context();
			if (actor) return await library.list(actor, data);
		} catch {}
		throw new Error("Documents unavailable");
	});
export const listPublicDocuments = createServerFn({ method: "POST" })
	.validator(listInput)
	.handler(async ({ data }) => {
		try {
			const { library } = await context();
			return await library.list(null, data);
		} catch {
			throw new Error("Documents unavailable");
		}
	});
export const exportDocuments = createServerFn({ method: "POST" })
	.validator(listInput)
	.handler(async ({ data }) => {
		try {
			const { actor, library } = await context();
			if (actor) return await library.list(actor, data, true);
		} catch {}
		throw new Error("Export unavailable");
	});
export const changeRelease = createServerFn({ method: "POST" })
	.validator(releaseInput)
	.handler(async ({ data }) => {
		try {
			const { actor, library } = await context();
			if (actor) {
				await library.release(actor, data);
				return true;
			}
		} catch {}
		return false;
	});
