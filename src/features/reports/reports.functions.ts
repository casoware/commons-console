import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { command, filters, period, reconciliation, settlement } from "./model";

export const getOverview = createServerFn({ method: "POST" }).handler(
	async () => {
		const { action } = await import("../billing/actions.server");
		const { overview } = await import("./close.server");
		return action(overview);
	},
);
export const getMemberPackets = createServerFn({ method: "POST" }).handler(
	async () => {
		const { action } = await import("../billing/actions.server");
		const { memberPackets } = await import("./close.server");
		return action(memberPackets);
	},
);
export const getReport = createServerFn({ method: "POST" })
	.validator(filters)
	.handler(async ({ data }) => {
		const { action } = await import("../billing/actions.server");
		const { readReport } = await import("./reports.server");
		return action((actor) => readReport(actor, data));
	});
export const getArchive = createServerFn({ method: "POST" })
	.validator(z.uuid())
	.handler(async ({ data }) => {
		const { action } = await import("../billing/actions.server");
		const { archived } = await import("./close.server");
		const { db } = await import("#/db");
		return action((actor) =>
			db.transaction(async (tx) => (await archived(tx, actor, data)).snapshot),
		);
	});
export const getStatement = createServerFn({ method: "POST" })
	.validator(reconciliation)
	.handler(async ({ data }) => {
		const { action } = await import("../billing/actions.server");
		const { previewStatement } = await import("./reconciliation.server");
		return action((actor) => previewStatement(actor, data));
	});
export const getSettlement = createServerFn({ method: "POST" })
	.validator(settlement)
	.handler(async ({ data }) => {
		const { action } = await import("../billing/actions.server");
		const { previewSettlement } = await import("./reconciliation.server");
		return action((actor) => previewSettlement(actor, data));
	});
export const getPeriod = createServerFn({ method: "POST" })
	.validator(period)
	.handler(async ({ data }) => {
		const { action } = await import("../billing/actions.server");
		const { previewClose } = await import("./close.server");
		return action((actor) => previewClose(actor, data));
	});
export const saveFinancial = createServerFn({ method: "POST" })
	.validator(command)
	.handler(async ({ data }) => {
		const { action } = await import("../billing/actions.server");
		const { financialChange } = await import("./close.server");
		return action((actor) => financialChange(actor, data));
	});
