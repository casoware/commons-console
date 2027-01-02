import { fileDelivery } from "@formless63/file-delivery";
import { and } from "drizzle-orm";
import { z } from "zod";
import { db } from "#/db";
import { association } from "#/db/schema";
import { recordOf } from "#/features/references/references.server";
import { transferConfig } from "#/integrations/import-export/config.server";
import { exportCsv } from "#/integrations/import-export/csv.server";
import { renderPdf } from "#/lib/pdf.server";
import { can, requireActor } from "../access/access.server";
import { formatAmount } from "../accounting/journal";
import { requireBilling } from "../billing/model";
import { archived } from "./close.server";
import {
	categories,
	filters,
	type Report,
	type ReportName,
	reportNames,
} from "./model";
import { buildReport } from "./reports.server";

export function reportCsv(data: Report, keys: ReportName[]) {
	return exportCsv(
		keys.flatMap((k) =>
			data.reports[k].map((r) => [
				reportNames[k],
				data.filters.from,
				data.filters.to,
				r.date,
				r.label,
				r.detail,
				r.amount,
				r.entry,
				r.invoice,
				r.payable,
				r.statement,
			]),
		),
		[
			"Accrual report",
			"From",
			"Through",
			"Date",
			"Category",
			"Detail",
			"Signed USD cents",
			"Journal entry",
			"Invoice",
			"Payable",
			"Statement",
		],
		transferConfig(),
	);
}
export async function downloadReport({ request }: { request: Request }) {
	const headers = {
		"Cache-Control": "private, no-store",
		"X-Content-Type-Options": "nosniff",
	};
	try {
		const actor = await requireActor(request.headers);
		const params = new URL(request.url).searchParams;
		const category = z.enum(["all", ...categories]).parse(params.get("report"));
		const keys = category === "all" ? categories : [category];
		const format = z.enum(["csv", "pdf"]).parse(params.get("format"));
		const archive = params.get("archive");
		const fund = params.get("fund");
		const { data, issuedAt } = await db.transaction(
			async (tx) => {
				const [ok] = await tx
					.select({ id: association.singleton })
					.from(association)
					.where(
						and(can(actor, "accounting.view"), can(actor, "accounting.export")),
					);
				requireBilling(ok);
				if (archive !== null) {
					const record = await archived(
						tx,
						actor,
						await recordOf(tx, archive, "CLOSE"),
					);
					return { data: record.snapshot, issuedAt: record.createdAt };
				}
				const input = filters.parse({
					from: params.get("from"),
					to: params.get("to"),
					fundId: fund !== null ? await recordOf(tx, fund, "FUND") : undefined,
				});
				return {
					data: await buildReport(tx, actor, input),
					issuedAt: new Date(),
				};
			},
			{ isolationLevel: "repeatable read", accessMode: "read only" },
		);
		const bytes =
			format === "csv"
				? reportCsv(data, keys)
				: await renderPdf({
						issuedAt,
						title: "Financial reports · accrual basis · USD",
						reference: data.filters.from + " – " + data.filters.to,
						sections: keys.map((k) => ({
							heading: reportNames[k],
							body:
								data.reports[k]
									.map((r) =>
										[r.date, r.label, r.detail, formatAmount(r.amount)]
											.filter(Boolean)
											.join(" · "),
									)
									.join("\n") || "No rows",
						})),
					});
		return new Response(new Uint8Array(bytes), {
			headers: {
				...headers,
				...fileDelivery({
					contentType:
						format === "csv" ? "text/csv;charset=utf-8" : "application/pdf",
					filename: `${category}-${data.filters.to}.${format}`,
					download: true,
				}).headers,
			},
		});
	} catch {
		return new Response(null, { status: 404, headers });
	}
}
