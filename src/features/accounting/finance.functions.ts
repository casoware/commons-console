import { createServerFn } from "@tanstack/react-start";
import { financeChange } from "./finance";

export const getFinance = createServerFn({ method: "POST" }).handler(
	async () => {
		const { getRequestHeaders, setResponseHeader } = await import(
			"@tanstack/react-start/server"
		);
		const { requireActor } = await import("#/features/access/access.server");
		const { readFinance } = await import("./finance.server");
		setResponseHeader("Cache-Control", "private, no-store");
		try {
			return await readFinance(await requireActor(getRequestHeaders()));
		} catch {
			throw new Error("Accounting unavailable");
		}
	},
);
export const saveFinance = createServerFn({ method: "POST" })
	.validator(financeChange)
	.handler(async ({ data }) => {
		const { getRequestHeaders, setResponseHeader } = await import(
			"@tanstack/react-start/server"
		);
		const { requireActor } = await import("#/features/access/access.server");
		const { changeFinance } = await import("./finance.server");
		const { AccountingError } = await import("./setup.server");
		const { db } = await import("#/db");
		setResponseHeader("Cache-Control", "private, no-store");
		try {
			const actor = await requireActor(getRequestHeaders());
			await db.transaction((tx) => changeFinance(tx, actor, data));
			return { error: null };
		} catch (error) {
			return {
				error:
					error instanceof AccountingError
						? error.message
						: "Review the records before retrying.",
			};
		}
	});
