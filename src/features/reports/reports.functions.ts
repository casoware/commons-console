import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { command, draft, period, reconciliation, settlement } from "./model";
import { statementRequest } from "./statement";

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
export const getFindings = createServerFn({ method: "POST" }).handler(
	async () => {
		const { action } = await import("../billing/actions.server");
		const { readFindings } = await import("./findings.server");
		return action(readFindings);
	},
);
export const getCharts = createServerFn({ method: "POST" })
	.validator(
		z.strictObject({
			from: z.iso.date().optional(),
			to: z.iso.date().optional(),
		}),
	)
	.handler(async ({ data }) => {
		const { action } = await import("../billing/actions.server");
		const { readCharts } = await import("./statements.server");
		return action((actor) => readCharts(actor, data));
	});
export const getReport = createServerFn({ method: "POST" })
	.validator(statementRequest)
	.handler(async ({ data }) => {
		const { action } = await import("../billing/actions.server");
		const { readStatement } = await import("./statements.server");
		return action((actor) => readStatement(actor, data));
	});
/** The statements of a closed period: all of them, or those that owners get. */
export const getPacket = createServerFn({ method: "POST" })
	.validator(z.strictObject({ id: z.uuid(), owners: z.boolean() }))
	.handler(async ({ data }) => {
		const { action } = await import("../billing/actions.server");
		const { readPacket } = await import("./close.server");
		return action((actor) => readPacket(actor, data.id, data.owners));
	});
export const getStatement = createServerFn({ method: "POST" })
	.validator(reconciliation)
	.handler(async ({ data }) => {
		const { action } = await import("../billing/actions.server");
		const { previewStatement } = await import("./reconciliation.server");
		return action((actor) => previewStatement(actor, data));
	});
export const getStart = createServerFn({ method: "POST" })
	.validator(z.uuid())
	.handler(async ({ data }) => {
		const { action } = await import("../billing/actions.server");
		const { readStart } = await import("./reconciliation.server");
		return action((actor) => readStart(actor, data));
	});
export const saveStart = createServerFn({ method: "POST" })
	.validator(draft)
	.handler(async ({ data }) => {
		const { action } = await import("../billing/actions.server");
		const { saveDraft } = await import("./reconciliation.server");
		return action(async (actor) => {
			await saveDraft(actor, data);
			return null;
		});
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
