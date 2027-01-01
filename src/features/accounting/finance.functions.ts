import { createServerFn } from "@tanstack/react-start";
import { accountingChange, financeChange, lineChange } from "./finance";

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
	.validator(accountingChange)
	.handler(async ({ data }) => {
		const { getRequestHeaders, setResponseHeader } = await import(
			"@tanstack/react-start/server"
		);
		const { requireActor } = await import("#/features/access/access.server");
		const { changeFinance } = await import("./finance.server");
		const { changeLine } = await import("./statement-lines.server");
		const { AccountingError } = await import("./setup.server");
		const { db } = await import("#/db");
		setResponseHeader("Cache-Control", "private, no-store");
		try {
			const actor = await requireActor(getRequestHeaders());
			const line = lineChange.safeParse(data);
			await db.transaction((tx) =>
				line.success
					? changeLine(tx, actor, line.data)
					: changeFinance(tx, actor, financeChange.parse(data)),
			);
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
