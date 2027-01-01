import { createServerFn } from "@tanstack/react-start";
import { refused } from "#/lib/public-error";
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
	} catch (error) {
		throw refused(error, "Accounting unavailable");
	}
});

export const getPosting = createServerFn({ method: "POST" }).handler(
	async () => {
		const { getRequestHeaders, setResponseHeader } = await import(
			"@tanstack/react-start/server"
		);
		const { requireActor } = await import("#/features/access/access.server");
		const { readPosting } = await import("./posting.server");
		setResponseHeader("Cache-Control", "private, no-store");
		try {
			return await readPosting(await requireActor(getRequestHeaders()));
		} catch (error) {
			throw refused(error, "Accounting unavailable");
		}
	},
);

export const saveSetup = createServerFn({ method: "POST" })
	.validator(changeSchema)
	.handler(async ({ data }) => {
		const { getRequestHeaders, setResponseHeader } = await import(
			"@tanstack/react-start/server"
		);
		const { requireActor } = await import("#/features/access/access.server");
		const { changeSetup } = await import("./setup.server");
		setResponseHeader("Cache-Control", "private, no-store");
		try {
			await changeSetup(await requireActor(getRequestHeaders()), data);
			return { error: null };
		} catch (error) {
			const { refusalText } = await import("#/lib/fault.server");
			return {
				error: refusalText(
					error,
					"Unable to confirm this change. Refresh and check your access.",
				),
			};
		}
	});
