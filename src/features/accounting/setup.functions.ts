import { createServerFn } from "@tanstack/react-start";
import { changeSchema } from "./setup";

export const getSetup = createServerFn({ method: "POST" }).handler(async () => {
	const { getRequestHeaders, setResponseHeader } = await import(
		"@tanstack/react-start/server"
	);
	const { requireActor } = await import("#/features/access/access.server");
	const { readSetup } = await import("./setup.server");
	setResponseHeader("Cache-Control", "private, no-store");
	try {
		return await readSetup(await requireActor(getRequestHeaders()));
	} catch {
		throw new Error("Accounting unavailable");
	}
});

export const saveSetup = createServerFn({ method: "POST" })
	.validator(changeSchema)
	.handler(async ({ data }) => {
		const { getRequestHeaders, setResponseHeader } = await import(
			"@tanstack/react-start/server"
		);
		const { requireActor } = await import("#/features/access/access.server");
		const { changeSetup, AccountingError } = await import("./setup.server");
		setResponseHeader("Cache-Control", "private, no-store");
		try {
			await changeSetup(await requireActor(getRequestHeaders()), data);
			return { error: null };
		} catch (error) {
			return {
				error:
					error instanceof AccountingError
						? error.message
						: "Unable to confirm this change. Refresh and check your access.",
			};
		}
	});
