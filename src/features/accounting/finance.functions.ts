import { createServerFn } from "@tanstack/react-start";
import { refused } from "#/lib/public-error";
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
		} catch (error) {
			throw refused(error, "Accounting unavailable");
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
		const { matchNow } = await import("./matching.server");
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
			await matchNow(db);
			return { error: null };
		} catch (error) {
			const { refusalText } = await import("#/lib/fault.server");
			return {
				error: refusalText(error, "Review the records before retrying."),
			};
		}
	});
